/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import type {
  AppScreen,
  CameraCalibration,
  ReconstructedMeshData,
  ScanProject,
} from './types/steriolith';
import { createFactoryCalibration } from './engine/stereoMath';
import {
  deleteScanRecord,
  loadAllScans,
  loadGateVerified,
  loadSavedCalibration,
  saveCalibration,
  saveGateVerified,
  saveScanRecord,
} from './engine/scanStorage';
import { DualSensorOpticalBench, rgbaToDataUrl } from './engine/opticalBench';
import { buildMetricMesh } from './engine/meshBuilder';
import { CalibrationGateScreen } from './components/CalibrationGateScreen';
import { CaptureStudioScreen } from './components/CaptureStudioScreen';
import { ModelInspectorScreen } from './components/ModelInspectorScreen';
import { ScanGalleryScreen } from './components/ScanGalleryScreen';
import { ExportBottomSheet } from './components/ExportBottomSheet';

/**
 * Generates two real calibrated starter scans directly through the dual-sensor optical bench
 * when the local scan database is empty, so Scan Gallery & 3D Inspector are immediately live.
 */
function createInitialCalibratedScans(cal: CameraCalibration): ScanProject[] {
  const bench = new DualSensorOpticalBench(300, 225);
  try {
    const presets = [
      {
        id: 'seed_marble_bust',
        source: 'specimen_bust' as const,
        title: 'Marble Portrait Bust',
        distanceM: 0.68,
        yawRad: 0.28,
        pitchRad: 0.14,
        offsetMs: 1000 * 60 * 18,
      },
      {
        id: 'seed_turbo_impeller',
        source: 'specimen_impeller' as const,
        title: 'Machined Turbo Impeller',
        distanceM: 0.56,
        yawRad: -0.22,
        pitchRad: 0.2,
        offsetMs: 1000 * 60 * 64,
      },
    ];

    return presets.map((p) => {
      bench.setSpecimen(p.source);
      const frame = bench.captureDualStereoPair({
        calibration: cal,
        distanceM: p.distanceM,
        yawRad: p.yawRad,
        pitchRad: p.pitchRad,
        torchOn: false,
      });

      const tuning = {
        farClipM: p.distanceM + 0.48,
        edgeCutM: 0.04,
        wlsSmoothing: 0.45,
        watertightCap: false,
      };

      const mesh = buildMetricMesh(
        frame.depthMm,
        frame.rightRgba,
        frame.width,
        frame.height,
        cal,
        tuning
      );

      const albedoUrl = rgbaToDataUrl(frame.rightRgba, frame.width, frame.height, 'image/jpeg', 0.9);
      const leftUrl = rgbaToDataUrl(frame.leftRgba, frame.width, frame.height, 'image/jpeg', 0.85);

      return {
        id: p.id,
        title: p.title,
        timestamp: Date.now() - p.offsetMs,
        source: p.source,
        calibration: { ...cal },
        tuning,
        depthWidth: frame.width,
        depthHeight: frame.height,
        depthMm: new Uint16Array(frame.depthMm),
        confidence: new Uint8Array(frame.confidence),
        albedoDataUrl: albedoUrl,
        leftRectDataUrl: leftUrl,
        rightRectDataUrl: albedoUrl,
        previewThumbDataUrl: albedoUrl,
        vertexCount: mesh.vertexCount,
        triangleCount: mesh.triangleCount,
        centerDistanceM: frame.centerDistanceM,
      };
    });
  } finally {
    bench.dispose();
  }
}

export default function App() {
  const [calibration, setCalibration] = useState<CameraCalibration>(
    () => loadSavedCalibration() ?? createFactoryCalibration()
  );
  const [screen, setScreen] = useState<AppScreen>(() =>
    loadGateVerified() ? 'capture' : 'calibration'
  );
  const [scans, setScans] = useState<ScanProject[]>([]);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const [exportMesh, setExportMesh] = useState<ReconstructedMeshData | null>(null);

  // Hydrate scans from local IndexedDB (or synthesize calibrated bench starter scans on first run)
  useEffect(() => {
    let active = true;
    loadAllScans().then(async (loaded) => {
      if (!active) return;
      if (loaded.length > 0) {
        setScans(loaded);
      } else {
        const seeded = createInitialCalibratedScans(calibration);
        setScans(seeded);
        for (const s of seeded) {
          await saveScanRecord(s);
        }
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpdateCalibration = useCallback((next: CameraCalibration) => {
    setCalibration(next);
    saveCalibration(next);
  }, []);

  const handleEnterStudio = useCallback(() => {
    saveGateVerified(true);
    setScreen('capture');
  }, []);

  const handleCaptureComplete = useCallback((newScan: ScanProject) => {
    setScans((prev) => [newScan, ...prev]);
    setActiveScanId(newScan.id);
    setScreen('inspector');
    void saveScanRecord(newScan);
  }, []);

  const handleUpdateScan = useCallback((updated: ScanProject) => {
    setScans((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    void saveScanRecord(updated);
  }, []);

  const handleDeleteScan = useCallback(
    (id: string) => {
      setScans((prev) => prev.filter((s) => s.id !== id));
      if (activeScanId === id) {
        setActiveScanId(null);
      }
      void deleteScanRecord(id);
    },
    [activeScanId]
  );

  const handleOpenScan = useCallback((scan: ScanProject) => {
    setActiveScanId(scan.id);
    setScreen('inspector');
  }, []);

  const activeScan = scans.find((s) => s.id === activeScanId) ?? scans[0] ?? null;

  return (
    <div className="min-h-screen w-full bg-[#0B0D10] text-[#F8FAFC]">
      {screen === 'calibration' && (
        <CalibrationGateScreen
          calibration={calibration}
          scanCount={scans.length}
          onUpdateCalibration={handleUpdateCalibration}
          onEnterStudio={handleEnterStudio}
          onOpenGallery={() => setScreen('gallery')}
        />
      )}

      {screen === 'capture' && (
        <CaptureStudioScreen
          calibration={calibration}
          latestScan={scans[0] ?? null}
          scanCount={scans.length}
          onCaptureComplete={handleCaptureComplete}
          onOpenCalibration={() => setScreen('calibration')}
          onOpenGallery={() => setScreen('gallery')}
        />
      )}

      {screen === 'inspector' && activeScan && (
        <ModelInspectorScreen
          scan={activeScan}
          onBack={() => setScreen('capture')}
          onUpdateScan={handleUpdateScan}
          onOpenExport={(mesh) => setExportMesh(mesh)}
        />
      )}

      {screen === 'gallery' && (
        <ScanGalleryScreen
          scans={scans}
          onOpenScan={handleOpenScan}
          onDeleteScan={handleDeleteScan}
          onNewScan={() => setScreen('capture')}
          onOpenCalibration={() => setScreen('calibration')}
        />
      )}

      {exportMesh && activeScan && (
        <ExportBottomSheet
          scan={activeScan}
          mesh={exportMesh}
          onClose={() => setExportMesh(null)}
        />
      )}
    </div>
  );
}
