import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ArrowLeft,
  Download,
  Ruler,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Trash2,
  Check,
  Pencil,
} from 'lucide-react';
import type {
  InspectorShadingMode,
  MeshTuningParams,
  ReconstructedMeshData,
  RulerMeasurement,
  ScanProject,
} from '../types/steriolith';
import { buildMetricMesh } from '../engine/meshBuilder';
import { dataUrlToRgba, detectSoftwareWebGL } from '../engine/opticalBench';
import { TURBO_LUT_U8 } from '../engine/turboColormap';

interface ModelInspectorScreenProps {
  scan: ScanProject;
  onBack: () => void;
  onUpdateScan: (updated: ScanProject) => void;
  onOpenExport: (mesh: ReconstructedMeshData) => void;
}

const SHADING_MODES: Array<{ id: InspectorShadingMode; label: string }> = [
  { id: 'textured', label: 'Textured' },
  { id: 'clay', label: 'Clay' },
  { id: 'wireframe', label: 'Wireframe' },
  { id: 'points', label: 'Points' },
  { id: 'depth', label: 'Depth' },
];

export const ModelInspectorScreen: React.FC<ModelInspectorScreenProps> = ({
  scan,
  onBack,
  onUpdateScan,
  onOpenExport,
}) => {
  const [shadingMode, setShadingMode] = useState<InspectorShadingMode>('textured');
  const [tuning, setTuning] = useState<MeshTuningParams>(scan.tuning);
  const [rulerActive, setRulerActive] = useState<boolean>(false);
  const [pendingPointA, setPendingPointA] = useState<[number, number, number] | null>(null);
  const [measurements, setMeasurements] = useState<RulerMeasurement[]>([]);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [editingTitle, setEditingTitle] = useState<boolean>(false);
  const [titleDraft, setTitleDraft] = useState<string>(scan.title);
  const [albedoRgba, setAlbedoRgba] = useState<Uint8ClampedArray | null>(null);
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [projectedLabels, setProjectedLabels] = useState<
    Array<{ id: string; x: number; y: number; mm: number }>
  >([]);

  // Sync local state when switching to a different scan
  useEffect(() => {
    setTuning(scan.tuning);
    setTitleDraft(scan.title);
    setPendingPointA(null);
    setMeasurements([]);
    let active = true;
    dataUrlToRgba(scan.albedoDataUrl, scan.depthWidth, scan.depthHeight)
      .then((rgba) => {
        if (active) setAlbedoRgba(rgba);
      })
      .catch(() => {
        if (active) {
          const fallback = new Uint8ClampedArray(scan.depthWidth * scan.depthHeight * 4);
          fallback.fill(180);
          setAlbedoRgba(fallback);
        }
      });
    return () => {
      active = false;
    };
  }, [scan.id, scan.albedoDataUrl, scan.depthWidth, scan.depthHeight]);

  // Non-destructive real-time mesh rebuild from cached 16-bit depth map (<40ms)
  const meshData: ReconstructedMeshData | null = useMemo(() => {
    if (!albedoRgba) return null;
    return buildMetricMesh(
      scan.depthMm,
      albedoRgba,
      scan.depthWidth,
      scan.depthHeight,
      scan.calibration,
      tuning
    );
  }, [albedoRgba, scan.depthMm, scan.depthWidth, scan.depthHeight, scan.calibration, tuning]);

  // Persist tuning & vertex/triangle counts back to scan entity smoothly
  const latestScanRef = useRef(scan);
  latestScanRef.current = scan;
  useEffect(() => {
    if (!meshData) return;
    const current = latestScanRef.current;
    if (
      current.tuning.farClipM !== tuning.farClipM ||
      current.tuning.edgeCutM !== tuning.edgeCutM ||
      current.tuning.wlsSmoothing !== tuning.wlsSmoothing ||
      current.tuning.watertightCap !== tuning.watertightCap ||
      current.triangleCount !== meshData.triangleCount
    ) {
      onUpdateScan({
        ...current,
        tuning,
        vertexCount: meshData.vertexCount,
        triangleCount: meshData.triangleCount,
      });
    }
  }, [tuning, meshData, onUpdateScan]);

  // --- Three.js Scene Lifecycle (Isolated Ref Mount + Coalesced On-Demand Rendering) ---
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rulerActiveRef = useRef(rulerActive);
  rulerActiveRef.current = rulerActive;
  const pendingPointARef = useRef(pendingPointA);
  pendingPointARef.current = pendingPointA;
  const measurementsRef = useRef(measurements);
  measurementsRef.current = measurements;

  const sceneRefs = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    surfaceMesh: THREE.Mesh;
    wireOverlay: THREE.Mesh;
    pointCloud: THREE.Points;
    rulerGroup: THREE.Group;
    albedoTexture: THREE.Texture | null;
    materials: {
      textured: THREE.MeshStandardMaterial;
      clay: THREE.MeshStandardMaterial;
      wireBase: THREE.MeshStandardMaterial;
      wireLines: THREE.MeshBasicMaterial;
      depth: THREE.MeshBasicMaterial;
      points: THREE.PointsMaterial;
    };
    requestRender: () => void;
    resetCamera: () => void;
  } | null>(null);

  const updateProjectedLabels = useCallback(() => {
    const refs = sceneRefs.current;
    const container = mountRef.current;
    if (!refs || !container) return;
    const rect = container.getBoundingClientRect();
    const list = measurementsRef.current;
    if (list.length === 0) {
      setProjectedLabels([]);
      return;
    }

    const v = new THREE.Vector3();
    const next = list.map((m) => {
      v.set(
        (m.pointA[0] + m.pointB[0]) * 0.5,
        (m.pointA[1] + m.pointB[1]) * 0.5,
        (m.pointA[2] + m.pointB[2]) * 0.5
      );
      v.project(refs.camera);
      return {
        id: m.id,
        x: ((v.x + 1) * 0.5) * rect.width,
        y: ((-v.y + 1) * 0.5) * rect.height,
        mm: m.distanceMeters * 1000,
      };
    });
    setProjectedLabels(next);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 560, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d10);
    scene.fog = new THREE.FogExp2(0x0b0d10, 0.22);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 560),
      0.02,
      20
    );
    camera.position.set(0.24, 0.14, 0.62);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.minDistance = 0.12;
    controls.maxDistance = 3.2;
    controls.target.set(0, 0, 0);

    // 3-point calibrated studio lighting rig
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e222b, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.0);
    keyLight.position.set(1.2, 1.6, 1.4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60c5ff, 1.1);
    rimLight.position.set(-1.3, 0.9, -1.1);
    scene.add(rimLight);

    // Subtle metric scale reference grid beneath the reconstructed mesh (10cm grid divisions)
    const gridHelper = new THREE.GridHelper(1.2, 12, 0x262c38, 0x181d27);
    gridHelper.position.y = -0.24;
    if (Array.isArray(gridHelper.material)) {
      gridHelper.material.forEach((m) => {
        m.polygonOffset = true;
        m.polygonOffsetFactor = 1;
        m.polygonOffsetUnits = 1;
      });
    } else {
      gridHelper.material.polygonOffset = true;
      gridHelper.material.polygonOffsetFactor = 1;
      gridHelper.material.polygonOffsetUnits = 1;
    }
    scene.add(gridHelper);

    // Reconstructed Mesh & Overlay Objects
    const emptyGeo = new THREE.BufferGeometry();
    const materials = {
      textured: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.58,
        metalness: 0.08,
        side: THREE.DoubleSide,
      }),
      clay: new THREE.MeshStandardMaterial({
        color: 0xd5cfc6,
        roughness: 0.72,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
      wireBase: new THREE.MeshStandardMaterial({
        color: 0x12161e,
        roughness: 0.9,
        metalness: 0.05,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      wireLines: new THREE.MeshBasicMaterial({
        color: 0x00d2ff,
        wireframe: true,
        transparent: true,
        opacity: 0.52,
      }),
      depth: new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      }),
      points: new THREE.PointsMaterial({
        size: 0.0048,
        sizeAttenuation: true,
        vertexColors: true,
      }),
    };

    const surfaceMesh = new THREE.Mesh(emptyGeo, materials.textured);
    surfaceMesh.layers.enable(1);
    scene.add(surfaceMesh);

    const wireOverlay = new THREE.Mesh(emptyGeo, materials.wireLines);
    wireOverlay.visible = false;
    scene.add(wireOverlay);

    const pointCloud = new THREE.Points(emptyGeo, materials.points);
    pointCloud.visible = false;
    scene.add(pointCloud);

    const rulerGroup = new THREE.Group();
    scene.add(rulerGroup);

    // Coalesced On-Demand Rendering Loop with Software-WebGL Fence Sync
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        controls.update();
        renderer.render(scene, camera);
        updateProjectedLabels();
        const done = () => {
          if (disposed) return;
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const resetCamera = () => {
      camera.position.set(0.24, 0.14, 0.62);
      controls.target.set(0, 0, 0);
      controls.update();
      requestRender();
    };

    controls.addEventListener('change', requestRender);

    // Double-click / Double-tap viewport reset
    const onDblClick = () => {
      if (!rulerActiveRef.current) resetCamera();
    };
    renderer.domElement.addEventListener('dblclick', onDblClick);

    // Raycast Metric Ruler click handling (distinguishes click from orbit drag)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!rulerActiveRef.current) return;
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(surfaceMesh, false);
      if (hits.length === 0) return;

      const pt = hits[0].point;
      const coord: [number, number, number] = [pt.x, pt.y, pt.z];

      if (!pendingPointARef.current) {
        setPendingPointA(coord);
      } else {
        const a = pendingPointARef.current;
        const dist = Math.hypot(coord[0] - a[0], coord[1] - a[1], coord[2] - a[2]);
        setMeasurements((prev) => [
          ...prev,
          {
            id: `m_${Date.now()}`,
            pointA: a,
            pointB: coord,
            distanceMeters: dist,
          },
        ]);
        setPendingPointA(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth || 800;
      const h = Math.max(1, container.clientHeight || 560);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      requestRender();
    });
    ro.observe(container);

    sceneRefs.current = {
      renderer,
      scene,
      camera,
      controls,
      surfaceMesh,
      wireOverlay,
      pointCloud,
      rulerGroup,
      albedoTexture: null,
      materials,
      requestRender,
      resetCamera,
    };

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      renderer.domElement.removeEventListener('dblclick', onDblClick);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      surfaceMesh.geometry.dispose();
      Object.values(materials).forEach((m) => m.dispose());
      if (sceneRefs.current?.albedoTexture) {
        sceneRefs.current.albedoTexture.dispose();
      }
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRefs.current = null;
    };
  }, [updateProjectedLabels]);

  // Load rectified albedo texture into Three.js material
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.load(scan.albedoDataUrl, (tex) => {
      if (cancelled || !sceneRefs.current) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = refs.renderer.capabilities.getMaxAnisotropy();
      tex.needsUpdate = true;
      if (refs.albedoTexture) refs.albedoTexture.dispose();
      refs.albedoTexture = tex;
      refs.materials.textured.map = tex;
      refs.materials.textured.needsUpdate = true;
      refs.requestRender();
    });
    return () => {
      cancelled = true;
    };
  }, [scan.albedoDataUrl]);

  // Update reconstructed BufferGeometry & shading mode without resetting camera
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !meshData) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));

    // Vertex color attribute switches between RGB albedo (for Points) and Turbo depth (for Depth mode)
    const vertexColors = new Float32Array(meshData.vertexCount * 3);
    if (shadingMode === 'depth') {
      for (let i = 0; i < meshData.vertexCount; i++) {
        const lutIdx = Math.round((1 - meshData.depthNormalized[i]) * 255) * 3;
        vertexColors[i * 3] = TURBO_LUT_U8[lutIdx] / 255;
        vertexColors[i * 3 + 1] = TURBO_LUT_U8[lutIdx + 1] / 255;
        vertexColors[i * 3 + 2] = TURBO_LUT_U8[lutIdx + 2] / 255;
      }
    } else {
      vertexColors.set(meshData.colors);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(vertexColors, 3));
    geo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
    geo.computeBoundingSphere();

    const oldGeo = refs.surfaceMesh.geometry;
    refs.surfaceMesh.geometry = geo;
    refs.wireOverlay.geometry = geo;
    refs.pointCloud.geometry = geo;
    oldGeo.dispose();

    // Configure shading mode visibility & active material
    refs.surfaceMesh.visible = shadingMode !== 'points';
    refs.wireOverlay.visible = shadingMode === 'wireframe';
    refs.pointCloud.visible = shadingMode === 'points';

    if (shadingMode === 'textured') {
      refs.surfaceMesh.material = refs.materials.textured;
    } else if (shadingMode === 'clay') {
      refs.surfaceMesh.material = refs.materials.clay;
    } else if (shadingMode === 'wireframe') {
      refs.surfaceMesh.material = refs.materials.wireBase;
    } else if (shadingMode === 'depth') {
      refs.surfaceMesh.material = refs.materials.depth;
    }

    refs.requestRender();
  }, [meshData, shadingMode]);

  // Render 3D Metric Ruler spheres (#00D2FF) and connecting line segments in scene
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.rulerGroup.children.length > 0) {
      const child = refs.rulerGroup.children[0];
      refs.rulerGroup.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }

    const markerMat = new THREE.MeshBasicMaterial({ color: 0x00d2ff });
    const lineMat = new THREE.LineBasicMaterial({ color: 0x00d2ff });
    const markerGeo = new THREE.SphereGeometry(0.0055, 16, 12);

    const addMarker = (pt: [number, number, number]) => {
      const sphere = new THREE.Mesh(markerGeo.clone(), markerMat.clone());
      sphere.position.set(pt[0], pt[1], pt[2]);
      refs.rulerGroup.add(sphere);
    };

    if (pendingPointA) {
      addMarker(pendingPointA);
    }

    for (const m of measurements) {
      addMarker(m.pointA);
      addMarker(m.pointB);
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...m.pointA),
        new THREE.Vector3(...m.pointB),
      ]);
      const line = new THREE.Line(lineGeo, lineMat.clone());
      refs.rulerGroup.add(line);
    }

    markerGeo.dispose();
    markerMat.dispose();
    lineMat.dispose();

    refs.requestRender();
  }, [pendingPointA, measurements]);

  const handleSaveTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== scan.title) {
      onUpdateScan({ ...scan, title: trimmed });
    } else {
      setTitleDraft(scan.title);
    }
  };

  const baselineMm = (scan.calibration.baselineM * 1000).toFixed(1);
  const trisFormatted = meshData
    ? meshData.triangleCount.toLocaleString()
    : scan.triangleCount.toLocaleString();

  return (
    <div className="h-screen w-full bg-[#0B0D10] text-[#F8FAFC] flex flex-col overflow-hidden">
      {/* Top Inspector Bar */}
      <header className="w-full border-b border-[#262C38] bg-[#151921] px-4 md:px-6 py-3 flex items-center justify-between gap-4 shrink-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Capture Studio"
            className="p-2 rounded-[6px] border border-[#262C38] bg-[#0B0D10] text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#00D2FF]/50 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="min-w-0">
            {editingTitle ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveTitle();
                    if (e.key === 'Escape') {
                      setTitleDraft(scan.title);
                      setEditingTitle(false);
                    }
                  }}
                  autoFocus
                  className="bg-[#0B0D10] border border-[#00D2FF] rounded-[4px] px-2 py-0.5 font-display text-sm font-semibold text-[#F8FAFC] outline-none w-56"
                />
                <button
                  type="button"
                  onClick={handleSaveTitle}
                  className="p-1 rounded-[4px] bg-[#00D2FF] text-[#0B0D10] cursor-pointer"
                  aria-label="Confirm project title"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                className="group flex items-center gap-2 text-left max-w-full cursor-pointer"
                title="Click to rename scan"
              >
                <h1 className="font-display text-base font-semibold text-[#F8FAFC] truncate">
                  {scan.title}
                </h1>
                <Pencil className="w-3.5 h-3.5 text-[#94A3B8] opacity-60 group-hover:opacity-100 shrink-0" />
              </button>
            )}
            <div className="font-telemetry text-xs text-[#94A3B8] flex items-center gap-2 whitespace-nowrap">
              <span>{trisFormatted} tris</span>
              <span aria-hidden="true">·</span>
              <span>{baselineMm}mm B</span>
              {meshData && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{meshData.buildTimeMs.toFixed(0)} ms</span>
                </>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => meshData && onOpenExport(meshData)}
          disabled={!meshData}
          className="flex items-center gap-2 px-4 py-2 rounded-[6px] bg-[#00D2FF] text-[#0B0D10] text-sm font-semibold hover:bg-[#33DBFF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>Export</span>
        </button>
      </header>

      {/* Center Unobstructed 3D WebGL Viewport */}
      <div className="relative flex-1 w-full bg-[#0B0D10] overflow-hidden">
        {/* Isolated Dedicated Mount Ref for Three.js WebGL Canvas */}
        <div
          ref={mountRef}
          className={`w-full h-full ${rulerActive ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
        />

        {/* WebGL Context Lost Fallback */}
        {contextLost && (
          <div className="absolute inset-0 bg-[#0B0D10] flex flex-col items-center justify-center p-6 text-center z-30">
            <p className="text-sm text-[#F8FAFC]">WebGL context suspended.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-3 px-4 py-2 rounded-[6px] bg-[#00D2FF] text-[#0B0D10] text-xs font-semibold cursor-pointer"
            >
              Restore 3D Viewport
            </button>
          </div>
        )}

        {/* Projected 3D Metric Ruler Distance Labels (Solid opaque backing — no backdrop-filter over WebGL) */}
        {projectedLabels.map((lbl) => (
          <div
            key={lbl.id}
            style={{
              transform: `translate(${Math.round(lbl.x)}px, ${Math.round(lbl.y)}px) translate(-50%, -140%)`,
            }}
            className="pointer-events-none absolute top-0 left-0 px-2.5 py-1 rounded-[4px] bg-[#151921] border border-[#00D2FF] font-telemetry text-xs font-semibold text-[#F8FAFC] whitespace-nowrap z-10 shadow-md"
          >
            {lbl.mm.toFixed(1)} mm{' '}
            <span className="text-[#94A3B8] font-normal">({(lbl.mm / 10).toFixed(2)} cm)</span>
          </div>
        ))}

        {/* Compact Top-Left Ruler Instruction Prompt when Ruler Tool is Active */}
        {rulerActive && (
          <div className="absolute top-4 left-4 z-10 px-3.5 py-2 rounded-[6px] bg-[#151921] border border-[#00D2FF] flex items-center gap-3 text-xs">
            <Ruler className="w-4 h-4 text-[#00D2FF] shrink-0" />
            <span className="text-[#F8FAFC]">
              {pendingPointA
                ? 'Click second point on the mesh to complete Euclidean measurement'
                : 'Click first point on the 3D surface to drop Marker A'}
            </span>
            {(measurements.length > 0 || pendingPointA) && (
              <button
                type="button"
                onClick={() => {
                  setPendingPointA(null);
                  setMeasurements([]);
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[#262C38] text-[#94A3B8] hover:text-[#FF4D4D] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
        )}

        {/* Unified Collapsible Bottom Control & Non-Destructive Tuning Dock (No backdrop-filter over WebGL!) */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(940px,95vw)] z-20 flex flex-col items-center pointer-events-none">
          <button
            type="button"
            onClick={() => setDockCollapsed((c) => !c)}
            className="pointer-events-auto mb-1.5 px-3 py-1 rounded-[4px] bg-[#151921] border border-[#262C38] text-[11px] font-medium text-[#94A3B8] hover:text-[#F8FAFC] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {dockCollapsed ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Show Inspector Controls</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Hide Controls</span>
              </>
            )}
          </button>

          {!dockCollapsed && (
            <div className="pointer-events-auto w-full rounded-[6px] bg-[#151921] border border-[#262C38] p-4 shadow-[0_8px_32px_rgba(0,0,0,0.65)] space-y-3.5">
              {/* Row 1: 5-Mode Shading Switcher + Metric Ruler + Reset Camera */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 rounded-[6px] bg-[#0B0D10] border border-[#262C38] overflow-x-auto">
                  {SHADING_MODES.map((m) => {
                    const active = shadingMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setShadingMode(m.id)}
                        className={`px-3 py-1.5 rounded-[4px] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-[#151921] text-[#F8FAFC] border border-[#00D2FF]'
                            : 'text-[#94A3B8] border border-transparent hover:text-[#F8FAFC]'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRulerActive((v) => !v);
                      setPendingPointA(null);
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      rulerActive
                        ? 'bg-[#00D2FF] text-[#0B0D10] border-[#00D2FF]'
                        : 'bg-[#0B0D10] text-[#F8FAFC] border-[#262C38] hover:border-[#00D2FF]/60'
                    }`}
                  >
                    <Ruler className="w-3.5 h-3.5" />
                    <span>Metric Ruler</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => sceneRefs.current?.resetCamera()}
                    title="Reset 3D Orbit View (or double-click canvas)"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#262C38] bg-[#0B0D10] text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset View</span>
                  </button>
                </div>
              </div>

              {/* Row 2: Non-Destructive Live Mesh Tuning Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-[#262C38]">
                {/* Far Clip Plane */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[#94A3B8]">Far Clip Plane</span>
                    <span className="font-telemetry text-[#F8FAFC] font-medium">
                      {tuning.farClipM.toFixed(2)} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={3.0}
                    step={0.05}
                    value={tuning.farClipM}
                    onChange={(e) =>
                      setTuning((prev) => ({ ...prev, farClipM: Number(e.target.value) }))
                    }
                    className="steriolith-slider w-full"
                  />
                </div>

                {/* Silhouette Edge Cut */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[#94A3B8]">Silhouette Edge Cut</span>
                    <span className="font-telemetry text-[#F8FAFC] font-medium">
                      {tuning.edgeCutM.toFixed(2)} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.01}
                    max={0.15}
                    step={0.005}
                    value={tuning.edgeCutM}
                    onChange={(e) =>
                      setTuning((prev) => ({ ...prev, edgeCutM: Number(e.target.value) }))
                    }
                    className="steriolith-slider w-full"
                  />
                </div>

                {/* WLS Smoothing */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[#94A3B8]">WLS Smoothing</span>
                    <span className="font-telemetry text-[#F8FAFC] font-medium">
                      {Math.round(tuning.wlsSmoothing * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={tuning.wlsSmoothing}
                    onChange={(e) =>
                      setTuning((prev) => ({ ...prev, wlsSmoothing: Number(e.target.value) }))
                    }
                    className="steriolith-slider w-full"
                  />
                </div>

                {/* Watertight Back-Plate Switch */}
                <div className="flex items-center justify-between gap-3 sm:pl-2">
                  <div>
                    <div className="text-xs font-medium text-[#F8FAFC]">Watertight Back-Plate</div>
                    <div className="text-[11px] text-[#94A3B8]">Manifold solid for .STL</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tuning.watertightCap}
                    onClick={() =>
                      setTuning((prev) => ({ ...prev, watertightCap: !prev.watertightCap }))
                    }
                    className={`relative w-11 h-6 rounded-[4px] border transition-colors shrink-0 cursor-pointer ${
                      tuning.watertightCap
                        ? 'bg-[#00D2FF] border-[#00D2FF]'
                        : 'bg-[#0B0D10] border-[#262C38]'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-[2px] transition-transform ${
                        tuning.watertightCap
                          ? 'translate-x-5 bg-[#0B0D10]'
                          : 'translate-x-1 bg-[#94A3B8]'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
