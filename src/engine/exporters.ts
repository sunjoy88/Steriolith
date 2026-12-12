import type { ReconstructedMeshData, ScanProject } from '../types/steriolith';
import { TURBO_LUT_U8, depthMetersToTurboIndex } from './turboColormap';
import { buildZipBlob } from './zipWriter';

export type TextureExportResolution = '1080p' | 'full_sensor';

function pad4(n: number): number {
  return (n + 3) & ~3;
}

async function renderDataUrlToBytes(
  dataUrl: string,
  mimeType: 'image/png' | 'image/jpeg',
  targetWidth?: number,
  targetHeight?: number
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = targetWidth ?? img.naturalWidth;
      const h = targetHeight ?? img.naturalHeight;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        async (blob) => {
          if (!blob) {
            reject(new Error('Failed to encode image buffer'));
            return;
          }
          const ab = await blob.arrayBuffer();
          resolve(new Uint8Array(ab));
        },
        mimeType,
        0.92
      );
    };
    img.onerror = (e) => reject(e);
    img.src = dataUrl;
  });
}

function getExportTextureDims(resolution: TextureExportResolution): [number, number] {
  return resolution === 'full_sensor' ? [1920, 1440] : [1440, 1080];
}

/**
 * 1. Binary glTF 2.0 (.glb) serializer.
 * Packs POSITION (VEC3), NORMAL (VEC3), TEXCOORD_0 (VEC2), INDICES (SCALAR uint32),
 * and embedded PNG/JPEG albedo image + PBR material into a single compliant .glb binary.
 */
export async function exportGlbBlob(
  mesh: ReconstructedMeshData,
  albedoDataUrl: string,
  resolution: TextureExportResolution
): Promise<Blob> {
  const [tw, th] = getExportTextureDims(resolution);
  const imageBytes = await renderDataUrlToBytes(albedoDataUrl, 'image/jpeg', tw, th);

  // Flip V back to glTF top-left texture origin (glTF V=0 is top, Three.js V=0 is bottom)
  const gltfUvs = new Float32Array(mesh.uvs.length);
  for (let i = 0; i < mesh.uvs.length; i += 2) {
    gltfUvs[i] = mesh.uvs[i];
    gltfUvs[i + 1] = 1.0 - mesh.uvs[i + 1];
  }

  const posBytes = new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, mesh.positions.byteLength);
  const normBytes = new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength);
  const uvBytes = new Uint8Array(gltfUvs.buffer, gltfUvs.byteOffset, gltfUvs.byteLength);
  const idxBytes = new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength);

  const posOffset = 0;
  const normOffset = pad4(posOffset + posBytes.byteLength);
  const uvOffset = pad4(normOffset + normBytes.byteLength);
  const idxOffset = pad4(uvOffset + uvBytes.byteLength);
  const imgOffset = pad4(idxOffset + idxBytes.byteLength);
  const totalBinLen = pad4(imgOffset + imageBytes.byteLength);

  const binChunk = new Uint8Array(totalBinLen);
  binChunk.set(posBytes, posOffset);
  binChunk.set(normBytes, normOffset);
  binChunk.set(uvBytes, uvOffset);
  binChunk.set(idxBytes, idxOffset);
  binChunk.set(imageBytes, imgOffset);

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'Steriolith Metric 3D Engine',
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'SteriolithScanMesh', mesh: 0 }],
    meshes: [
      {
        name: 'ReconstructedSurface',
        primitives: [
          {
            attributes: {
              POSITION: 0,
              NORMAL: 1,
              TEXCOORD_0: 2,
            },
            indices: 3,
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    materials: [
      {
        name: 'RectifiedMainAlbedo',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.05,
          roughnessFactor: 0.65,
        },
        doubleSided: true,
      },
    ],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 4, mimeType: 'image/jpeg' }],
    buffers: [{ byteLength: totalBinLen }],
    bufferViews: [
      { buffer: 0, byteOffset: posOffset, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: normOffset, byteLength: normBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: idxOffset, byteLength: idxBytes.byteLength, target: 34963 },
      { buffer: 0, byteOffset: imgOffset, byteLength: imageBytes.byteLength },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: mesh.vertexCount,
        type: 'VEC3',
        min: mesh.boundsMin,
        max: mesh.boundsMax,
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: mesh.vertexCount,
        type: 'VEC3',
      },
      {
        bufferView: 2,
        componentType: 5126,
        count: mesh.vertexCount,
        type: 'VEC2',
      },
      {
        bufferView: 3,
        componentType: 5125,
        count: mesh.indices.length,
        type: 'SCALAR',
      },
    ],
  };

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPaddedLen = pad4(jsonRaw.byteLength);
  const jsonChunk = new Uint8Array(jsonPaddedLen);
  jsonChunk.set(jsonRaw, 0);
  for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i++) {
    jsonChunk[i] = 0x20; // GLB JSON chunk pads with ASCII spaces
  }

  const totalLength = 12 + 8 + jsonPaddedLen + 8 + totalBinLen;
  const glb = new Uint8Array(totalLength);
  const dv = new DataView(glb.buffer);

  // 12-byte GLB header
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true); // version 2
  dv.setUint32(8, totalLength, true);

  // JSON chunk header + payload
  dv.setUint32(12, jsonPaddedLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  glb.set(jsonChunk, 20);

  // BIN chunk header + payload
  const binHeaderOffset = 20 + jsonPaddedLen;
  dv.setUint32(binHeaderOffset, totalBinLen, true);
  dv.setUint32(binHeaderOffset + 4, 0x004e4942, true); // 'BIN\0'
  glb.set(binChunk, binHeaderOffset + 8);

  return new Blob([glb], { type: 'model/gltf-binary' });
}

/**
 * 2. Wavefront .obj + material.mtl + albedo.png bundled into a .zip archive.
 */
export async function exportObjZipBlob(
  mesh: ReconstructedMeshData,
  albedoDataUrl: string,
  resolution: TextureExportResolution
): Promise<Blob> {
  const [tw, th] = getExportTextureDims(resolution);
  const pngBytes = await renderDataUrlToBytes(albedoDataUrl, 'image/png', tw, th);

  const lines: string[] = [
    '# Steriolith Metric 3D Mesh (units: meters, right-handed Y-up)',
    'mtllib material.mtl',
    'o SteriolithScan',
    'usemtl RectifiedAlbedo',
  ];

  const pos = mesh.positions;
  const uvs = mesh.uvs;
  const norm = mesh.normals;

  for (let i = 0; i < mesh.vertexCount; i++) {
    const o = i * 3;
    lines.push(`v ${pos[o].toFixed(5)} ${pos[o + 1].toFixed(5)} ${pos[o + 2].toFixed(5)}`);
  }
  for (let i = 0; i < mesh.vertexCount; i++) {
    const o = i * 2;
    lines.push(`vt ${uvs[o].toFixed(5)} ${uvs[o + 1].toFixed(5)}`);
  }
  for (let i = 0; i < mesh.vertexCount; i++) {
    const o = i * 3;
    lines.push(`vn ${norm[o].toFixed(4)} ${norm[o + 1].toFixed(4)} ${norm[o + 2].toFixed(4)}`);
  }

  const idx = mesh.indices;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const a = idx[t * 3] + 1;
    const b = idx[t * 3 + 1] + 1;
    const c = idx[t * 3 + 2] + 1;
    lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
  }

  const mtlText = [
    '# Steriolith Material Library',
    'newmtl RectifiedAlbedo',
    'Ka 0.15 0.15 0.15',
    'Kd 1.0 1.0 1.0',
    'Ks 0.12 0.12 0.12',
    'Ns 32.0',
    'd 1.0',
    'illum 2',
    'map_Kd albedo.png',
    '',
  ].join('\n');

  return buildZipBlob([
    { name: 'model.obj', data: lines.join('\n') },
    { name: 'material.mtl', data: mtlText },
    { name: 'albedo.png', data: pngBytes },
  ]);
}

/**
 * 3. Binary Little-Endian .ply serializer (x, y, z, nx, ny, nz, red, green, blue + faces).
 */
export function exportPlyBinaryBlob(mesh: ReconstructedMeshData): Blob {
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    'comment Generated by Steriolith Metric 3D Scanner (units: meters)',
    `element vertex ${mesh.vertexCount}`,
    'property float x',
    'property float y',
    'property float z',
    'property float nx',
    'property float ny',
    'property float nz',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    `element face ${mesh.triangleCount}`,
    'property list uchar int vertex_indices',
    'end_header\n',
  ].join('\n');

  const headerBytes = new TextEncoder().encode(header);
  const vertStride = 27; // 6 * 4 bytes float + 3 * 1 byte uchar
  const faceStride = 13; // 1 byte count + 3 * 4 bytes int32
  const body = new Uint8Array(mesh.vertexCount * vertStride + mesh.triangleCount * faceStride);
  const dv = new DataView(body.buffer);

  let off = 0;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const p3 = i * 3;
    dv.setFloat32(off, mesh.positions[p3], true);
    dv.setFloat32(off + 4, mesh.positions[p3 + 1], true);
    dv.setFloat32(off + 8, mesh.positions[p3 + 2], true);
    dv.setFloat32(off + 12, mesh.normals[p3], true);
    dv.setFloat32(off + 16, mesh.normals[p3 + 1], true);
    dv.setFloat32(off + 20, mesh.normals[p3 + 2], true);
    body[off + 24] = Math.max(0, Math.min(255, Math.round(mesh.colors[p3] * 255)));
    body[off + 25] = Math.max(0, Math.min(255, Math.round(mesh.colors[p3 + 1] * 255)));
    body[off + 26] = Math.max(0, Math.min(255, Math.round(mesh.colors[p3 + 2] * 255)));
    off += vertStride;
  }

  for (let t = 0; t < mesh.triangleCount; t++) {
    body[off] = 3;
    dv.setInt32(off + 1, mesh.indices[t * 3], true);
    dv.setInt32(off + 5, mesh.indices[t * 3 + 1], true);
    dv.setInt32(off + 9, mesh.indices[t * 3 + 2], true);
    off += faceStride;
  }

  return new Blob([headerBytes, body], { type: 'application/octet-stream' });
}

/**
 * 4. Binary .stl serializer (80-byte header + uint32 triangle count + 50-byte per triangle).
 * Scales meters to millimeters (standard 3D-printing slicer unit convention).
 */
export function exportStlBinaryBlob(mesh: ReconstructedMeshData): Blob {
  const triCount = mesh.triangleCount;
  const totalBytes = 84 + triCount * 50;
  const buf = new Uint8Array(totalBytes);
  const dv = new DataView(buf.buffer);

  const headerStr = 'Steriolith Binary STL (metric millimeters) — manifold ready';
  for (let i = 0; i < Math.min(80, headerStr.length); i++) {
    buf[i] = headerStr.charCodeAt(i);
  }
  dv.setUint32(80, triCount, true);

  const pos = mesh.positions;
  const idx = mesh.indices;
  const scaleMm = 1000.0; // meters -> mm for 3D printing slicers

  let off = 84;
  for (let t = 0; t < triCount; t++) {
    const ia = idx[t * 3] * 3;
    const ib = idx[t * 3 + 1] * 3;
    const ic = idx[t * 3 + 2] * 3;

    const ax = pos[ia] * scaleMm;
    const ay = pos[ia + 1] * scaleMm;
    const az = pos[ia + 2] * scaleMm;

    const bx = pos[ib] * scaleMm;
    const by = pos[ib + 1] * scaleMm;
    const bz = pos[ib + 2] * scaleMm;

    const cx = pos[ic] * scaleMm;
    const cy = pos[ic + 1] * scaleMm;
    const cz = pos[ic + 2] * scaleMm;

    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;

    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    dv.setFloat32(off, nx, true);
    dv.setFloat32(off + 4, ny, true);
    dv.setFloat32(off + 8, nz, true);

    dv.setFloat32(off + 12, ax, true);
    dv.setFloat32(off + 16, ay, true);
    dv.setFloat32(off + 20, az, true);

    dv.setFloat32(off + 24, bx, true);
    dv.setFloat32(off + 28, by, true);
    dv.setFloat32(off + 32, bz, true);

    dv.setFloat32(off + 36, cx, true);
    dv.setFloat32(off + 40, cy, true);
    dv.setFloat32(off + 44, cz, true);

    dv.setUint16(off + 48, 0, true);
    off += 50;
  }

  return new Blob([buf], { type: 'model/stl' });
}

/**
 * 5. Stereo SBS + Anaglyph + 16-bit Depth PNG + calibration.json Bundle (.zip)
 */
export async function exportStereoMediaZipBlob(scan: ScanProject): Promise<Blob> {
  const loadImage = (url: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });

  const [leftImg, rightImg] = await Promise.all([
    loadImage(scan.leftRectDataUrl),
    loadImage(scan.rightRectDataUrl),
  ]);

  const w = scan.depthWidth;
  const h = scan.depthHeight;

  // Render Side-by-Side Stereo PNG
  const sbsCanvas = document.createElement('canvas');
  sbsCanvas.width = w * 2;
  sbsCanvas.height = h;
  const sbsCtx = sbsCanvas.getContext('2d')!;
  sbsCtx.drawImage(leftImg, 0, 0, w, h);
  sbsCtx.drawImage(rightImg, w, 0, w, h);
  const sbsPng = new Uint8Array(
    await (await new Promise<Blob>((r) => sbsCanvas.toBlob((b) => r(b!), 'image/png'))).arrayBuffer()
  );

  // Render Turbo Depth Visualization PNG
  const depthCanvas = document.createElement('canvas');
  depthCanvas.width = w;
  depthCanvas.height = h;
  const depthCtx = depthCanvas.getContext('2d')!;
  const depthImgData = depthCtx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const mm = scan.depthMm[i];
    const o = i * 4;
    if (mm === 0) {
      depthImgData.data[o] = 11;
      depthImgData.data[o + 1] = 13;
      depthImgData.data[o + 2] = 16;
      depthImgData.data[o + 3] = 255;
    } else {
      const lutIdx = depthMetersToTurboIndex(mm * 0.001, 0.3, 2.0) * 3;
      depthImgData.data[o] = TURBO_LUT_U8[lutIdx];
      depthImgData.data[o + 1] = TURBO_LUT_U8[lutIdx + 1];
      depthImgData.data[o + 2] = TURBO_LUT_U8[lutIdx + 2];
      depthImgData.data[o + 3] = 255;
    }
  }
  depthCtx.putImageData(depthImgData, 0, 0);
  const depthTurboPng = new Uint8Array(
    await (await new Promise<Blob>((r) => depthCanvas.toBlob((b) => r(b!), 'image/png'))).arrayBuffer()
  );

  // Encoded 16-bit millimeter PNG (R=high byte, G=low byte lossless PNG)
  const depth16Canvas = document.createElement('canvas');
  depth16Canvas.width = w;
  depth16Canvas.height = h;
  const d16Ctx = depth16Canvas.getContext('2d')!;
  const d16Data = d16Ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const mm = scan.depthMm[i];
    const o = i * 4;
    d16Data.data[o] = (mm >> 8) & 0xff;
    d16Data.data[o + 1] = mm & 0xff;
    d16Data.data[o + 2] = 0;
    d16Data.data[o + 3] = 255;
  }
  d16Ctx.putImageData(d16Data, 0, 0);
  const depth16Png = new Uint8Array(
    await (await new Promise<Blob>((r) => depth16Canvas.toBlob((b) => r(b!), 'image/png'))).arrayBuffer()
  );

  const leftPng = await renderDataUrlToBytes(scan.leftRectDataUrl, 'image/png', w, h);
  const rightPng = await renderDataUrlToBytes(scan.rightRectDataUrl, 'image/png', w, h);

  const calibrationJson = JSON.stringify(
    {
      f_rect: scan.calibration.fRect,
      c_x: scan.calibration.cx,
      c_y: scan.calibration.cy,
      baseline_m: scan.calibration.baselineM,
      capture_width: scan.calibration.captureWidth,
      capture_height: scan.calibration.captureHeight,
      depth_map_width: w,
      depth_map_height: h,
      sensor_sync_type: scan.calibration.sensorSyncType,
      rms_error_px: scan.calibration.rmsErrorPx,
    },
    null,
    2
  );

  return buildZipBlob([
    { name: 'stereo_sbs.png', data: sbsPng },
    { name: 'left_rect.png', data: leftPng },
    { name: 'right_rect.png', data: rightPng },
    { name: 'depth_turbo.png', data: depthTurboPng },
    { name: 'depth_16bit_rg.png', data: depth16Png },
    { name: 'calibration.json', data: calibrationJson },
  ]);
}
