import type {
  CameraCalibration,
  MeshTuningParams,
  ReconstructedMeshData,
} from '../types/steriolith';
import { applyWlsDepthFilter } from './stereoMath';

/**
 * Reconstructs a metric-scaled 2.5D textured triangle mesh from a cached 16-bit millimeter
 * depth map and rectified RGB albedo buffer.
 *
 * Implements Steriolith Section 3.3 specifications:
 * - Right-handed Y-up back-projection:
 *     X = (u - cx_rect) * Z / f_rect
 *     Y = -(v - cy_rect) * Z / f_rect
 *     Z_gl = -Z
 * - UV mapping: U = u / (W - 1), V = 1 - v / (H - 1)
 * - Silhouette-aware 2x2 quad triangulation: emits triangles only when all vertices
 *   have valid depth AND max(|Za - Zb|) < tau_edge (edgeCutM).
 * - Smooth per-vertex normals accumulated from adjacent valid triangle face normals.
 * - Optional watertightCap = true: detects perimeter boundary edges, extrudes boundary
 *   vertices backward to Z = -farClipM with stitched side walls, and closes the rear cap
 *   to generate a manifold 3D-printable solid.
 */
export function buildMetricMesh(
  depthMm: Uint16Array,
  albedoRgba: Uint8ClampedArray,
  width: number,
  height: number,
  calibration: CameraCalibration,
  tuning: MeshTuningParams
): ReconstructedMeshData {
  const t0 = performance.now();

  // Step 1: Edge-guided WLS smoothing on cached metric depth
  const filteredZ = applyWlsDepthFilter(depthMm, albedoRgba, width, height, tuning.wlsSmoothing);

  const scaleX = width / calibration.captureWidth;
  const scaleY = height / calibration.captureHeight;
  const fRect = calibration.fRect * scaleX;
  const cxRect = calibration.cx * scaleX;
  const cyRect = calibration.cy * scaleY;

  const minZ = 0.25;
  const maxZ = Math.max(0.3, Math.min(3.0, tuning.farClipM));
  const tauEdge = tuning.edgeCutM;

  // Step 2: Back-project valid pixels and assign compacted vertex indices
  const totalPixels = width * height;
  const pixelToVert = new Int32Array(totalPixels);
  pixelToVert.fill(-1);

  let validCount = 0;
  for (let i = 0; i < totalPixels; i++) {
    const z = filteredZ[i];
    if (z >= minZ && z <= maxZ) {
      pixelToVert[i] = validCount++;
    }
  }

  // Reserve space for front surface vertices (rear vertices appended later if watertightCap)
  const frontPositions = new Float32Array(validCount * 3);
  const frontUvs = new Float32Array(validCount * 2);
  const frontColors = new Float32Array(validCount * 3);
  const frontDepthNorm = new Float32Array(validCount);

  let minX = Infinity;
  let minY = Infinity;
  let minZGl = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZGl = -Infinity;

  // Compute centroid Z so the 3D inspector centers cleanly around the scanned object
  let zSum = 0;
  for (let v = 0; v < height; v++) {
    const rowOff = v * width;
    for (let u = 0; u < width; u++) {
      const idx = rowOff + u;
      const vi = pixelToVert[idx];
      if (vi < 0) continue;

      const z = filteredZ[idx];
      zSum += z;

      const x = ((u - cxRect) * z) / fRect;
      const y = -((v - cyRect) * z) / fRect;
      const zGl = -z;

      const p3 = vi * 3;
      frontPositions[p3] = x;
      frontPositions[p3 + 1] = y;
      frontPositions[p3 + 2] = zGl;

      const p2 = vi * 2;
      frontUvs[p2] = u / (width - 1);
      frontUvs[p2 + 1] = 1 - v / (height - 1);

      const rgbaOff = idx * 4;
      frontColors[p3] = albedoRgba[rgbaOff] / 255;
      frontColors[p3 + 1] = albedoRgba[rgbaOff + 1] / 255;
      frontColors[p3 + 2] = albedoRgba[rgbaOff + 2] / 255;

      // Normalized depth in [0.3, 2.0] for Turbo depth shader
      const dn = Math.max(0, Math.min(1, (z - 0.3) / 1.7));
      frontDepthNorm[vi] = dn;

      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (zGl < minZGl) minZGl = zGl;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (zGl > maxZGl) maxZGl = zGl;
    }
  }

  // Re-center Z around mean object depth while preserving exact 1:1 metric scale (1 unit = 1 meter)
  const zCenter = validCount > 0 ? -(zSum / validCount) : -0.75;
  for (let i = 0; i < validCount; i++) {
    frontPositions[i * 3 + 2] -= zCenter;
  }
  minZGl -= zCenter;
  maxZGl -= zCenter;

  // Step 3: Silhouette-aware 2x2 quad triangulation
  const frontIndicesList: number[] = [];
  for (let v = 0; v < height - 1; v++) {
    const r0 = v * width;
    const r1 = (v + 1) * width;
    for (let u = 0; u < width - 1; u++) {
      const i00 = r0 + u;
      const i10 = r0 + u + 1;
      const i01 = r1 + u;
      const i11 = r1 + u + 1;

      const v00 = pixelToVert[i00];
      const v10 = pixelToVert[i10];
      const v01 = pixelToVert[i01];
      const v11 = pixelToVert[i11];

      if (v00 < 0 || v10 < 0 || v01 < 0 || v11 < 0) continue;

      const z00 = filteredZ[i00];
      const z10 = filteredZ[i10];
      const z01 = filteredZ[i01];
      const z11 = filteredZ[i11];

      // Triangle 1: (v00, v01, v10) — CCW winding facing +Z camera
      const maxDiff1 = Math.max(Math.abs(z00 - z01), Math.abs(z01 - z10), Math.abs(z10 - z00));
      if (maxDiff1 < tauEdge) {
        frontIndicesList.push(v00, v01, v10);
      }

      // Triangle 2: (v10, v01, v11)
      const maxDiff2 = Math.max(Math.abs(z10 - z01), Math.abs(z01 - z11), Math.abs(z11 - z10));
      if (maxDiff2 < tauEdge) {
        frontIndicesList.push(v10, v01, v11);
      }
    }
  }

  let finalPositions = frontPositions;
  let finalUvs = frontUvs;
  let finalColors = frontColors;
  let finalDepthNorm = frontDepthNorm;
  let finalIndices: Uint32Array;

  // Step 4: Optional Watertight Back-Plate Extrusion for 3D Printing (.STL manifold)
  if (tuning.watertightCap && frontIndicesList.length >= 3) {
    // Target rear Z plane slightly behind the deepest valid vertex (clamped to -farClip)
    const backPlaneZ = Math.max(-maxZ - zCenter, minZGl - 0.035);

    // Count directed half-edges to find open boundary edges of the front mesh
    // A directed edge (a -> b) is on the boundary if its opposite (b -> a) is not present.
    const edgeSet = new Set<string>();
    const triCount = frontIndicesList.length / 3;
    for (let t = 0; t < triCount; t++) {
      const a = frontIndicesList[t * 3];
      const b = frontIndicesList[t * 3 + 1];
      const c = frontIndicesList[t * 3 + 2];
      edgeSet.add(`${a}_${b}`);
      edgeSet.add(`${b}_${c}`);
      edgeSet.add(`${c}_${a}`);
    }

    const boundaryEdges: Array<[number, number]> = [];
    for (let t = 0; t < triCount; t++) {
      const a = frontIndicesList[t * 3];
      const b = frontIndicesList[t * 3 + 1];
      const c = frontIndicesList[t * 3 + 2];
      if (!edgeSet.has(`${b}_${a}`)) boundaryEdges.push([a, b]);
      if (!edgeSet.has(`${c}_${b}`)) boundaryEdges.push([b, c]);
      if (!edgeSet.has(`${a}_${c}`)) boundaryEdges.push([c, a]);
    }

    // Duplicate all front vertices onto the rear cap at z = backPlaneZ so every front
    // triangle has an exact reversed rear counterpart, plus stitched side walls along
    // every boundary edge — guaranteed closed manifold with zero cracks!
    const totalVerts = validCount * 2;
    finalPositions = new Float32Array(totalVerts * 3);
    finalUvs = new Float32Array(totalVerts * 2);
    finalColors = new Float32Array(totalVerts * 3);
    finalDepthNorm = new Float32Array(totalVerts);

    finalPositions.set(frontPositions, 0);
    finalUvs.set(frontUvs, 0);
    finalColors.set(frontColors, 0);
    finalDepthNorm.set(frontDepthNorm, 0);

    for (let i = 0; i < validCount; i++) {
      const dst = validCount + i;
      finalPositions[dst * 3] = frontPositions[i * 3];
      finalPositions[dst * 3 + 1] = frontPositions[i * 3 + 1];
      finalPositions[dst * 3 + 2] = backPlaneZ;

      finalUvs[dst * 2] = frontUvs[i * 2];
      finalUvs[dst * 2 + 1] = frontUvs[i * 2 + 1];

      // Neutral slate tone on extruded backplate
      finalColors[dst * 3] = 0.22;
      finalColors[dst * 3 + 1] = 0.25;
      finalColors[dst * 3 + 2] = 0.31;
      finalDepthNorm[dst] = 1.0;
    }

    const rearTriIndicesCount = frontIndicesList.length;
    const wallTriIndicesCount = boundaryEdges.length * 6;
    finalIndices = new Uint32Array(frontIndicesList.length + rearTriIndicesCount + wallTriIndicesCount);

    // Front surface triangles
    finalIndices.set(frontIndicesList, 0);
    let ptr = frontIndicesList.length;

    // Back cap triangles (reversed winding facing -Z)
    for (let t = 0; t < triCount; t++) {
      const a = frontIndicesList[t * 3] + validCount;
      const b = frontIndicesList[t * 3 + 1] + validCount;
      const c = frontIndicesList[t * 3 + 2] + validCount;
      finalIndices[ptr++] = a;
      finalIndices[ptr++] = c;
      finalIndices[ptr++] = b;
    }

    // Side wall quads stitching boundary edges (a -> b) to rear (a' -> b')
    for (let e = 0; e < boundaryEdges.length; e++) {
      const [a, b] = boundaryEdges[e];
      const aBack = a + validCount;
      const bBack = b + validCount;
      // Outward-facing side quad
      finalIndices[ptr++] = a;
      finalIndices[ptr++] = aBack;
      finalIndices[ptr++] = b;

      finalIndices[ptr++] = b;
      finalIndices[ptr++] = aBack;
      finalIndices[ptr++] = bBack;
    }

    minZGl = Math.min(minZGl, backPlaneZ);
  } else {
    finalIndices = new Uint32Array(frontIndicesList);
  }

  // Step 5: Compute smooth per-vertex normals from adjacent valid faces
  const vertexCount = finalPositions.length / 3;
  const normals = new Float32Array(vertexCount * 3);
  const numTris = finalIndices.length / 3;

  for (let t = 0; t < numTris; t++) {
    const ia = finalIndices[t * 3] * 3;
    const ib = finalIndices[t * 3 + 1] * 3;
    const ic = finalIndices[t * 3 + 2] * 3;

    const ax = finalPositions[ia];
    const ay = finalPositions[ia + 1];
    const az = finalPositions[ia + 2];

    const abx = finalPositions[ib] - ax;
    const aby = finalPositions[ib + 1] - ay;
    const abz = finalPositions[ib + 2] - az;

    const acx = finalPositions[ic] - ax;
    const acy = finalPositions[ic + 1] - ay;
    const acz = finalPositions[ic + 2] - az;

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[ia] += nx;
    normals[ia + 1] += ny;
    normals[ia + 2] += nz;

    normals[ib] += nx;
    normals[ib + 1] += ny;
    normals[ib + 2] += nz;

    normals[ic] += nx;
    normals[ic + 1] += ny;
    normals[ic + 2] += nz;
  }

  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]);
    if (len > 1e-8) {
      normals[o] /= len;
      normals[o + 1] /= len;
      normals[o + 2] /= len;
    } else {
      normals[o] = 0;
      normals[o + 1] = 0;
      normals[o + 2] = 1;
    }
  }

  const buildTimeMs = performance.now() - t0;

  return {
    positions: finalPositions,
    normals,
    uvs: finalUvs,
    colors: finalColors,
    depthNormalized: finalDepthNorm,
    indices: finalIndices,
    vertexCount,
    triangleCount: numTris,
    boundsMin: [
      Number.isFinite(minX) ? minX : -0.2,
      Number.isFinite(minY) ? minY : -0.2,
      Number.isFinite(minZGl) ? minZGl : -0.2,
    ],
    boundsMax: [
      Number.isFinite(maxX) ? maxX : 0.2,
      Number.isFinite(maxY) ? maxY : 0.2,
      Number.isFinite(maxZGl) ? maxZGl : 0.2,
    ],
    validPixelRatio: totalPixels > 0 ? validCount / totalPixels : 0,
    buildTimeMs,
  };
}
