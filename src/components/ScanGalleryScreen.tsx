import React from 'react';
import { Plus, Trash2, ArrowLeft, SlidersHorizontal, Box } from 'lucide-react';
import type { ScanProject } from '../types/steriolith';
import { SteriolithBrandMark } from './SteriolithIcons';

interface ScanGalleryScreenProps {
  scans: ScanProject[];
  onOpenScan: (scan: ScanProject) => void;
  onDeleteScan: (id: string) => void;
  onNewScan: () => void;
  onOpenCalibration: () => void;
}

function formatScanDate(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ScanGalleryScreen: React.FC<ScanGalleryScreenProps> = ({
  scans,
  onOpenScan,
  onDeleteScan,
  onNewScan,
  onOpenCalibration,
}) => {
  return (
    <div className="min-h-screen w-full bg-[#0B0D10] text-[#F8FAFC] flex flex-col pb-24">
      {/* Top Bar */}
      <header className="w-full border-b border-[#262C38] bg-[#151921] px-4 md:px-6 py-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onNewScan}
            aria-label="Back to Capture Studio"
            className="p-2 rounded-[6px] border border-[#262C38] bg-[#0B0D10] text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#00D2FF]/50 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <SteriolithBrandMark size={26} />
          <h1 className="font-display text-lg font-semibold text-[#F8FAFC] whitespace-nowrap">
            Scan Archive
          </h1>
        </div>

        <button
          type="button"
          onClick={onOpenCalibration}
          className="flex items-center gap-2 px-3.5 py-2 rounded-[6px] border border-[#262C38] bg-[#0B0D10] text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#00D2FF]/50 transition-colors whitespace-nowrap cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Calibration Gate</span>
        </button>
      </header>

      {/* 2-Column Lazy Grid (16px spacing per Steriolith Design System) */}
      <main className="flex-1 w-full max-w-[1040px] mx-auto px-4 md:px-6 py-6">
        <div className="flex items-baseline justify-between mb-5">
          <p className="text-sm text-[#94A3B8]">
            Local metric scans stored with 16-bit depth maps for non-destructive re-meshing.
          </p>
          <span className="font-telemetry text-xs text-[#94A3B8] whitespace-nowrap">
            {scans.length} {scans.length === 1 ? 'scan' : 'scans'}
          </span>
        </div>

        {scans.length === 0 ? (
          <div className="rounded-[6px] border border-[#262C38] bg-[#151921] p-12 text-center">
            <Box className="w-8 h-8 text-[#94A3B8] mx-auto mb-3" />
            <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
              No metric scans captured yet
            </h2>
            <p className="text-xs text-[#94A3B8] mt-1 max-w-sm mx-auto">
              Open the Capture Studio to record a dual-sensor stereo pair and reconstruct a metric 3D mesh.
            </p>
            <button
              type="button"
              onClick={onNewScan}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-[6px] bg-[#00D2FF] text-[#0B0D10] text-sm font-semibold hover:bg-[#33DBFF] transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Start New Scan</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {scans.map((scan) => {
              const baselineMm = (scan.calibration.baselineM * 1000).toFixed(1);
              return (
                <article
                  key={scan.id}
                  className="group rounded-[6px] bg-[#151921] border border-[#262C38] hover:border-[#00D2FF]/60 overflow-hidden transition-colors flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => onOpenScan(scan)}
                    className="w-full text-left cursor-pointer"
                  >
                    <div className="relative w-full aspect-[4/3] bg-[#0B0D10] overflow-hidden border-b border-[#262C38]">
                      <img
                        src={scan.previewThumbDataUrl}
                        alt={scan.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                      />
                    </div>
                  </button>

                  <div className="p-4 flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenScan(scan)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <h2 className="font-display text-base font-semibold text-[#F8FAFC] truncate group-hover:text-[#00D2FF] transition-colors">
                        {scan.title}
                      </h2>
                      <div className="font-telemetry text-xs text-[#94A3B8] mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>{scan.triangleCount.toLocaleString()} tris</span>
                        <span aria-hidden="true">·</span>
                        <span>B: {baselineMm}mm</span>
                        <span aria-hidden="true">·</span>
                        <span>{scan.centerDistanceM.toFixed(2)}m</span>
                      </div>
                      <div className="font-telemetry text-[11px] text-[#94A3B8]/80 mt-1">
                        {formatScanDate(scan.timestamp)}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteScan(scan.id)}
                      aria-label={`Delete ${scan.title}`}
                      className="p-2 rounded-[4px] border border-[#262C38] text-[#94A3B8] hover:text-[#FF4D4D] hover:border-[#FF4D4D]/50 transition-colors shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* + New Scan FAB anchored 16px from bottom-right edges */}
      <button
        type="button"
        onClick={onNewScan}
        className="fixed bottom-4 right-4 z-30 flex items-center gap-2 px-5 py-3 rounded-[6px] bg-[#00D2FF] text-[#0B0D10] text-sm font-semibold shadow-[0_8px_32px_rgba(0,0,0,0.6)] hover:bg-[#33DBFF] transition-colors cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        <span>New Scan</span>
      </button>
    </div>
  );
};
