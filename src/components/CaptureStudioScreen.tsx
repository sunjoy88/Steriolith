import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  SlidersHorizontal,
  Flashlight,
  RotateCcw,
  Lock,
  Unlock,
  Upload,
  Video,
  AlertTriangle,
  Images,
} from 'lucide-react';
import type {
  CameraCalibration,
  CaptureInputSource,
  ScanProject,
  ViewfinderShaderMode,
} from '../types/steriolith';
import {
  DualSensorOpticalBench,
  OPTICAL_SPECIMENS,
  rgbaToDataUrl,
  type DualStereoFrameResult,
} from '../engine/opticalBench';
import { TURBO_LUT_U8, depthMetersToTurboIndex } from '../engine/turboColormap';
import { buildMetricMesh } from '../engine/meshBuilder';
import { computeStereoDisparityFromPair } from '../engine/stereoMath';
import { DualLensIcon, StereoChannelIcon } from './SteriolithIcons';

interface CaptureStudioScreenProps {
  calibration: CameraCalibration;
  latestScan: ScanProject | null;
  scanCount: number;
  onCaptureComplete: (scan: ScanProject) => void;
  onOpenCalibration: () => void;
  onOpenGallery: () => void;
}

const PREVIEW_W = 360;
const PREVIEW_H = 270;

export const CaptureStudioScreen: React.FC<CaptureStudioScreenProps> = ({
  calibration,
  latestScan,
  scanCount,
  onCaptureComplete,
  onOpenCalibration,
  onOpenGallery,
}) => {
  const [shaderMode, setShaderMode] = useState<ViewfinderShaderMode>('depth');
  const [inputSource, setInputSource] = useState<CaptureInputSource>('specimen_bust');
  const [convergencePx, setConvergencePx] = useState<number>(0);
  const [afAeLocked, setAfAeLocked] = useState<boolean>(false);
  const [torchOn, setTorchOn] = useState<boolean>(false);
  const [distanceM, setDistanceM] = useState<number>(0.68);
  const [yawRad, setYawRad] = useState<number>(0.24);
  const [pitchRad, setPitchRad] = useState<number>(0.14);
  const [centerDistanceM, setCenterDistanceM] = useState<number>(0.68);
  const [focusReticlePos, setFocusReticlePos] = useState<{ x: number; y: number } | null>(null);
  const [flashActive, setFlashActive] = useState<boolean>(false);
  const [isReconstructing, setIsReconstructing] = useState<boolean>(false);
  const [webcamError, setWebcamError] = useState<string | null>(null);

  // Uploaded stereo pair images (when inputSource === 'custom_stereo_pair')
  const [customLeftFile, setCustomLeftFile] = useState<string | null>(null);
  const [customRightFile, setCustomRightFile] = useState<string | null>(null);
  const [customStereoFrame, setCustomStereoFrame] = useState<DualStereoFrameResult | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const benchRef = useRef<DualSensorOpticalBench | null>(null);
  const lastFrameRef = useRef<DualStereoFrameResult | null>(null);
  const dragStateRef = useRef<{ active: boolean; moved: boolean; startX: number; startY: number }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
  });

  // Webcam video element ref
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const webcamCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Initialize calibrated offscreen dual-sensor optical bench once
  useEffect(() => {
    const bench = new DualSensorOpticalBench(PREVIEW_W, PREVIEW_H);
    benchRef.current = bench;
    return () => {
      bench.dispose();
      benchRef.current = null;
    };
  }, []);

  // Manage live webcam stream if selected
  useEffect(() => {
    let cancelled = false;
    if (inputSource !== 'live_webcam') {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      setWebcamError(null);
      return;
    }

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Camera API is unavailable in this browser environment.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setWebcamError(null);
      } catch (err) {
        if (!cancelled) {
          setWebcamError(
            err instanceof Error
              ? err.message
              : 'Camera permission denied. Use a calibrated specimen or upload a stereo pair.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [inputSource]);

  // Process custom uploaded Left/Right stereo pair when both files are loaded
  useEffect(() => {
    if (!customLeftFile || !customRightFile) return;
    let active = true;

    const loadImg = (url: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
      });

    (async () => {
      try {
        const [imgL, imgR] = await Promise.all([loadImg(customLeftFile), loadImg(customRightFile)]);
        if (!active) return;
        const w = 240;
        const h = 180;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(imgL, 0, 0, w, h);
        const leftRgba = new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data);
        ctx.drawImage(imgR, 0, 0, w, h);
        const rightRgba = new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data);

        const stereoResult = computeStereoDisparityFromPair(
          leftRgba,
          rightRgba,
          w,
          h,
          calibration,
          44
        );

        if (!active) return;
        setCustomStereoFrame({
          width: w,
          height: h,
          leftRgba,
          rightRgba,
          depthMm: stereoResult.depthMm,
          confidence: stereoResult.confidence,
          centerDistanceM: stereoResult.centerDistanceM,
        });
      } catch {
        // Ignore invalid images
      }
    })();

    return () => {
      active = false;
    };
  }, [customLeftFile, customRightFile, calibration]);

  // Composite viewfinder shader (RGB | Depth + Turbo + #FF4D4D Hatch | Anaglyph | SBS)
  const compositeViewfinderFrame = useCallback(
    (frame: DualStereoFrameResult) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = frame.width;
      const h = frame.height;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const outImg = ctx.createImageData(w, h);
      const out = outImg.data;
      const L = frame.leftRgba;
      const R = frame.rightRgba;
      const depthMm = frame.depthMm;
      const conf = frame.confidence;

      if (shaderMode === 'rgb') {
        out.set(R);
      } else if (shaderMode === 'depth') {
        // Live RGB + 35% opacity Turbo depth heatmap (0.3m - 2.0m) + 25% #FF4D4D diagonal low-confidence hatch
        for (let y = 0; y < h; y++) {
          const rowOff = y * w;
          for (let x = 0; x < w; x++) {
            const idx = rowOff + x;
            const o = idx * 4;
            let r = R[o];
            let g = R[o + 1];
            let b = R[o + 2];

            const mm = depthMm[idx];
            if (mm >= 250 && mm <= 2200) {
              const lutIdx = depthMetersToTurboIndex(mm * 0.001, 0.3, 2.0) * 3;
              r = Math.round(r * 0.65 + TURBO_LUT_U8[lutIdx] * 0.35);
              g = Math.round(g * 0.65 + TURBO_LUT_U8[lutIdx + 1] * 0.35);
              b = Math.round(b * 0.65 + TURBO_LUT_U8[lutIdx + 2] * 0.35);
            }

            // Low-confidence diagonal hatch in Parallax Coral (#FF4D4D) at 25% opacity
            if (conf[idx] < 88) {
              const stripe = (x + y) % 8;
              if (stripe < 2) {
                r = Math.round(r * 0.75 + 255 * 0.25);
                g = Math.round(g * 0.75 + 77 * 0.25);
                b = Math.round(b * 0.75 + 77 * 0.25);
              }
            }

            out[o] = r;
            out[o + 1] = g;
            out[o + 2] = b;
            out[o + 3] = 255;
          }
        }
      } else if (shaderMode === 'anaglyph') {
        // Real-time Red/Cyan Stereoscopic Anaglyph with horizontal zero-parallax convergence shift
        const shiftL = Math.round(convergencePx * 0.5);
        const shiftR = -Math.round(convergencePx * 0.5);
        for (let y = 0; y < h; y++) {
          const rowOff = y * w;
          for (let x = 0; x < w; x++) {
            const lx = Math.max(0, Math.min(w - 1, x + shiftL));
            const rx = Math.max(0, Math.min(w - 1, x + shiftR));
            const lo = (rowOff + lx) * 4;
            const ro = (rowOff + rx) * 4;
            const o = (rowOff + x) * 4;

            // Left Eye -> Cyan (Green + Blue), Right Eye -> Parallax Coral Red
            out[o] = R[ro];
            out[o + 1] = L[lo + 1];
            out[o + 2] = L[lo + 2];
            out[o + 3] = 255;
          }
        }
      } else if (shaderMode === 'sbs') {
        // True Rectified Side-by-Side Stereo Split with live horizontal convergence adjustment
        const halfW = Math.floor(w / 2);
        const shift = Math.round(convergencePx * 0.35);
        for (let y = 0; y < h; y++) {
          const rowOff = y * w;
          for (let x = 0; x < halfW; x++) {
            const srcXLeft = Math.max(0, Math.min(w - 1, x * 2 + shift));
            const srcXRight = Math.max(0, Math.min(w - 1, x * 2 - shift));
            const lo = (rowOff + srcXLeft) * 4;
            const ro = (rowOff + srcXRight) * 4;

            const dstL = (rowOff + x) * 4;
            const dstR = (rowOff + halfW + x) * 4;

            out[dstL] = L[lo];
            out[dstL + 1] = L[lo + 1];
            out[dstL + 2] = L[lo + 2];
            out[dstL + 3] = 255;

            out[dstR] = R[ro];
            out[dstR + 1] = R[ro + 1];
            out[dstR + 2] = R[ro + 2];
            out[dstR + 3] = 255;
          }
        }
      }

      ctx.putImageData(outImg, 0, 0);

      // Draw crisp center divider in SBS mode
      if (shaderMode === 'sbs') {
        ctx.strokeStyle = '#262C38';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(w / 2, 0);
        ctx.lineTo(w / 2, h);
        ctx.stroke();
      }
    },
    [shaderMode, convergencePx]
  );

  // Render updated optical bench frame whenever specimen, pose, calibration, torch, or shader changes
  useEffect(() => {
    if (
      inputSource === 'specimen_bust' ||
      inputSource === 'specimen_impeller' ||
      inputSource === 'specimen_amphora' ||
      inputSource === 'specimen_maquette'
    ) {
      const bench = benchRef.current;
      if (!bench) return;
      bench.setSpecimen(inputSource);
      const frame = bench.captureDualStereoPair({
        calibration,
        distanceM,
        yawRad,
        pitchRad,
        torchOn,
      });
      lastFrameRef.current = frame;
      setCenterDistanceM(frame.centerDistanceM);
      compositeViewfinderFrame(frame);
    } else if (inputSource === 'custom_stereo_pair' && customStereoFrame) {
      lastFrameRef.current = customStereoFrame;
      setCenterDistanceM(customStereoFrame.centerDistanceM);
      compositeViewfinderFrame(customStereoFrame);
    }
  }, [
    inputSource,
    calibration,
    distanceM,
    yawRad,
    pitchRad,
    torchOn,
    customStereoFrame,
    compositeViewfinderFrame,
  ]);

  // Live webcam frame sampling loop (generates synthetic stereo shift preview from live camera feed)
  useEffect(() => {
    if (inputSource !== 'live_webcam') return;
    let rafId = 0;
    let lastTick = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastTick < 110) return;
      lastTick = now;
      const vid = videoRef.current;
      if (!vid || vid.readyState < 2) return;

      if (!webcamCanvasRef.current) {
        webcamCanvasRef.current = document.createElement('canvas');
        webcamCanvasRef.current.width = 240;
        webcamCanvasRef.current.height = 180;
      }
      const wc = webcamCanvasRef.current;
      const wctx = wc.getContext('2d')!;
      wctx.drawImage(vid, 0, 0, wc.width, wc.height);
      const rightRgba = new Uint8ClampedArray(wctx.getImageData(0, 0, wc.width, wc.height).data);

      // Compute luminance-guided relative depth & stereo left view for live single-lens preview
      const w = wc.width;
      const h = wc.height;
      const total = w * h;
      const leftRgba = new Uint8ClampedArray(total * 4);
      const depthMm = new Uint16Array(total);
      const confidence = new Uint8Array(total);

      for (let y = 0; y < h; y++) {
        const ny = (y / h - 0.5) * 2;
        for (let x = 0; x < w; x++) {
          const nx = (x / w - 0.5) * 2;
          const idx = y * w + x;
          const o = idx * 4;
          const luma = (0.299 * rightRgba[o] + 0.587 * rightRgba[o + 1] + 0.114 * rightRgba[o + 2]) / 255;
          const radial = Math.min(1, Math.hypot(nx, ny));
          const estZ = Math.max(0.35, Math.min(1.9, distanceM + radial * 0.35 - luma * 0.22));
          depthMm[idx] = Math.round(estZ * 1000);
          const dispPx = Math.max(1, Math.min(14, Math.round((0.0184 * 220) / estZ)));
          const sx = Math.min(w - 1, x + dispPx);
          const so = (y * w + sx) * 4;
          leftRgba[o] = rightRgba[so];
          leftRgba[o + 1] = rightRgba[so + 1];
          leftRgba[o + 2] = rightRgba[so + 2];
          leftRgba[o + 3] = 255;

          const oNext = Math.min(total - 1, idx + 1) * 4;
          const grad = Math.abs(rightRgba[oNext] - rightRgba[o]) * 5;
          confidence[idx] = Math.min(255, 65 + grad);
        }
      }

      const frame: DualStereoFrameResult = {
        width: w,
        height: h,
        leftRgba,
        rightRgba,
        depthMm,
        confidence,
        centerDistanceM: depthMm[Math.floor(h / 2) * w + Math.floor(w / 2)] * 0.001,
      };
      lastFrameRef.current = frame;
      setCenterDistanceM(frame.centerDistanceM);
      compositeViewfinderFrame(frame);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [inputSource, distanceM, compositeViewfinderFrame]);

  const handleSelectSpecimen = (
    id: Extract<
      CaptureInputSource,
      'specimen_bust' | 'specimen_impeller' | 'specimen_amphora' | 'specimen_maquette'
    >
  ) => {
    setInputSource(id);
    const spec = OPTICAL_SPECIMENS.find((s) => s.id === id);
    if (spec) {
      setDistanceM(spec.defaultDistanceM);
      setYawRad(0.24);
      setPitchRad(0.14);
    }
  };

  // Pointer drag to aim dual-sensor rig; simple click locks AF/AE at tapped point
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStateRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    const dx = e.clientX - dragStateRef.current.startX;
    const dy = e.clientY - dragStateRef.current.startY;
    if (Math.hypot(dx, dy) > 4) {
      dragStateRef.current.moved = true;
    }
    if (dragStateRef.current.moved && inputSource.startsWith('specimen_')) {
      dragStateRef.current.startX = e.clientX;
      dragStateRef.current.startY = e.clientY;
      setYawRad((y) => y - dx * 0.008);
      setPitchRad((p) => Math.max(-0.35, Math.min(0.55, p + dy * 0.006)));
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasMoved = dragStateRef.current.moved;
    dragStateRef.current.active = false;
    if (!wasMoved) {
      // Tap viewfinder -> Lock AF/AE at tap coordinate (Stage 1 of Dual-Stage Capture)
      const rect = e.currentTarget.getBoundingClientRect();
      setFocusReticlePos({
        x: ((e.clientX - rect.left) / rect.width) * 100,
        y: ((e.clientY - rect.top) / rect.height) * 100,
      });
      setAfAeLocked(true);
    }
  };

  const handleViewportWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!inputSource.startsWith('specimen_')) return;
    setDistanceM((d) => Math.max(0.24, Math.min(2.3, Number((d + e.deltaY * 0.0005).toFixed(2)))));
  };

  const handleResetView = () => {
    setAfAeLocked(false);
    setFocusReticlePos(null);
    setConvergencePx(0);
    const spec = OPTICAL_SPECIMENS.find((s) => s.id === inputSource);
    setDistanceM(spec ? spec.defaultDistanceM : 0.68);
    setYawRad(0.24);
    setPitchRad(0.14);
  };

  const handleUploadFile = (side: 'left' | 'right', file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      if (side === 'left') setCustomLeftFile(url);
      else setCustomRightFile(url);
    };
    reader.readAsDataURL(file);
  };

  // Shutter Acquisition: 150ms Split Chromatic Flash + Metric Reconstruction + Persist Scan
  const handleShutterCapture = () => {
    const frame = lastFrameRef.current;
    if (!frame || isReconstructing) return;

    setAfAeLocked(true);
    setFlashActive(true);
    setIsReconstructing(true);

    // 150ms split chromatic screen-blend flash confirming physical dual-sensor lock
    window.setTimeout(() => {
      setFlashActive(false);

      const defaultTuning = {
        farClipM: Math.min(2.2, Math.max(1.25, frame.centerDistanceM + 0.55)),
        edgeCutM: 0.04,
        wlsSmoothing: 0.45,
        watertightCap: false,
      };

      const mesh = buildMetricMesh(
        frame.depthMm,
        frame.rightRgba,
        frame.width,
        frame.height,
        calibration,
        defaultTuning
      );

      const albedoDataUrl = rgbaToDataUrl(frame.rightRgba, frame.width, frame.height, 'image/jpeg', 0.92);
      const leftRectDataUrl = rgbaToDataUrl(frame.leftRgba, frame.width, frame.height, 'image/jpeg', 0.88);
      const previewThumbDataUrl = rgbaToDataUrl(frame.rightRgba, frame.width, frame.height, 'image/jpeg', 0.82);

      const specMatch = OPTICAL_SPECIMENS.find((s) => s.id === inputSource);
      const baseTitle = specMatch
        ? specMatch.name
        : inputSource === 'live_webcam'
        ? 'Live Camera Scan'
        : 'Stereo Pair Scan';

      const now = new Date();
      const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

      const scan: ScanProject = {
        id: `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title: `${baseTitle} · ${stamp}`,
        timestamp: Date.now(),
        source: inputSource,
        calibration: { ...calibration },
        tuning: defaultTuning,
        depthWidth: frame.width,
        depthHeight: frame.height,
        depthMm: new Uint16Array(frame.depthMm),
        confidence: new Uint8Array(frame.confidence),
        albedoDataUrl,
        leftRectDataUrl,
        rightRectDataUrl: albedoDataUrl,
        previewThumbDataUrl,
        vertexCount: mesh.vertexCount,
        triangleCount: mesh.triangleCount,
        centerDistanceM: frame.centerDistanceM,
      };

      setIsReconstructing(false);
      onCaptureComplete(scan);
    }, 170);
  };

  const inOptimalRange = centerDistanceM >= 0.3 && centerDistanceM <= 2.0;
  const baselineMm = (calibration.baselineM * 1000).toFixed(1);

  return (
    <div className="min-h-screen w-full bg-[#0B0D10] text-[#F8FAFC] flex flex-col">
      {/* Top Telemetry Strip */}
      <header className="w-full border-b border-[#262C38] bg-[#151921] px-4 md:px-6 py-2.5 flex items-center justify-between gap-4">
        {/* Left: Baseline & Sensor Sync Readout */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-[4px] bg-[#0B0D10] border border-[#262C38] font-telemetry text-xs whitespace-nowrap">
            <DualLensIcon size={16} />
            <span className="text-[#F8FAFC] font-medium">B: {baselineMm}mm</span>
            <span className="text-[#262C38]">|</span>
            <span
              className={
                calibration.sensorSyncType === 'CALIBRATED'
                  ? 'text-[#10B981] font-semibold'
                  : 'text-[#FF4D4D] font-semibold flex items-center gap-1'
              }
            >
              {calibration.sensorSyncType === 'APPROXIMATE' && (
                <AlertTriangle className="w-3 h-3 inline" />
              )}
              {calibration.sensorSyncType}
            </span>
          </div>
        </div>

        {/* Center: Live Working Distance Readout (0.3m - 2.0m optimal window) */}
        <div className="flex items-center gap-2.5 px-3.5 py-1 rounded-[4px] bg-[#0B0D10] border border-[#262C38] whitespace-nowrap">
          <span
            className={`font-telemetry text-base md:text-lg font-semibold ${
              inOptimalRange ? 'text-[#10B981]' : 'text-[#FF4D4D]'
            }`}
          >
            {centerDistanceM.toFixed(2)} m
          </span>
          <span className="text-[11px] font-medium text-[#94A3B8] hidden sm:inline">
            {inOptimalRange ? 'In Range' : 'Out of Range'}
          </span>
        </div>

        {/* Right: AF/AE Lock Indicator (4px #00D2FF leading bar when active) + Calibration */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setAfAeLocked((v) => !v)}
            className={`relative overflow-hidden flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border text-xs font-telemetry font-medium transition-colors cursor-pointer whitespace-nowrap ${
              afAeLocked
                ? 'bg-[#0B0D10] border-[#00D2FF]/50 text-[#F8FAFC] pl-3.5'
                : 'bg-[#0B0D10] border-[#262C38] text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            {afAeLocked && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 bottom-0 w-[4px] bg-[#00D2FF]"
              />
            )}
            {afAeLocked ? (
              <Lock className="w-3.5 h-3.5 text-[#00D2FF]" />
            ) : (
              <Unlock className="w-3.5 h-3.5 text-[#94A3B8]" />
            )}
            <span>{afAeLocked ? 'AF/AE LOCKED' : 'AF/AE AUTO'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenCalibration}
            aria-label="Open Calibration Gate"
            className="p-2 rounded-[6px] border border-[#262C38] bg-[#0B0D10] text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#00D2FF]/50 transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Studio Stage */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 md:px-6 py-4 flex flex-col lg:flex-row gap-6 items-center lg:items-stretch justify-center">
        {/* Center 4:3 Calibrated Optical Viewfinder */}
        <section className="flex-1 w-full max-w-[820px] flex flex-col justify-center">
          <div
            onPointerDown={handleViewportPointerDown}
            onPointerMove={handleViewportPointerMove}
            onPointerUp={handleViewportPointerUp}
            onWheel={handleViewportWheel}
            className="relative w-full aspect-[4/3] rounded-[6px] overflow-hidden border border-[#262C38] bg-[#0B0D10] select-none cursor-crosshair shadow-[0_8px_32px_rgba(0,0,0,0.6)]"
          >
            {/* Hidden video element for webcam mode */}
            <video ref={videoRef} playsInline muted className="hidden" />

            {/* Live Rectified Stereo / Shader Canvas */}
            <canvas
              ref={canvasRef}
              width={PREVIEW_W}
              height={PREVIEW_H}
              className="w-full h-full object-cover block"
            />

            {/* Custom Upload Prompt Overlay if Custom Stereo Pair has no files yet */}
            {inputSource === 'custom_stereo_pair' && !customStereoFrame && (
              <div className="absolute inset-0 bg-[#0B0D10]/90 flex flex-col items-center justify-center p-6 text-center">
                <StereoChannelIcon size={32} className="mb-3" />
                <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
                  Load Rectified Stereo Pair
                </h2>
                <p className="text-xs text-[#94A3B8] max-w-sm mt-1">
                  Upload a Left and Right image pair to run real block-matching stereo disparity and 3D mesh reconstruction.
                </p>
                <div className="flex flex-wrap justify-center gap-3 mt-5">
                  <label className="px-4 py-2 rounded-[6px] border border-[#00D2FF]/60 bg-[#151921] text-xs font-medium text-[#00D2FF] cursor-pointer hover:bg-[#00D2FF]/10 transition-colors">
                    <span>{customLeftFile ? 'Left Image Loaded ✓' : 'Select Left Image'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleUploadFile('left', e.target.files?.[0] ?? null)}
                    />
                  </label>
                  <label className="px-4 py-2 rounded-[6px] border border-[#FF4D4D]/60 bg-[#151921] text-xs font-medium text-[#FF4D4D] cursor-pointer hover:bg-[#FF4D4D]/10 transition-colors">
                    <span>{customRightFile ? 'Right Image Loaded ✓' : 'Select Right Image'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleUploadFile('right', e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Webcam Permission Error Banner */}
            {inputSource === 'live_webcam' && webcamError && (
              <div className="absolute inset-0 bg-[#0B0D10]/92 flex flex-col items-center justify-center p-6 text-center">
                <AlertTriangle className="w-7 h-7 text-[#FF4D4D] mb-2" />
                <p className="text-sm font-medium text-[#F8FAFC]">{webcamError}</p>
                <button
                  type="button"
                  onClick={() => handleSelectSpecimen('specimen_bust')}
                  className="mt-4 px-4 py-2 rounded-[6px] bg-[#00D2FF] text-[#0B0D10] text-xs font-semibold cursor-pointer"
                >
                  Return to Calibrated Optical Bench
                </button>
              </div>
            )}

            {/* Center Metric Crosshair Reticle */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <div className="relative w-10 h-10">
                <span className="absolute left-1/2 top-0 -translate-x-1/2 w-[1.5px] h-2.5 bg-[#F8FAFC]/80" />
                <span className="absolute left-1/2 bottom-0 -translate-x-1/2 w-[1.5px] h-2.5 bg-[#F8FAFC]/80" />
                <span className="absolute top-1/2 left-0 -translate-y-1/2 h-[1.5px] w-2.5 bg-[#F8FAFC]/80" />
                <span className="absolute top-1/2 right-0 -translate-y-1/2 h-[1.5px] w-2.5 bg-[#F8FAFC]/80" />
                <span
                  className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full ${
                    inOptimalRange ? 'bg-[#10B981]' : 'bg-[#FF4D4D]'
                  }`}
                />
              </div>
            </div>

            {/* AF/AE Tap-to-Lock Reticle */}
            {focusReticlePos && afAeLocked && (
              <div
                aria-hidden="true"
                style={{ left: `${focusReticlePos.x}%`, top: `${focusReticlePos.y}%` }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-12 h-12 border border-[#00D2FF] rounded-[4px]"
              >
                <span className="absolute -top-5 left-0 font-telemetry text-[10px] text-[#00D2FF] bg-[#0B0D10]/85 px-1 rounded-[2px] whitespace-nowrap">
                  AF/AE LOCK
                </span>
              </div>
            )}

            {/* Depth Legend Overlay when Depth Heatmap Mode is Active */}
            {shaderMode === 'depth' && (
              <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-3 px-2.5 py-1.5 rounded-[4px] bg-[#151921]/92 border border-[#262C38]">
                <div className="flex items-center gap-1.5 font-telemetry text-[10px] text-[#F8FAFC]">
                  <span>0.3m</span>
                  <div
                    className="w-20 h-2 rounded-[2px]"
                    style={{
                      background:
                        'linear-gradient(90deg, #7A0403 0%, #FB7E21 25%, #A4FC3C 50%, #28BCEB 75%, #30123B 100%)',
                    }}
                  />
                  <span>2.0m</span>
                </div>
                <span className="text-[#262C38]">|</span>
                <div className="flex items-center gap-1.5 text-[10px] text-[#94A3B8]">
                  <span
                    className="w-3 h-3 rounded-[2px] border border-[#FF4D4D]/70 inline-block"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(135deg, rgba(255,77,77,0.45) 0 2px, transparent 2px 5px)',
                    }}
                  />
                  <span>Low Conf</span>
                </div>
              </div>
            )}

            {/* SBS Eye Channel Labels */}
            {shaderMode === 'sbs' && (
              <div className="pointer-events-none absolute top-3 left-3 right-3 flex justify-between font-telemetry text-[11px]">
                <span className="px-2 py-0.5 rounded-[4px] bg-[#151921]/92 border border-[#00D2FF]/50 text-[#00D2FF]">
                  L · Ultra 12mm-&gt;24mm FOV
                </span>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#151921]/92 border border-[#FF4D4D]/50 text-[#FF4D4D]">
                  R · Main 24mm Ref
                </span>
              </div>
            )}

            {/* Contextual Zero-Parallax Convergence Slider (Anaglyph & SBS modes) */}
            {(shaderMode === 'anaglyph' || shaderMode === 'sbs') && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute bottom-14 left-1/2 -translate-x-1/2 w-[min(360px,88%)] px-3.5 py-2 rounded-[6px] bg-[#151921]/95 border border-[#262C38] flex items-center gap-3"
              >
                <span className="text-[11px] font-medium text-[#94A3B8] whitespace-nowrap">
                  Zero-Parallax cx
                </span>
                <input
                  type="range"
                  min={-24}
                  max={24}
                  step={1}
                  value={convergencePx}
                  onChange={(e) => setConvergencePx(Number(e.target.value))}
                  aria-label="Zero-Parallax Convergence Shift"
                  className="steriolith-slider flex-1"
                />
                <span className="font-telemetry text-xs text-[#00D2FF] w-12 text-right">
                  {convergencePx >= 0 ? `+${convergencePx}` : convergencePx}px
                </span>
              </div>
            )}

            {/* Floating Bottom Shader Mode Selector Bar */}
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1 p-1 rounded-[6px] bg-[#151921]/95 border border-[#262C38]"
            >
              {(
                [
                  { id: 'rgb', label: 'RGB' },
                  { id: 'depth', label: 'Depth' },
                  { id: 'anaglyph', label: 'Anaglyph' },
                  { id: 'sbs', label: 'SBS' },
                ] as const
              ).map((mode) => {
                const active = shaderMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setShaderMode(mode.id)}
                    className={`px-3 py-1 rounded-[4px] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#0B0D10] text-[#F8FAFC] border border-[#00D2FF]'
                        : 'text-[#94A3B8] border border-transparent hover:text-[#F8FAFC]'
                    }`}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>

            {/* 150ms Split Chromatic Acquisition Flash Overlay */}
            {flashActive && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(90deg, rgba(0,210,255,0.62) 0%, rgba(248,250,252,0.45) 50%, rgba(255,77,77,0.62) 100%)',
                  mixBlendMode: 'screen',
                }}
              />
            )}
          </div>

          {/* Bottom Control Deck */}
          <div className="mt-4 flex items-center justify-between gap-4 px-2">
            {/* Left: Circular Latest Scan Thumbnail -> Scan Gallery */}
            <button
              type="button"
              onClick={onOpenGallery}
              className="group flex items-center gap-3 cursor-pointer"
              aria-label="Open Scan Gallery"
            >
              <div className="w-12 h-12 rounded-full overflow-hidden border border-[#262C38] group-hover:border-[#00D2FF] bg-[#151921] flex items-center justify-center transition-colors shrink-0">
                {latestScan ? (
                  <img
                    src={latestScan.previewThumbDataUrl}
                    alt={latestScan.title}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Images className="w-5 h-5 text-[#94A3B8]" />
                )}
              </div>
              <div className="text-left hidden sm:block">
                <div className="text-xs font-medium text-[#F8FAFC] group-hover:text-[#00D2FF] transition-colors">
                  Scan Gallery
                </div>
                <div className="font-telemetry text-[11px] text-[#94A3B8]">
                  {scanCount} saved
                </div>
              </div>
            </button>

            {/* Center: Dual-Stage Haptic Shutter Actuator */}
            <div className="flex flex-col items-center">
              <button
                type="button"
                onClick={handleShutterCapture}
                disabled={isReconstructing || (inputSource === 'custom_stereo_pair' && !customStereoFrame)}
                aria-label="Capture Stereo 3D Scan"
                className="relative w-16 h-16 rounded-full flex items-center justify-center transition-transform active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {/* Dual-channel stereo outer ring */}
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full border-2 border-[#00D2FF]"
                  style={{ clipPath: 'inset(0 50% 0 0)' }}
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full border-2 border-[#FF4D4D]"
                  style={{ clipPath: 'inset(0 0 0 50%)' }}
                />
                <span className="w-12 h-12 rounded-full bg-[#F8FAFC] hover:bg-[#00D2FF] transition-colors flex items-center justify-center shadow-md">
                  <span className="w-3 h-3 rounded-[2px] bg-[#0B0D10]" />
                </span>
              </button>
              <span className="text-[11px] text-[#94A3B8] mt-1.5">
                {isReconstructing ? 'Reconstructing...' : 'Tap Viewport Lock · Press Capture'}
              </span>
            </div>

            {/* Right: Reset Lock & Torch Illumination Controls */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetView}
                title="Reset AF/AE lock and rig aim"
                className="p-2.5 rounded-[6px] border border-[#262C38] bg-[#151921] text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#00D2FF]/50 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setTorchOn((t) => !t)}
                title="Toggle Optical Studio Torch"
                className={`p-2.5 rounded-[6px] border transition-colors cursor-pointer ${
                  torchOn
                    ? 'border-[#00D2FF] bg-[#00D2FF]/15 text-[#00D2FF]'
                    : 'border-[#262C38] bg-[#151921] text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <Flashlight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        {/* Right Optical Rig & Input Source Column */}
        <aside className="w-full lg:w-[320px] bg-[#151921] border border-[#262C38] rounded-[6px] p-5 flex flex-col justify-between gap-5">
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
                Optical Bench Target
              </h2>
              <p className="text-xs text-[#94A3B8] mt-1">
                Drag viewfinder to aim the dual-sensor rig or adjust working distance.
              </p>

              <div className="mt-3 space-y-1.5">
                {OPTICAL_SPECIMENS.map((spec) => {
                  const active = inputSource === spec.id;
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => handleSelectSpecimen(spec.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-[4px] border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0B0D10] border-[#00D2FF] text-[#F8FAFC]'
                          : 'bg-transparent border-[#262C38] text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-[#0B0D10]/50'
                      }`}
                    >
                      <div className="text-xs font-medium text-[#F8FAFC]">{spec.name}</div>
                      <div className="font-telemetry text-[11px] text-[#94A3B8] mt-0.5">
                        {spec.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Working Distance Scrubber */}
            {inputSource.startsWith('specimen_') && (
              <div className="pt-4 border-t border-[#262C38]">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="text-[#94A3B8]">Working Distance</span>
                  <span
                    className={`font-telemetry font-semibold ${
                      inOptimalRange ? 'text-[#10B981]' : 'text-[#FF4D4D]'
                    }`}
                  >
                    {distanceM.toFixed(2)} m
                  </span>
                </div>
                <input
                  type="range"
                  min={0.24}
                  max={2.25}
                  step={0.02}
                  value={distanceM}
                  onChange={(e) => setDistanceM(Number(e.target.value))}
                  aria-label="Working Distance in Meters"
                  className="steriolith-slider w-full"
                />
                <div className="flex justify-between font-telemetry text-[10px] text-[#94A3B8] mt-1">
                  <span>0.24m</span>
                  <span className="text-[#10B981]">0.30–2.00m Optimal</span>
                  <span>2.25m</span>
                </div>
              </div>
            )}

            {/* External Camera & Stereo Pair Inputs */}
            <div className="pt-4 border-t border-[#262C38] space-y-2">
              <div className="text-xs font-medium text-[#94A3B8]">External Inputs</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setInputSource('live_webcam')}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[4px] border text-xs font-medium transition-colors cursor-pointer ${
                    inputSource === 'live_webcam'
                      ? 'bg-[#0B0D10] border-[#00D2FF] text-[#F8FAFC]'
                      : 'border-[#262C38] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Live Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInputSource('custom_stereo_pair')}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[4px] border text-xs font-medium transition-colors cursor-pointer ${
                    inputSource === 'custom_stereo_pair'
                      ? 'bg-[#0B0D10] border-[#00D2FF] text-[#F8FAFC]'
                      : 'border-[#262C38] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Stereo Pair</span>
                </button>
              </div>
            </div>
          </div>

          {/* Exposure & Sync Summary */}
          <div className="pt-4 border-t border-[#262C38] font-telemetry text-[11px] text-[#94A3B8] space-y-1.5">
            <div className="flex justify-between">
              <span>Capture Format</span>
              <span className="text-[#F8FAFC]">
                {calibration.captureWidth}×{calibration.captureHeight} 4:3
              </span>
            </div>
            <div className="flex justify-between">
              <span>Exposure Ceiling</span>
              <span className="text-[#F8FAFC]">1/125s (8.0 ms)</span>
            </div>
            <div className="flex justify-between">
              <span>Sync Window</span>
              <span className="text-[#10B981]">&lt;= 5.0 ms</span>
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
};
