import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { CameraCalibration, CaptureInputSource } from '../types/steriolith';

/**
 * Probes the WebGL2 renderer string once to detect software rasterizers
 * (SwiftShader, llvmpipe, WARP) for rendering-cost adaptation without altering scene content.
 */
let _cachedSoftwareGl: boolean | null = null;
export function detectSoftwareWebGL(): boolean {
  if (_cachedSoftwareGl !== null) return _cachedSoftwareGl;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      _cachedSoftwareGl = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    _cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return _cachedSoftwareGl;
  } catch {
    _cachedSoftwareGl = true;
    return true;
  }
}

export interface SpecimenDescriptor {
  id: Extract<
    CaptureInputSource,
    'specimen_bust' | 'specimen_impeller' | 'specimen_amphora' | 'specimen_maquette'
  >;
  name: string;
  subtitle: string;
  defaultDistanceM: number;
}

export const OPTICAL_SPECIMENS: SpecimenDescriptor[] = [
  {
    id: 'specimen_bust',
    name: 'Marble Portrait Bust',
    subtitle: 'Sculpted relief · 0.68 m',
    defaultDistanceM: 0.68,
  },
  {
    id: 'specimen_impeller',
    name: 'Machined Turbo Impeller',
    subtitle: 'Anodized alloy · 0.56 m',
    defaultDistanceM: 0.56,
  },
  {
    id: 'specimen_amphora',
    name: 'Terracotta Amphora & Quartz',
    subtitle: 'Organic pottery · 0.84 m',
    defaultDistanceM: 0.84,
  },
  {
    id: 'specimen_maquette',
    name: 'Brutalist Scale Maquette',
    subtitle: 'Sharp silhouettes · 1.12 m',
    defaultDistanceM: 1.12,
  },
];

// --- Procedural Canvas Texture Generators (Zero External 404 Dependencies) ---

function makeMarbleTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#E6E2DA';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle mineral speckles & warm veining
  for (let i = 0; i < 2400; i++) {
    const x = (i * 73) % 512;
    const y = (i * 137 + Math.sin(i * 0.13) * 40 + 512) % 512;
    const alpha = 0.04 + (i % 7) * 0.01;
    ctx.fillStyle = i % 3 === 0 ? `rgba(145,138,128,${alpha})` : `rgba(255,252,246,${alpha})`;
    ctx.fillRect(x, y, 3, 3);
  }

  ctx.lineWidth = 1.6;
  for (let v = 0; v < 18; v++) {
    ctx.beginPath();
    let y = (v / 18) * 512;
    ctx.moveTo(0, y);
    for (let x = 0; x <= 512; x += 16) {
      y += Math.sin(x * 0.025 + v * 1.9) * 6 + Math.cos(x * 0.07 + v) * 2.5;
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = v % 2 === 0 ? 'rgba(130, 124, 118, 0.24)' : 'rgba(168, 158, 146, 0.18)';
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function makeBrushedMetalTexture(maxAniso: number, baseHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 2) {
    const shade = 200 + Math.round(Math.sin(y * 0.7) * 28 + Math.cos(y * 2.3) * 14);
    ctx.fillStyle = `rgba(${shade}, ${shade + 6}, ${shade + 12}, 0.12)`;
    ctx.fillRect(0, y, 512, 1);
  }
  for (let i = 0; i < 120; i++) {
    const x = (i * 47) % 512;
    const y = (i * 89) % 512;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x, y, 64, 1);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function makeTerracottaTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#B85D3B';
  ctx.fillRect(0, 0, 512, 512);

  // Horizontal kiln bands & geometric Greek meander motif
  const bands = [
    { y: 78, h: 16, col: '#2D2420' },
    { y: 102, h: 36, col: '#D6A679' },
    { y: 146, h: 14, col: '#2D2420' },
    { y: 310, h: 22, col: '#3B2820' },
    { y: 344, h: 10, col: '#DFB68A' },
  ];
  for (const b of bands) {
    ctx.fillStyle = b.col;
    ctx.fillRect(0, b.y, 512, b.h);
  }

  // Painted geometric triangles along the decorative collar
  ctx.fillStyle = '#2A1D18';
  for (let x = 0; x < 512; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x + 2, 134);
    ctx.lineTo(x + 12, 108);
    ctx.lineTo(x + 22, 134);
    ctx.closePath();
    ctx.fill();
  }

  // Clay grain
  for (let i = 0; i < 3500; i++) {
    const x = (i * 53) % 512;
    const y = (i * 97) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(40,20,10,0.09)' : 'rgba(255,220,190,0.07)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function makeConcreteTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9AA0A6';
  ctx.fillRect(0, 0, 512, 512);

  // Formwork seams & tie-rod holes
  ctx.strokeStyle = 'rgba(45, 50, 58, 0.32)';
  ctx.lineWidth = 2;
  for (let y = 64; y < 512; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  for (let x = 128; x < 512; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(35, 38, 44, 0.55)';
  for (let y = 32; y < 512; y += 64) {
    for (let x = 32; x < 512; x += 64) {
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (let i = 0; i < 4000; i++) {
    const x = (i * 71) % 512;
    const y = (i * 113) % 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(20,24,30,0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function makeCalibrationMatTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1B2029';
  ctx.fillRect(0, 0, 512, 512);

  // Precision optical bench metric grid (every 5 cm)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 512; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(0, 210, 255, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(256, 256, 148, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(256, 256, 184, 0, Math.PI * 2);
  ctx.stroke();

  // Fiducial registration ticks
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 13px monospace';
  ctx.fillText('100 mm', 292, 412);
  ctx.fillText('0.0', 246, 252);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

// --- Composite Multi-Part Specimen Builders (All dimensioned in exact real meters) ---

function buildMarbleBustSpecimen(maxAniso: number): THREE.Group {
  const group = new THREE.Group();
  const marbleTex = makeMarbleTexture(maxAniso);
  const marbleMat = new THREE.MeshStandardMaterial({
    map: marbleTex,
    roughness: 0.42,
    metalness: 0.04,
  });
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.65,
    metalness: 0.25,
  });
  const brassPlaqueMat = new THREE.MeshStandardMaterial({
    color: 0xc8a464,
    roughness: 0.28,
    metalness: 0.88,
  });

  // 1. Stepped architectural plinth (bottom flush at y = 0)
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.028, 0.15), plinthMat);
  basePlate.position.y = 0.014;
  group.add(basePlate);

  const plinthMid = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.046, 0.125), plinthMat);
  plinthMid.position.y = 0.051;
  group.add(plinthMid);

  // Brass metric nameplate on front of plinth
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.022, 0.006), brassPlaqueMat);
  plaque.position.set(0, 0.051, 0.065);
  group.add(plaque);

  // 2. Sculpted marble socle (turned pedestal collar via LatheGeometry)
  const soclePts = [
    new THREE.Vector2(0.056, 0.0),
    new THREE.Vector2(0.052, 0.012),
    new THREE.Vector2(0.032, 0.026),
    new THREE.Vector2(0.028, 0.044),
    new THREE.Vector2(0.042, 0.056),
  ];
  const socle = new THREE.Mesh(new THREE.LatheGeometry(soclePts, 32), marbleMat);
  socle.position.y = 0.074;
  group.add(socle);

  // 3. Draped torso & shoulders (beveled sculpted silhouette)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.056, 0.115, 32), marbleMat);
  torso.scale.set(1.18, 1.0, 0.66);
  torso.position.y = 0.182;
  group.add(torso);

  // Sculpted shoulder caps & toga fold ridge
  const leftShoulder = new THREE.Mesh(new THREE.SphereGeometry(0.052, 24, 18), marbleMat);
  leftShoulder.scale.set(1.15, 0.85, 0.9);
  leftShoulder.position.set(-0.088, 0.218, -0.005);
  group.add(leftShoulder);

  const rightShoulder = new THREE.Mesh(new THREE.SphereGeometry(0.052, 24, 18), marbleMat);
  rightShoulder.scale.set(1.15, 0.85, 0.9);
  rightShoulder.position.set(0.088, 0.218, -0.005);
  group.add(rightShoulder);

  const togaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.095, 0.242, 0.026),
    new THREE.Vector3(-0.02, 0.195, 0.064),
    new THREE.Vector3(0.075, 0.155, 0.052),
  ]);
  const togaFold = new THREE.Mesh(new THREE.TubeGeometry(togaCurve, 24, 0.015, 12, false), marbleMat);
  group.add(togaFold);

  // 4. Neck column
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.039, 0.052, 24), marbleMat);
  neck.position.set(0, 0.258, 0.004);
  group.add(neck);

  // 5. Cranium & facial relief
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.068, 32, 28), marbleMat);
  head.scale.set(0.86, 1.12, 0.98);
  head.position.set(0, 0.338, 0.008);
  group.add(head);

  // Brow ridge, nose bridge, cheekbones, chin, laurel crown
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.015, 0.024), marbleMat);
  brow.position.set(0, 0.354, 0.063);
  group.add(brow);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.032, 12), marbleMat);
  nose.rotation.x = Math.PI * 0.18;
  nose.position.set(0, 0.334, 0.074);
  group.add(nose);

  const chin = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 14), marbleMat);
  chin.position.set(0, 0.286, 0.053);
  group.add(chin);

  // Sculpted classical curls crown (clustered spheres along crown arc)
  for (let i = 0; i < 12; i++) {
    const a = -Math.PI * 0.72 + (i / 11) * Math.PI * 1.44;
    const curl = new THREE.Mesh(new THREE.SphereGeometry(0.021, 14, 12), marbleMat);
    curl.position.set(Math.sin(a) * 0.058, 0.382 + Math.cos(a) * 0.014, Math.cos(a) * 0.048 - 0.004);
    group.add(curl);
  }

  // Offset slightly so center sits around y = 0.21 m
  group.position.set(0, -0.19, 0);
  return group;
}

function buildTurboImpellerSpecimen(maxAniso: number): THREE.Group {
  const group = new THREE.Group();
  const titaniumTex = makeBrushedMetalTexture(maxAniso, '#8C96A6');
  const darkAnodizedTex = makeBrushedMetalTexture(maxAniso, '#283140');

  const alloyMat = new THREE.MeshStandardMaterial({
    map: titaniumTex,
    roughness: 0.26,
    metalness: 0.86,
  });
  const housingMat = new THREE.MeshStandardMaterial({
    map: darkAnodizedTex,
    roughness: 0.56,
    metalness: 0.62,
  });
  const accentRingMat = new THREE.MeshStandardMaterial({
    color: 0x00a8d6,
    roughness: 0.22,
    metalness: 0.82,
  });

  // Tilt the impeller toward the dual stereo sensors so blade depth relief is super legible
  const rotorPivot = new THREE.Group();
  rotorPivot.position.set(0, 0.16, 0);
  rotorPivot.rotation.x = Math.PI * 0.36;
  group.add(rotorPivot);

  // 1. Machined backplate flange
  const backplate = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.142, 0.022, 48), housingMat);
  backplate.position.y = -0.012;
  rotorPivot.add(backplate);

  // Anodized cyan telemetry trim collar
  const trimRing = new THREE.Mesh(new THREE.TorusGeometry(0.122, 0.006, 14, 48), accentRingMat);
  trimRing.rotation.x = Math.PI / 2;
  trimRing.position.y = 0.002;
  rotorPivot.add(trimRing);

  // 2. Sculpted nose cone hub via LatheGeometry
  const hubPts = [
    new THREE.Vector2(0.088, 0.0),
    new THREE.Vector2(0.068, 0.015),
    new THREE.Vector2(0.044, 0.046),
    new THREE.Vector2(0.028, 0.088),
    new THREE.Vector2(0.016, 0.112),
    new THREE.Vector2(0.0, 0.118),
  ];
  const hub = new THREE.Mesh(new THREE.LatheGeometry(hubPts, 36), alloyMat);
  rotorPivot.add(hub);

  // Hex locknut at nose tip
  const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.016, 6), housingMat);
  nut.position.y = 0.118;
  rotorPivot.add(nut);

  // 3. 10 Swept curved compressor blades (ExtrudeGeometry with bevels)
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0.022, 0.0);
  bladeShape.quadraticCurveTo(0.072, 0.018, 0.112, 0.008);
  bladeShape.lineTo(0.114, 0.042);
  bladeShape.quadraticCurveTo(0.068, 0.068, 0.022, 0.092);
  bladeShape.closePath();

  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.006,
    bevelEnabled: true,
    bevelThickness: 0.0018,
    bevelSize: 0.0015,
    bevelSegments: 2,
  });
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2;
    const blade = new THREE.Mesh(bladeGeo, alloyMat);
    blade.rotation.y = angle;
    blade.rotation.z = 0.14;
    rotorPivot.add(blade);
  }

  // 4. Perimeter hex bolts via InstancedMesh (12 bolts)
  const boltGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.012, 6);
  const bolts = new THREE.InstancedMesh(boltGeo, alloyMat, 12);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * 0.13, 0.005, Math.sin(a) * 0.13);
    dummy.rotation.set(0, a, 0);
    dummy.updateMatrix();
    bolts.setMatrixAt(i, dummy.matrix);
  }
  bolts.computeBoundingSphere();
  rotorPivot.add(bolts);

  // Machined cradle stand holding the impeller flush on optical bench
  const standBase = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.024, 0.14), housingMat);
  standBase.position.set(0, 0.012, -0.02);
  group.add(standBase);

  const standArm = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.12, 0.036), housingMat);
  standArm.position.set(0, 0.08, -0.055);
  group.add(standArm);

  group.position.set(0, -0.15, 0);
  return group;
}

function buildAmphoraSpecimen(maxAniso: number): THREE.Group {
  const group = new THREE.Group();
  const terraTex = makeTerracottaTexture(maxAniso);
  const terraMat = new THREE.MeshStandardMaterial({
    map: terraTex,
    roughness: 0.72,
    metalness: 0.04,
  });
  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    roughness: 0.16,
    metalness: 0.12,
  });
  const slateMat = new THREE.MeshStandardMaterial({
    color: 0x333a47,
    roughness: 0.82,
    metalness: 0.08,
  });

  // 1. Ceramic display coaster
  const coaster = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.148, 0.016, 36), slateMat);
  coaster.position.y = 0.008;
  group.add(coaster);

  // 2. LatheGeometry Amphora body
  const amphoraPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.048, 0.0),
    new THREE.Vector2(0.042, 0.022),
    new THREE.Vector2(0.068, 0.078),
    new THREE.Vector2(0.094, 0.155),
    new THREE.Vector2(0.082, 0.215),
    new THREE.Vector2(0.044, 0.252),
    new THREE.Vector2(0.038, 0.295),
    new THREE.Vector2(0.056, 0.318),
    new THREE.Vector2(0.048, 0.324),
    new THREE.Vector2(0.032, 0.295),
  ];
  const vessel = new THREE.Mesh(new THREE.LatheGeometry(amphoraPts, 40), terraMat);
  vessel.position.set(-0.032, 0.016, 0);
  group.add(vessel);

  // 3. Dual curved handles via TubeGeometry
  for (const side of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.032 + side * 0.042, 0.292, 0),
      new THREE.Vector3(-0.032 + side * 0.102, 0.278, 0),
      new THREE.Vector3(-0.032 + side * 0.106, 0.212, 0),
      new THREE.Vector3(-0.032 + side * 0.082, 0.175, 0),
    ]);
    const handle = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.0095, 10, false), terraMat);
    group.add(handle);
  }

  // 4. Adjacent faceted quartz mineral cluster (provides sharp angular depth planes)
  const crystalSpecs = [
    { x: 0.095, y: 0.058, z: 0.038, r: 0.022, h: 0.105, rx: 0.18, rz: -0.24 },
    { x: 0.118, y: 0.045, z: 0.012, r: 0.017, h: 0.082, rx: -0.15, rz: -0.42 },
    { x: 0.074, y: 0.038, z: 0.058, r: 0.015, h: 0.068, rx: 0.32, rz: 0.12 },
  ];
  for (const cs of crystalSpecs) {
    const prism = new THREE.Mesh(new THREE.CylinderGeometry(cs.r * 0.18, cs.r, cs.h, 6), crystalMat);
    prism.position.set(cs.x, cs.y, cs.z);
    prism.rotation.set(cs.rx, 0.4, cs.rz);
    group.add(prism);
  }

  group.position.set(0, -0.16, 0);
  return group;
}

function buildBrutalistMaquetteSpecimen(maxAniso: number): THREE.Group {
  const group = new THREE.Group();
  const concreteTex = makeConcreteTexture(maxAniso);
  const concreteMat = new THREE.MeshStandardMaterial({
    map: concreteTex,
    roughness: 0.85,
    metalness: 0.05,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x1e242e,
    roughness: 0.38,
    metalness: 0.78,
  });
  const warmTimberMat = new THREE.MeshStandardMaterial({
    color: 0xa6744c,
    roughness: 0.62,
    metalness: 0.04,
  });

  // 1. Stepped architectural site plinth
  const siteBase = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.022, 0.28), darkSteelMat);
  siteBase.position.y = 0.011;
  group.add(siteBase);

  // 2. Ground-level recessed podium & concrete pilotis columns
  const podium = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 0.18), concreteMat);
  podium.position.set(-0.03, 0.057, -0.015);
  group.add(podium);

  for (let i = 0; i < 4; i++) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.105, 16), concreteMat);
    col.position.set(0.08 + (i % 2) * 0.055, 0.074, -0.05 + Math.floor(i / 2) * 0.10);
    group.add(col);
  }

  // 3. Dramatic cantilevered upper concrete block (strong foreground-background depth jump!)
  const cantilever = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.072, 0.145), concreteMat);
  cantilever.position.set(0.035, 0.142, 0.028);
  group.add(cantilever);

  // Recessed timber acoustic soffit & fenestration louvers
  const timberCore = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.052, 0.095), warmTimberMat);
  timberCore.position.set(-0.055, 0.132, 0.058);
  group.add(timberCore);

  // Vertical brise-soleil concrete fins across cantilever facade
  for (let i = 0; i < 6; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.068, 0.022), darkSteelMat);
    fin.position.set(-0.03 + i * 0.034, 0.142, 0.104);
    group.add(fin);
  }

  // 4. Vertical brutalist stair tower & rooftop pavilion
  const stairTower = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.26, 0.096), concreteMat);
  stairTower.position.set(-0.095, 0.152, -0.032);
  group.add(stairTower);

  const roofPavilion = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.056, 0.105), concreteMat);
  roofPavilion.position.set(0.035, 0.206, -0.005);
  group.add(roofPavilion);

  // Rooftop skylight frame
  const skylight = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.018, 0.055), darkSteelMat);
  skylight.position.set(0.035, 0.242, -0.005);
  group.add(skylight);

  group.position.set(0, -0.14, 0);
  return group;
}

// --- Custom Metric Linear Depth Encoding Shader (16-bit millimeter precision in R,G) ---
const LINEAR_DEPTH_VERTEX = `
  varying float vCameraDist;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vCameraDist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const LINEAR_DEPTH_FRAGMENT = `
  varying float vCameraDist;
  void main() {
    // Pack millimeter distance [0 .. 65535 mm] into R (high byte) and G (low byte)
    float mm = clamp(vCameraDist * 1000.0, 0.0, 65535.0);
    float hi = floor(mm / 256.0);
    float lo = floor(mm - hi * 256.0);
    gl_FragColor = vec4(hi / 255.0, lo / 255.0, 0.0, 1.0);
  }
`;

export interface DualStereoFrameResult {
  width: number;
  height: number;
  leftRgba: Uint8ClampedArray;
  rightRgba: Uint8ClampedArray;
  depthMm: Uint16Array;
  confidence: Uint8Array;
  centerDistanceM: number;
}

/**
 * Dual-Sensor Calibrated Optical Bench Engine.
 * Renders real hardware-separated stereo frames (Ultrawide rectified Left + Main Wide Right)
 * separated by exact physical baseline B, plus 16-bit metric camera depth and texture-energy confidence.
 */
export class DualSensorOpticalBench {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private envMap: THREE.Texture;
  private keyLight: THREE.DirectionalLight;
  private torchLight: THREE.PointLight;
  private specimenHolder: THREE.Group;
  private currentSpecimenId: string | null = null;
  private depthMaterial: THREE.ShaderMaterial;

  private renderWidth: number;
  private renderHeight: number;
  private colorTarget: THREE.WebGLRenderTarget;
  private depthTarget: THREE.WebGLRenderTarget;
  private readBufA: Uint8Array;
  private readBufB: Uint8Array;
  private readDepthBuf: Uint8Array;

  constructor(width = 320, height = 240) {
    this.renderWidth = width;
    this.renderHeight = height;

    const isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height, false);
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x11151d);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envMap;
    pmrem.dispose();

    // 3-point calibrated optical studio lighting
    const hemi = new THREE.HemisphereLight(0xcce4ff, 0x26201c, 0.85);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff4e6, 2.2);
    this.keyLight.position.set(1.2, 1.8, 1.5);
    this.scene.add(this.keyLight);

    const rimLight = new THREE.DirectionalLight(0x7cc8ff, 1.15);
    rimLight.position.set(-1.4, 1.1, -1.2);
    this.scene.add(rimLight);

    this.torchLight = new THREE.PointLight(0xffffff, 0.0, 4.0, 1.4);
    this.torchLight.position.set(0, 0.15, 0.85);
    this.scene.add(this.torchLight);

    // Calibrated optical bench table & smooth studio cyclorama backdrop
    // (The smooth backdrop deliberately has low gradient texture so SGBM confidence
    // naturally drops on the empty wall, demonstrating the #FF4D4D hatched overlay!)
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const matTex = makeCalibrationMatTexture(maxAniso);
    const benchTable = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 1.6),
      new THREE.MeshStandardMaterial({
        map: matTex,
        roughness: 0.78,
        metalness: 0.1,
      })
    );
    benchTable.rotation.x = -Math.PI / 2;
    benchTable.position.y = -0.19;
    this.scene.add(benchTable);

    // Untextured matte studio sweep wall behind specimen (~1.45 m behind origin)
    const sweepWall = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 2.4),
      new THREE.MeshStandardMaterial({
        color: 0x161b24,
        roughness: 0.96,
        metalness: 0.0,
      })
    );
    sweepWall.position.set(0, 0.35, -0.78);
    this.scene.add(sweepWall);

    this.specimenHolder = new THREE.Group();
    this.scene.add(this.specimenHolder);

    this.depthMaterial = new THREE.ShaderMaterial({
      vertexShader: LINEAR_DEPTH_VERTEX,
      fragmentShader: LINEAR_DEPTH_FRAGMENT,
      side: THREE.DoubleSide,
    });

    this.colorTarget = new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      colorSpace: THREE.SRGBColorSpace,
    });

    this.depthTarget = new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    });

    const byteCount = width * height * 4;
    this.readBufA = new Uint8Array(byteCount);
    this.readBufB = new Uint8Array(byteCount);
    this.readDepthBuf = new Uint8Array(byteCount);

    this.setSpecimen('specimen_bust');
  }

  public setSpecimen(
    specimenId: Extract<
      CaptureInputSource,
      'specimen_bust' | 'specimen_impeller' | 'specimen_amphora' | 'specimen_maquette'
    >
  ) {
    if (this.currentSpecimenId === specimenId) return;
    this.currentSpecimenId = specimenId;

    // Dispose old specimen meshes
    while (this.specimenHolder.children.length > 0) {
      const child = this.specimenHolder.children[0];
      this.specimenHolder.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if ('map' in m && m.map) (m.map as THREE.Texture).dispose();
            m.dispose();
          });
        }
      });
    }

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    let built: THREE.Group;
    switch (specimenId) {
      case 'specimen_impeller':
        built = buildTurboImpellerSpecimen(maxAniso);
        break;
      case 'specimen_amphora':
        built = buildAmphoraSpecimen(maxAniso);
        break;
      case 'specimen_maquette':
        built = buildBrutalistMaquetteSpecimen(maxAniso);
        break;
      case 'specimen_bust':
      default:
        built = buildMarbleBustSpecimen(maxAniso);
        break;
    }
    this.specimenHolder.add(built);
  }

  public captureDualStereoPair(params: {
    calibration: CameraCalibration;
    distanceM: number;
    yawRad: number;
    pitchRad: number;
    torchOn: boolean;
    exposureGain?: number;
  }): DualStereoFrameResult {
    const { calibration, distanceM, yawRad, pitchRad, torchOn, exposureGain = 1.0 } = params;
    const w = this.renderWidth;
    const h = this.renderHeight;

    this.torchLight.intensity = torchOn ? 2.6 : 0.0;
    this.renderer.toneMappingExposure = 1.15 * exposureGain;

    // Derive exact vertical FOV from calibrated f_rect & captureHeight:
    // fovY = 2 * atan(H / (2 * f_rect))
    const fovYDeg =
      (2 * Math.atan(calibration.captureHeight / (2 * calibration.fRect)) * 180) / Math.PI;
    const cam = new THREE.PerspectiveCamera(fovYDeg, w / h, 0.12, 6.0);

    // Orbit camera around specimen origin (0, 0, 0)
    const target = new THREE.Vector3(0, 0.01, 0);
    const clampedPitch = Math.max(-0.45, Math.min(0.65, pitchRad));
    const camCenter = new THREE.Vector3(
      Math.sin(yawRad) * Math.cos(clampedPitch) * distanceM,
      Math.sin(clampedPitch) * distanceM + 0.03,
      Math.cos(yawRad) * Math.cos(clampedPitch) * distanceM
    );

    // Construct camera basis vectors for physical parallel-axis rectified stereo baseline B
    const forward = target.clone().sub(camCenter).normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const rightAxis = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
    const halfB = calibration.baselineM * 0.5;

    // Position torch near camera optical center
    this.torchLight.position.copy(camCenter);

    // --- 1. Render Rectified Left (Ultrawide cropped to Main FOV) ---
    const leftPos = camCenter.clone().addScaledVector(rightAxis, -halfB);
    cam.position.copy(leftPos);
    cam.lookAt(leftPos.clone().add(forward));
    cam.updateMatrixWorld();

    this.scene.overrideMaterial = null;
    this.renderer.setRenderTarget(this.colorTarget);
    this.renderer.render(this.scene, cam);
    this.renderer.readRenderTargetPixels(this.colorTarget, 0, 0, w, h, this.readBufA);

    // --- 2. Render Rectified Right (Main Wide sensor) ---
    const rightPos = camCenter.clone().addScaledVector(rightAxis, halfB);
    cam.position.copy(rightPos);
    cam.lookAt(rightPos.clone().add(forward));
    cam.updateMatrixWorld();

    this.renderer.setRenderTarget(this.colorTarget);
    this.renderer.render(this.scene, cam);
    this.renderer.readRenderTargetPixels(this.colorTarget, 0, 0, w, h, this.readBufB);

    // --- 3. Render Exact 16-bit Metric Depth aligned to Right (Main Wide) frame ---
    this.scene.overrideMaterial = this.depthMaterial;
    this.renderer.setRenderTarget(this.depthTarget);
    this.renderer.render(this.scene, cam);
    this.renderer.readRenderTargetPixels(this.depthTarget, 0, 0, w, h, this.readDepthBuf);
    this.scene.overrideMaterial = null;
    this.renderer.setRenderTarget(null);

    // Flip Y from WebGL bottom-up origin to standard top-down ImageData layout
    const total = w * h;
    const leftRgba = new Uint8ClampedArray(total * 4);
    const rightRgba = new Uint8ClampedArray(total * 4);
    const depthMm = new Uint16Array(total);
    const confidence = new Uint8Array(total);

    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * w;
      const dstRow = y * w;
      for (let x = 0; x < w; x++) {
        const si4 = (srcRow + x) * 4;
        const di4 = (dstRow + x) * 4;

        leftRgba[di4] = this.readBufA[si4];
        leftRgba[di4 + 1] = this.readBufA[si4 + 1];
        leftRgba[di4 + 2] = this.readBufA[si4 + 2];
        leftRgba[di4 + 3] = 255;

        rightRgba[di4] = this.readBufB[si4];
        rightRgba[di4 + 1] = this.readBufB[si4 + 1];
        rightRgba[di4 + 2] = this.readBufB[si4 + 2];
        rightRgba[di4 + 3] = 255;

        const mm = this.readDepthBuf[si4] * 256 + this.readDepthBuf[si4 + 1];
        // Clamp valid metric reconstruction window [0.25m, 3.0m]
        depthMm[dstRow + x] = mm >= 250 && mm <= 3000 ? mm : 0;
      }
    }

    // Compute realistic StereoSGBM confidence map from local RGB texture gradient energy
    // Smooth untextured sweep wall regions naturally score < 88 (triggering #FF4D4D hatch)
    for (let y = 1; y < h - 1; y++) {
      const rOff = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = rOff + x;
        const oL = (idx - 1) * 4;
        const oR = (idx + 1) * 4;
        const oU = (idx - w) * 4;
        const oD = (idx + w) * 4;

        const gx =
          Math.abs(rightRgba[oR] - rightRgba[oL]) +
          Math.abs(rightRgba[oR + 1] - rightRgba[oL + 1]) +
          Math.abs(rightRgba[oR + 2] - rightRgba[oL + 2]);
        const gy =
          Math.abs(rightRgba[oD] - rightRgba[oU]) +
          Math.abs(rightRgba[oD + 1] - rightRgba[oU + 1]) +
          Math.abs(rightRgba[oD + 2] - rightRgba[oU + 2]);

        const grad = gx + gy;
        const zM = depthMm[idx] * 0.001;
        // Foreground object within working range + textured surface = high stereo confidence
        const rangeFactor = zM >= 0.25 && zM <= 1.35 ? 95 : 22;
        const score = Math.min(255, Math.round(rangeFactor + grad * 2.4));
        confidence[idx] = depthMm[idx] > 0 ? score : 0;
      }
    }

    // Center-pixel metric distance readout (median of 5x5 center patch)
    const cx = Math.floor(w / 2);
    const cy = Math.floor(h / 2);
    const centerSamples: number[] = [];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const mm = depthMm[(cy + dy) * w + (cx + dx)];
        if (mm > 0) centerSamples.push(mm * 0.001);
      }
    }
    centerSamples.sort((a, b) => a - b);
    const centerDistanceM =
      centerSamples.length > 0 ? centerSamples[Math.floor(centerSamples.length / 2)] : distanceM;

    return {
      width: w,
      height: h,
      leftRgba,
      rightRgba,
      depthMm,
      confidence,
      centerDistanceM,
    };
  }

  public dispose() {
    this.colorTarget.dispose();
    this.depthTarget.dispose();
    this.depthMaterial.dispose();
    this.envMap.dispose();
    this.renderer.dispose();
  }
}

/**
 * Helper: renders an RGBA Uint8ClampedArray into an offscreen HTMLCanvas and returns a PNG/JPEG DataURL.
 */
export function rgbaToDataUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mimeType: 'image/png' | 'image/jpeg' = 'image/jpeg',
  quality = 0.92
): string {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);
  return c.toDataURL(mimeType, quality);
}

/**
 * Decodes an image DataURL back into raw RGBA pixels at exact target dimensions.
 */
export function dataUrlToRgba(
  dataUrl: string,
  width: number,
  height: number
): Promise<Uint8ClampedArray> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      resolve(data);
    };
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
}
