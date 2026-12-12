export type AppScreen = 'calibration' | 'capture' | 'inspector' | 'gallery';

export type SensorSyncType = 'CALIBRATED' | 'APPROXIMATE';

export type ViewfinderShaderMode = 'rgb' | 'depth' | 'anaglyph' | 'sbs';

export type InspectorShadingMode = 'textured' | 'clay' | 'wireframe' | 'points' | 'depth';

export type CaptureInputSource =
  | 'specimen_bust'
  | 'specimen_impeller'
  | 'specimen_amphora'
  | 'specimen_maquette'
  | 'live_webcam'
  | 'custom_stereo_pair';

export interface CameraCalibration {
  logicalCameraId: string;
  mainPhysicalId: string;
  ultraPhysicalId: string;
  mainFocalMmEq: number;
  ultraFocalMmEq: number;
  sensorSyncType: SensorSyncType;
  /** Rectified focal length in pixels at captureWidth x captureHeight */
  fRect: number;
  /** Principal point X in pixels */
  cx: number;
  /** Principal point Y in pixels */
  cy: number;
  /** Physical stereo baseline in meters */
  baselineM: number;
  /** Capture width in pixels (4:3) */
  captureWidth: number;
  /** Capture height in pixels (4:3) */
  captureHeight: number;
  /** Active sensor array size before scaling */
  activeArrayWidth: number;
  activeArrayHeight: number;
  /** Distortion coefficients [k1, k2, k3, k4, k5] for Ultrawide */
  ultraDistortion: [number, number, number, number, number];
  /** Distortion coefficients [k1, k2, k3, k4, k5] for Main Wide */
  mainDistortion: [number, number, number, number, number];
  /** Pose rotation quaternion [x, y, z, w] */
  poseRotationQuat: [number, number, number, number];
  /** Pose translation [tx, ty, tz] in meters */
  poseTranslationM: [number, number, number];
  /** Reprojection RMS error in pixels (from factory or ChArUco self-calibration) */
  rmsErrorPx: number;
  calibratedAt: number;
  calibrationSource: 'factory_oem' | 'charuco_self_cal';
}

export interface MeshTuningParams {
  /** Far clip plane in meters (0.30 - 3.00) */
  farClipM: number;
  /** Silhouette edge depth discontinuity threshold tau_edge in meters (0.01 - 0.15) */
  edgeCutM: number;
  /** WLS edge-preserving smoothing weight (0.0 - 1.0) */
  wlsSmoothing: number;
  /** Extrude perimeter boundary back to Z_farClip for manifold 3D-printable STL */
  watertightCap: boolean;
}

export interface ReconstructedMeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array; // linear RGB 0..1 for point cloud / PLY
  depthNormalized: Float32Array; // 0..1 normalized depth for Turbo depth shader
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  validPixelRatio: number;
  buildTimeMs: number;
}

export interface ScanProject {
  id: string;
  title: string;
  timestamp: number;
  source: CaptureInputSource;
  calibration: CameraCalibration;
  tuning: MeshTuningParams;
  /** Processing grid dimensions for the cached depth map */
  depthWidth: number;
  depthHeight: number;
  /** 16-bit millimeter depth map (0 = invalid, 1..65535 = mm) */
  depthMm: Uint16Array;
  /** Per-pixel confidence (0..255) from StereoSGBM L-R consistency & texture energy */
  confidence: Uint8Array;
  /** Data URLs for persisted rectified textures & thumbnails */
  albedoDataUrl: string;
  leftRectDataUrl: string;
  rightRectDataUrl: string;
  previewThumbDataUrl: string;
  vertexCount: number;
  triangleCount: number;
  centerDistanceM: number;
}

export interface RulerMeasurement {
  id: string;
  pointA: [number, number, number];
  pointB: [number, number, number];
  distanceMeters: number;
}
