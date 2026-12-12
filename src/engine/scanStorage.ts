import type { CameraCalibration, ScanProject } from '../types/steriolith';

const DB_NAME = 'steriolith_scans_db';
const DB_VERSION = 1;
const STORE_NAME = 'scans';
const CAL_KEY = 'steriolith_calibration_v1';
const GATE_PASSED_KEY = 'steriolith_gate_verified_v1';

interface StoredScanRecord {
  id: string;
  title: string;
  timestamp: number;
  source: ScanProject['source'];
  calibration: CameraCalibration;
  tuning: ScanProject['tuning'];
  depthWidth: number;
  depthHeight: number;
  depthMmBuffer: ArrayBuffer;
  confidenceBuffer: ArrayBuffer;
  albedoDataUrl: string;
  leftRectDataUrl: string;
  rightRectDataUrl: string;
  previewThumbDataUrl: string;
  vertexCount: number;
  triangleCount: number;
  centerDistanceM: number;
}

function openScanDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function toStoredRecord(scan: ScanProject): StoredScanRecord {
  return {
    id: scan.id,
    title: scan.title,
    timestamp: scan.timestamp,
    source: scan.source,
    calibration: scan.calibration,
    tuning: scan.tuning,
    depthWidth: scan.depthWidth,
    depthHeight: scan.depthHeight,
    depthMmBuffer: scan.depthMm.slice().buffer,
    confidenceBuffer: scan.confidence.slice().buffer,
    albedoDataUrl: scan.albedoDataUrl,
    leftRectDataUrl: scan.leftRectDataUrl,
    rightRectDataUrl: scan.rightRectDataUrl,
    previewThumbDataUrl: scan.previewThumbDataUrl,
    vertexCount: scan.vertexCount,
    triangleCount: scan.triangleCount,
    centerDistanceM: scan.centerDistanceM,
  };
}

function fromStoredRecord(rec: StoredScanRecord): ScanProject {
  return {
    id: rec.id,
    title: rec.title,
    timestamp: rec.timestamp,
    source: rec.source,
    calibration: rec.calibration,
    tuning: rec.tuning,
    depthWidth: rec.depthWidth,
    depthHeight: rec.depthHeight,
    depthMm: new Uint16Array(rec.depthMmBuffer),
    confidence: new Uint8Array(rec.confidenceBuffer),
    albedoDataUrl: rec.albedoDataUrl,
    leftRectDataUrl: rec.leftRectDataUrl,
    rightRectDataUrl: rec.rightRectDataUrl,
    previewThumbDataUrl: rec.previewThumbDataUrl,
    vertexCount: rec.vertexCount,
    triangleCount: rec.triangleCount,
    centerDistanceM: rec.centerDistanceM,
  };
}

export async function loadAllScans(): Promise<ScanProject[]> {
  try {
    const db = await openScanDb();
    return await new Promise<ScanProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result as StoredScanRecord[]) || [];
        const scans = records.map(fromStoredRecord).sort((a, b) => b.timestamp - a.timestamp);
        resolve(scans);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveScanRecord(scan: ScanProject): Promise<void> {
  try {
    const db = await openScanDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(toStoredRecord(scan));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful degradation in restricted iframe contexts
  }
}

export async function deleteScanRecord(id: string): Promise<void> {
  try {
    const db = await openScanDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful degradation
  }
}

export function loadSavedCalibration(): CameraCalibration | null {
  try {
    const raw = localStorage.getItem(CAL_KEY);
    return raw ? (JSON.parse(raw) as CameraCalibration) : null;
  } catch {
    return null;
  }
}

export function saveCalibration(cal: CameraCalibration): void {
  try {
    localStorage.setItem(CAL_KEY, JSON.stringify(cal));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadGateVerified(): boolean {
  try {
    return localStorage.getItem(GATE_PASSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveGateVerified(verified: boolean): void {
  try {
    localStorage.setItem(GATE_PASSED_KEY, verified ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}
