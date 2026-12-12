import React, { useState } from 'react';
import { X, Download, Check, Copy, Box, Layers, FileArchive, Printer, Glasses } from 'lucide-react';
import type { ReconstructedMeshData, ScanProject } from '../types/steriolith';
import {
  exportGlbBlob,
  exportObjZipBlob,
  exportPlyBinaryBlob,
  exportStereoMediaZipBlob,
  exportStlBinaryBlob,
  type TextureExportResolution,
} from '../engine/exporters';
import { triggerBlobDownload } from '../engine/zipWriter';

interface ExportBottomSheetProps {
  scan: ScanProject;
  mesh: ReconstructedMeshData;
  onClose: () => void;
}

type ExportFormatId = 'glb' | 'obj_zip' | 'ply' | 'stl' | 'stereo_media';

function sanitizeFileBase(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'steriolith_scan'
  );
}

function formatSizeKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const ExportBottomSheet: React.FC<ExportBottomSheetProps> = ({
  scan,
  mesh,
  onClose,
}) => {
  const [resolution, setResolution] = useState<TextureExportResolution>('1080p');
  const [busyFormat, setBusyFormat] = useState<ExportFormatId | null>(null);
  const [completedFormat, setCompletedFormat] = useState<ExportFormatId | null>(null);
  const [copiedCal, setCopiedCal] = useState(false);

  const fileBase = sanitizeFileBase(scan.title);

  // Accurate size estimates derived from actual vertex/triangle buffer lengths
  const estGlbBytes =
    mesh.vertexCount * 32 + mesh.triangleCount * 12 + (resolution === 'full_sensor' ? 380_000 : 190_000);
  const estObjBytes =
    mesh.vertexCount * 68 + mesh.triangleCount * 32 + (resolution === 'full_sensor' ? 1_100_000 : 620_000);
  const estPlyBytes = mesh.vertexCount * 27 + mesh.triangleCount * 13 + 320;
  const estStlBytes = 84 + mesh.triangleCount * 50;
  const estStereoBytes = 640_000;

  const formats: Array<{
    id: ExportFormatId;
    title: string;
    ext: string;
    detail: string;
    estBytes: number;
    icon: React.ReactNode;
  }> = [
    {
      id: 'glb',
      title: 'Binary glTF 2.0',
      ext: '.glb',
      detail: 'Positions, normals, UVs, and embedded PBR albedo texture',
      estBytes: estGlbBytes,
      icon: <Box className="w-4 h-4 text-[#00D2FF]" />,
    },
    {
      id: 'obj_zip',
      title: 'Wavefront OBJ Bundle',
      ext: '.zip',
      detail: 'model.obj + material.mtl + albedo.png archive',
      estBytes: estObjBytes,
      icon: <FileArchive className="w-4 h-4 text-[#00D2FF]" />,
    },
    {
      id: 'ply',
      title: 'Binary Colored PLY',
      ext: '.ply',
      detail: 'Little-endian vertex RGB cloud and triangle faces',
      estBytes: estPlyBytes,
      icon: <Layers className="w-4 h-4 text-[#00D2FF]" />,
    },
    {
      id: 'stl',
      title: 'Binary 3D Print STL',
      ext: '.stl',
      detail: scan.tuning.watertightCap
        ? 'Millimeter-scaled watertight solid with extruded back-plate'
        : 'Millimeter surface shell (enable Watertight Back-Plate for solid)',
      estBytes: estStlBytes,
      icon: <Printer className="w-4 h-4 text-[#00D2FF]" />,
    },
    {
      id: 'stereo_media',
      title: 'Stereo SBS + 16-bit Depth Kit',
      ext: '.zip',
      detail: 'Rectified SBS, L/R pair, Turbo + 16-bit depth PNG, calibration.json',
      estBytes: estStereoBytes,
      icon: <Glasses className="w-4 h-4 text-[#FF4D4D]" />,
    },
  ];

  const handleExport = async (formatId: ExportFormatId) => {
    if (busyFormat) return;
    setBusyFormat(formatId);
    setCompletedFormat(null);

    try {
      let blob: Blob;
      let filename: string;

      if (formatId === 'glb') {
        blob = await exportGlbBlob(mesh, scan.albedoDataUrl, resolution);
        filename = `${fileBase}.glb`;
      } else if (formatId === 'obj_zip') {
        blob = await exportObjZipBlob(mesh, scan.albedoDataUrl, resolution);
        filename = `${fileBase}_obj_bundle.zip`;
      } else if (formatId === 'ply') {
        blob = exportPlyBinaryBlob(mesh);
        filename = `${fileBase}.ply`;
      } else if (formatId === 'stl') {
        blob = exportStlBinaryBlob(mesh);
        filename = `${fileBase}_${scan.tuning.watertightCap ? 'watertight' : 'surface'}.stl`;
      } else {
        blob = await exportStereoMediaZipBlob(scan);
        filename = `${fileBase}_stereo_depth_kit.zip`;
      }

      triggerBlobDownload(blob, filename);
      setCompletedFormat(formatId);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleCopyCalibration = async () => {
    const json = JSON.stringify(
      {
        f_rect: scan.calibration.fRect,
        c_x: scan.calibration.cx,
        c_y: scan.calibration.cy,
        baseline_m: scan.calibration.baselineM,
        capture_width: scan.calibration.captureWidth,
        capture_height: scan.calibration.captureHeight,
      },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(json);
      setCopiedCal(true);
      window.setTimeout(() => setCopiedCal(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B0D10]/80 flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Export 3D Model and Stereo Media"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[640px] bg-[#151921] border border-[#262C38] rounded-t-[10px] sm:rounded-[6px] p-6 shadow-[0_12px_40px_rgba(0,0,0,0.75)] max-h-[90vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#262C38]">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
              Export Metric Scan
            </h2>
            <p className="font-telemetry text-xs text-[#94A3B8] mt-0.5">
              {mesh.vertexCount.toLocaleString()} verts · {mesh.triangleCount.toLocaleString()} tris ·{' '}
              {(scan.calibration.baselineM * 1000).toFixed(1)}mm baseline
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Export Sheet"
            className="p-1.5 rounded-[4px] border border-[#262C38] text-[#94A3B8] hover:text-[#F8FAFC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Texture Resolution Toggle */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#262C38]">
          <div>
            <div className="text-xs font-medium text-[#F8FAFC]">Albedo Texture Resolution</div>
            <div className="text-[11px] text-[#94A3B8]">Applies to embedded .GLB and .OBJ exports</div>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-[6px] bg-[#0B0D10] border border-[#262C38]">
            <button
              type="button"
              onClick={() => setResolution('1080p')}
              className={`px-3 py-1 rounded-[4px] font-telemetry text-xs transition-colors cursor-pointer ${
                resolution === '1080p'
                  ? 'bg-[#151921] text-[#F8FAFC] border border-[#00D2FF]'
                  : 'text-[#94A3B8] border border-transparent hover:text-[#F8FAFC]'
              }`}
            >
              1080p
            </button>
            <button
              type="button"
              onClick={() => setResolution('full_sensor')}
              className={`px-3 py-1 rounded-[4px] font-telemetry text-xs transition-colors cursor-pointer ${
                resolution === 'full_sensor'
                  ? 'bg-[#151921] text-[#F8FAFC] border border-[#00D2FF]'
                  : 'text-[#94A3B8] border border-transparent hover:text-[#F8FAFC]'
              }`}
            >
              Full Sensor
            </button>
          </div>
        </div>

        {/* Export Format Cards */}
        <div className="mt-4 space-y-2.5">
          {formats.map((fmt) => {
            const isBusy = busyFormat === fmt.id;
            const isDone = completedFormat === fmt.id;
            return (
              <div
                key={fmt.id}
                className="flex items-center justify-between gap-4 p-3.5 rounded-[6px] bg-[#0B0D10] border border-[#262C38] hover:border-[#00D2FF]/50 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-[4px] bg-[#151921] border border-[#262C38] flex items-center justify-center shrink-0 mt-0.5">
                    {fmt.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-[#F8FAFC]">{fmt.title}</span>
                      <span className="font-telemetry text-xs text-[#94A3B8]">{fmt.ext}</span>
                    </div>
                    <p className="text-xs text-[#94A3B8] mt-0.5">{fmt.detail}</p>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-telemetry text-xs text-[#94A3B8] hidden sm:inline">
                    ~{formatSizeKb(fmt.estBytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleExport(fmt.id)}
                    disabled={busyFormat !== null}
                    className={`flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      isDone
                        ? 'bg-[#10B981] text-[#0B0D10]'
                        : 'bg-[#00D2FF] text-[#0B0D10] hover:bg-[#33DBFF] disabled:opacity-50'
                    }`}
                  >
                    {isDone ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Saved</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>{isBusy ? 'Packing...' : 'Save'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer Utility Action */}
        <div className="mt-5 pt-4 border-t border-[#262C38] flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={handleCopyCalibration}
            className="flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#F8FAFC] transition-colors cursor-pointer"
          >
            {copiedCal ? (
              <Check className="w-3.5 h-3.5 text-[#10B981]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedCal ? 'calibration.json Copied' : 'Copy calibration.json'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-[6px] border border-[#262C38] text-xs font-medium text-[#F8FAFC] hover:border-[#00D2FF]/50 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
