import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import type { SpectralControlSummary, SymbolId } from '../engine/types';
import { playHudClick, playHudPing } from '../lib/hudAudio';

type ViewMode = 'clusters' | 'cf-phase';

interface SpectralConstellation3DProps {
  spectralControl: SpectralControlSummary | null;
  activeSymbol: SymbolId;
  onSelectSymbol: (symbol: SymbolId) => void;
  darkMode: boolean;
}

const CLUSTER_HEX = ['#fbbf24', '#34d399', '#f59e0b', '#fb7185', '#38bdf8', '#d97706'];

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = (probe.getContext('webgl2') ||
      probe.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '').toLowerCase();
    return /swiftshader|llvmpipe|software|warp|subzero/.test(renderer);
  } catch {
    return true;
  }
}

interface NodeDatum {
  symbol: SymbolId;
  clusterId: number;
  clusterLabel: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
  pc1Loading: number;
  centrality: number;
  avgSignedCorr: number;
  mostDiversifyingPeer: SymbolId | null;
}

function buildClusterLayout(summary: SpectralControlSummary): {
  nodes: NodeDatum[];
  links: Array<{ from: THREE.Vector3; to: THREE.Vector3; color: string; opacity: number }>;
  clusterRings: Array<{ x: number; z: number; radius: number; color: string; label: string }>;
} {
  const clusters = summary.clusters ?? [];
  const metricsMap = summary.symbolMetrics ?? {};
  const nodes: NodeDatum[] = [];
  const posBySym = new Map<string, THREE.Vector3>();
  const clusterRings: Array<{ x: number; z: number; radius: number; color: string; label: string }> =
    [];

  const clusterCount = Math.max(1, clusters.length);
  const clusterOrbit = clusterCount === 1 ? 0 : 4.2;

  clusters.forEach((cluster, cIdx) => {
    const color = CLUSTER_HEX[cIdx % CLUSTER_HEX.length];
    const cAngle = (cIdx / clusterCount) * Math.PI * 2;
    const cx = Math.cos(cAngle) * clusterOrbit;
    const cz = Math.sin(cAngle) * clusterOrbit;
    const members = cluster.members ?? [];
    const ringRadius = Math.max(1.2, Math.min(2.6, 0.9 + members.length * 0.14));

    clusterRings.push({ x: cx, z: cz, radius: ringRadius, color, label: cluster.label });

    members.forEach((sym, mIdx) => {
      const m = metricsMap[sym];
      const mAngle = (mIdx / Math.max(1, members.length)) * Math.PI * 2 + cAngle * 0.4;
      const pc1 = m ? m.pc1Loading : 0.35;
      const cent = m ? m.eigenvectorCentrality : 0.25;
      const spread = ringRadius * (0.45 + Math.min(0.6, Math.abs(1 - pc1) * 0.55));
      const x = cx + Math.cos(mAngle) * spread;
      const z = cz + Math.sin(mAngle) * spread;
      const y = (cent - 0.18) * 5.2 + Math.sin(mAngle * 2) * 0.35;
      const radius = Math.max(0.14, Math.min(0.32, 0.13 + cent * 0.36));

      posBySym.set(sym, new THREE.Vector3(x, y, z));
      nodes.push({
        symbol: sym,
        clusterId: cluster.clusterId,
        clusterLabel: cluster.label,
        x,
        y,
        z,
        radius,
        color,
        pc1Loading: pc1,
        centrality: cent,
        avgSignedCorr: m?.avgSignedCorr ?? 0,
        mostDiversifyingPeer: m?.mostDiversifyingPeer ?? null,
      });
    });
  });

  const links: Array<{ from: THREE.Vector3; to: THREE.Vector3; color: string; opacity: number }> =
    [];
  clusters.forEach((cluster, cIdx) => {
    const color = CLUSTER_HEX[cIdx % CLUSTER_HEX.length];
    const members = cluster.members ?? [];
    for (let i = 0; i < Math.min(members.length, 18); i++) {
      const p1 = posBySym.get(members[i]);
      const p2 = posBySym.get(members[(i + 1) % members.length]);
      if (p1 && p2 && members.length > 1) {
        links.push({ from: p1, to: p2, color, opacity: 0.34 });
      }
    }
  });

  // Add subtle cross-cluster diversification links for top-centrality symbols
  const sortedByCent = [...nodes].sort((a, b) => b.centrality - a.centrality).slice(0, 10);
  for (const n of sortedByCent) {
    if (!n.mostDiversifyingPeer) continue;
    const p1 = posBySym.get(n.symbol);
    const p2 = posBySym.get(n.mostDiversifyingPeer);
    if (p1 && p2) {
      links.push({ from: p1, to: p2, color: '#fbbf24', opacity: 0.18 });
    }
  }

  return { nodes, links, clusterRings };
}

export const SpectralConstellation3D: React.FC<SpectralConstellation3DProps> = ({
  spectralControl,
  activeSymbol,
  onSelectSymbol,
  darkMode,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('clusters');
  const [autoOrbit, setAutoOrbit] = useState<boolean>(true);
  const [controlsOpen, setControlsOpen] = useState<boolean>(true);
  const [hoveredNode, setHoveredNode] = useState<NodeDatum | null>(null);
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [webglUnavailable, setWebglUnavailable] = useState<boolean>(false);

  const onSelectSymbolRef = useRef(onSelectSymbol);
  onSelectSymbolRef.current = onSelectSymbol;

  const autoOrbitRef = useRef(autoOrbit);
  autoOrbitRef.current = autoOrbit;

  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;

  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;

  const darkModeRef = useRef(darkMode);
  darkModeRef.current = darkMode;

  const sceneApiRef = useRef<{
    rebuild: () => void;
    resetCamera: () => void;
    applyTheme: (isDark: boolean) => void;
    requestRender: () => void;
  } | null>(null);

  const layout = useMemo(() => {
    if (!spectralControl) return { nodes: [], links: [], clusterRings: [] };
    return buildClusterLayout(spectralControl);
  }, [spectralControl]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const spectralRef = useRef(spectralControl);
  spectralRef.current = spectralControl;

  // One-time WebGL scene bootstrap
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    if (isSoftwareGl) {
      setAutoOrbit(false);
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: isSoftwareGl ? 'low-power' : 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));

    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    const scene = new THREE.Scene();
    const bgDark = new THREE.Color(0x05070b);
    const bgLight = new THREE.Color(0x111318); // Kept high-contrast holographic obsidian stage
    scene.background = darkModeRef.current ? bgDark : bgLight;
    scene.fog = new THREE.FogExp2(darkModeRef.current ? 0x05070b : 0x111318, 0.032);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      120
    );
    const defaultCamPos = new THREE.Vector3(8.5, 6.4, 10.6);
    camera.position.copy(defaultCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 4.2;
    controls.maxDistance = 26;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.autoRotate = !isSoftwareGl && autoOrbitRef.current;
    controls.autoRotateSpeed = 0.65;
    controls.target.set(0, 0.1, 0);
    controls.update();

    // Lighting: warm Stark amber key + cool sky/ground fill
    const hemi = new THREE.HemisphereLight(0xfde68a, 0x1e293b, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfbbf24, 1.8);
    keyLight.position.set(10, 14, 9);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-10, 5, -9);
    scene.add(rimLight);

    // Subtle calibrated ground reticle grid
    const grid = new THREE.GridHelper(22, 22, 0xd97706, 0x292524);
    grid.position.y = -2.1;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.36;
    });
    scene.add(grid);

    // Subtle outer holographic gyro ring
    const outerRingGeo = new THREE.RingGeometry(6.8, 6.88, 96);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.24,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = -2.08;
    scene.add(outerRing);

    const contentGroup = new THREE.Group();
    scene.add(contentGroup);

    const pickableMeshes: THREE.Mesh[] = [];
    const nodeDatumMap = new Map<THREE.Object3D, NodeDatum>();
    const disposableGeos: THREE.BufferGeometry[] = [];
    const disposableMats: THREE.Material[] = [];

    const clearDynamic = () => {
      while (contentGroup.children.length > 0) {
        contentGroup.remove(contentGroup.children[0]);
      }
      pickableMeshes.length = 0;
      nodeDatumMap.clear();
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
      disposableGeos.length = 0;
      disposableMats.length = 0;
    };

    const rebuildContent = () => {
      clearDynamic();
      const mode = viewModeRef.current;

      if (mode === 'clusters') {
        const { nodes, links, clusterRings } = layoutRef.current;

        // Cluster base rings
        for (const cr of clusterRings) {
          const geo = new THREE.RingGeometry(cr.radius - 0.04, cr.radius, 48);
          const mat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(cr.color),
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.28,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.rotation.x = -Math.PI / 2;
          mesh.position.set(cr.x, -2.04, cr.z);
          contentGroup.add(mesh);
          disposableGeos.push(geo);
          disposableMats.push(mat);
        }

        // Shared unit sphere geometry for efficiency
        const sphereGeo = new THREE.SphereGeometry(1, isSoftwareGl ? 10 : 18, isSoftwareGl ? 8 : 14);
        disposableGeos.push(sphereGeo);

        const activeSym = activeSymbolRef.current;
        for (const n of nodes) {
          const isSelected = n.symbol === activeSym;
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(isSelected ? '#fef3c7' : n.color),
            emissive: new THREE.Color(n.color),
            emissiveIntensity: isSelected ? 0.9 : 0.35,
            roughness: 0.25,
            metalness: 0.55,
          });
          const mesh = new THREE.Mesh(sphereGeo, mat);
          mesh.position.set(n.x, n.y, n.z);
          const scale = isSelected ? n.radius * 1.45 : n.radius;
          mesh.scale.setScalar(scale);
          contentGroup.add(mesh);
          pickableMeshes.push(mesh);
          nodeDatumMap.set(mesh, n);
          disposableMats.push(mat);

          if (isSelected) {
            const haloGeo = new THREE.RingGeometry(scale * 1.45, scale * 1.72, 32);
            const haloMat = new THREE.MeshBasicMaterial({
              color: 0xfbbf24,
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.85,
            });
            const halo = new THREE.Mesh(haloGeo, haloMat);
            halo.rotation.x = -Math.PI / 2;
            halo.position.set(n.x, n.y, n.z);
            contentGroup.add(halo);
            disposableGeos.push(haloGeo);
            disposableMats.push(haloMat);
          }
        }

        // Correlation & diversification link segments
        for (const lnk of links) {
          const geo = new THREE.BufferGeometry().setFromPoints([lnk.from, lnk.to]);
          const mat = new THREE.LineBasicMaterial({
            color: new THREE.Color(lnk.color),
            transparent: true,
            opacity: lnk.opacity,
          });
          const line = new THREE.Line(geo, mat);
          contentGroup.add(line);
          disposableGeos.push(geo);
          disposableMats.push(mat);
        }
      } else {
        // CF₂ Cross-Sectional Phase-Space beacon (Cov(c̃) + μI observational coordinates)
        const cf = spectralRef.current?.cfDecomposition;
        const axisLen = 4.6;
        const axisDefs = [
          { from: [-axisLen, 0, 0], to: [axisLen, 0, 0], color: 0xfbbf24 }, // A: Common Mode
          { from: [0, -1.8, 0], to: [0, axisLen * 0.85, 0], color: 0x34d399 }, // C: Mahalanobis M²
          { from: [0, 0, -axisLen], to: [0, 0, axisLen], color: 0x38bdf8 }, // B: Orthogonal Strain
        ];
        axisDefs.forEach((ax) => {
          const geo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(ax.from[0], ax.from[1], ax.from[2]),
            new THREE.Vector3(ax.to[0], ax.to[1], ax.to[2]),
          ]);
          const mat = new THREE.LineBasicMaterial({
            color: ax.color,
            transparent: true,
            opacity: 0.65,
          });
          contentGroup.add(new THREE.Line(geo, mat));
          disposableGeos.push(geo);
          disposableMats.push(mat);
        });

        const aShare = cf ? Math.max(0, Math.min(1, cf.commonModeShare)) : 0.4;
        const bShare = cf ? Math.max(0, Math.min(1, cf.orthogonalShare)) : 0.4;
        const m2Val = cf ? Math.max(0, cf.mahalanobisLwId) : 1.0;
        const px = (aShare - 0.5) * 6.5;
        const pz = (bShare - 0.5) * 6.5;
        const py = Math.min(3.4, -1.2 + Math.log1p(m2Val) * 1.1);

        // Coordinate drop stem
        const stemGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(px, -2.05, pz),
          new THREE.Vector3(px, py, pz),
        ]);
        const stemMat = new THREE.LineBasicMaterial({
          color: 0xfbbf24,
          transparent: true,
          opacity: 0.72,
        });
        contentGroup.add(new THREE.Line(stemGeo, stemMat));
        disposableGeos.push(stemGeo);
        disposableMats.push(stemMat);

        // Beacon core
        const beaconGeo = new THREE.OctahedronGeometry(0.46, 0);
        const beaconMat = new THREE.MeshStandardMaterial({
          color: 0xfbbf24,
          emissive: 0xd97706,
          emissiveIntensity: 0.75,
          roughness: 0.2,
          metalness: 0.75,
        });
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        beacon.position.set(px, py, pz);
        contentGroup.add(beacon);
        disposableGeos.push(beaconGeo);
        disposableMats.push(beaconMat);

        // Frozen hypothesis threshold plane indicator
        const planeGeo = new THREE.PlaneGeometry(4.2, 4.2);
        const planeMat = new THREE.MeshBasicMaterial({
          color: 0xf59e0b,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.08,
        });
        const plane = new THREE.Mesh(planeGeo, planeMat);
        plane.rotation.x = -Math.PI / 2;
        plane.position.set(-1.6, 0.2, -1.6);
        contentGroup.add(plane);
        disposableGeos.push(planeGeo);
        disposableMats.push(planeMat);
      }
    };

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerMoved = false;

    const pickAtEvent = (e: PointerEvent): NodeDatum | null => {
      if (pickableMeshes.length === 0) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);
      if (hits.length === 0) return null;
      return nodeDatumMap.get(hits[0].object) ?? null;
    };

    const onPointerDown = () => {
      pointerMoved = false;
    };
    const onPointerMove = (e: PointerEvent) => {
      pointerMoved = true;
      const hit = pickAtEvent(e);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      setHoveredNode((prev) => (prev?.symbol === hit?.symbol ? prev : hit));
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pointerMoved) return;
      const hit = pickAtEvent(e);
      if (hit) {
        playHudPing();
        onSelectSymbolRef.current(hit.symbol);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    let rafId = 0;
    let disposed = false;
    let needsRender = true;
    const isLostRef = { current: false };

    const renderOnce = () => {
      if (disposed || isLostRef.current) return;
      outerRing.rotation.z += 0.0012;
      controls.autoRotate = !isSoftwareGl && autoOrbitRef.current;
      controls.update();
      renderer.render(scene, camera);
    };

    const tick = () => {
      if (disposed) return;
      if (controls.autoRotate || needsRender) {
        needsRender = false;
        renderOnce();
      }
      if (!isSoftwareGl && autoOrbitRef.current) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const requestRender = () => {
      if (disposed || isLostRef.current) return;
      needsRender = true;
      if (isSoftwareGl || !autoOrbitRef.current) {
        if (!rafId) {
          rafId = window.requestAnimationFrame(() => {
            rafId = 0;
            if (needsRender) {
              needsRender = false;
              renderOnce();
            }
          });
        }
      } else if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    controls.addEventListener('change', requestRender);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      isLostRef.current = true;
      setContextLost(true);
    };
    const onContextRestored = () => {
      isLostRef.current = false;
      setContextLost(false);
      rebuildContent();
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    sceneApiRef.current = {
      rebuild: () => {
        rebuildContent();
        requestRender();
      },
      resetCamera: () => {
        camera.position.copy(defaultCamPos);
        controls.target.set(0, 0.1, 0);
        controls.update();
        requestRender();
      },
      applyTheme: (isDark: boolean) => {
        const nextBg = isDark ? bgDark : bgLight;
        scene.background = nextBg;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.copy(nextBg);
        }
        requestRender();
      },
      requestRender,
    };

    rebuildContent();
    renderOnce();
    if (!isSoftwareGl && autoOrbitRef.current) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      sceneApiRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener('change', requestRender);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      clearDynamic();
      outerRingGeo.dispose();
      outerRingMat.dispose();
      grid.geometry.dispose();
      gridMats.forEach((m) => m.dispose());
      envTarget.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    sceneApiRef.current?.rebuild();
  }, [layout, activeSymbol, viewMode, spectralControl]);

  useEffect(() => {
    sceneApiRef.current?.applyTheme(darkMode);
  }, [darkMode]);

  useEffect(() => {
    sceneApiRef.current?.requestRender();
  }, [autoOrbit]);

  const cf = spectralControl?.cfDecomposition;

  return (
    <section
      aria-label="3D Spectral Constellation Viewport"
      className="relative desk-surface hud-brackets overflow-hidden"
    >
      {/* Top minimal title bar (outside the canvas, no occlusion) */}
      <div className="px-5 py-3 border-b border-stone-200/90 dark:border-amber-500/15 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm font-semibold text-stone-900 dark:text-amber-50">
            {viewMode === 'clusters'
              ? 'Spectral Cluster Constellation (3D)'
              : 'CF₂ Cross-Sectional Phase-Space (3D)'}
          </h2>
          <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400 mt-0.5">
            {spectralControl
              ? viewMode === 'clusters'
                ? `${spectralControl.clusters.length} clusters · ${spectralControl.symbolCount} nodes · Eff. Bets ${spectralControl.effectiveIndependentBets.toFixed(1)} · Observational`
                : cf
                  ? `Cov(c̃) + μI · A=${cf.commonModeShare.toFixed(2)} · B=${cf.orthogonalShare.toFixed(2)} · M²=${cf.mahalanobisLwId.toFixed(2)} · Observational`
                  : 'CF₂ decomposition awaiting aligned bars'
              : 'Awaiting live spectral correlation snapshot'}
          </p>
        </div>

        <div className="text-[11px] font-mono tabular-nums text-amber-700 dark:text-amber-400">
          {hoveredNode
            ? `${hoveredNode.symbol} · PC1 ${hoveredNode.pc1Loading.toFixed(2)} · r̄ ${hoveredNode.avgSignedCorr.toFixed(2)}`
            : `Selected: ${activeSymbol}`}
        </div>
      </div>

      {/* Dedicated WebGL canvas container (no backdrop-blur overlay) */}
      <div className="relative h-[300px] sm:h-[340px] w-full bg-[#05070B]">
        <div ref={mountRef} className="w-full h-full" />

        {(webglUnavailable || contextLost) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#05070B]/95 text-center p-6">
            <p className="font-mono text-xs text-amber-300">
              {webglUnavailable
                ? 'Interactive 3D view unavailable on this device.'
                : '3D graphics context interrupted — recovering automatically.'}
            </p>
            {spectralControl && (
              <div className="mt-3 flex flex-wrap justify-center gap-2 max-w-md">
                {spectralControl.clusters.slice(0, 6).map((c) => (
                  <span
                    key={c.clusterId}
                    className="px-2 py-1 text-[11px] font-mono border border-amber-500/30 text-amber-100 rounded-[2px]"
                  >
                    {c.label}: {c.members.length}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Solid opaque collapsible bottom dock (never backdrop-blur over WebGL) */}
        <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto inline-flex flex-wrap items-center gap-1.5 bg-[#080B12] border border-amber-500/30 px-2.5 py-1.5 rounded-[2px]">
            <button
              type="button"
              onClick={() => setControlsOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-amber-300 hover:text-amber-200 cursor-pointer whitespace-nowrap"
              aria-expanded={controlsOpen}
            >
              {controlsOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
              {controlsOpen ? 'Hide' : 'Controls'}
            </button>

            {controlsOpen && (
              <>
                <span aria-hidden="true" className="text-amber-500/25 px-0.5">
                  |
                </span>
                <button
                  type="button"
                  onClick={() => {
                    playHudClick();
                    setViewMode('clusters');
                  }}
                  aria-pressed={viewMode === 'clusters'}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded-[2px] cursor-pointer whitespace-nowrap ${
                    viewMode === 'clusters'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                      : 'text-stone-400 hover:text-amber-100 border border-transparent'
                  }`}
                >
                  Clusters
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playHudClick();
                    setViewMode('cf-phase');
                  }}
                  aria-pressed={viewMode === 'cf-phase'}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded-[2px] cursor-pointer whitespace-nowrap ${
                    viewMode === 'cf-phase'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                      : 'text-stone-400 hover:text-amber-100 border border-transparent'
                  }`}
                >
                  CF₂ Phase
                </button>
                <span aria-hidden="true" className="text-amber-500/25 px-0.5">
                  |
                </span>
                <button
                  type="button"
                  onClick={() => {
                    playHudClick();
                    setAutoOrbit((v) => !v);
                  }}
                  aria-pressed={autoOrbit}
                  className="px-2 py-0.5 text-[11px] font-mono text-stone-300 hover:text-amber-300 cursor-pointer whitespace-nowrap"
                >
                  Orbit {autoOrbit ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playHudClick();
                    sceneApiRef.current?.resetCamera();
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono text-stone-300 hover:text-amber-300 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset View
                </button>
              </>
            )}
          </div>

          <div className="pointer-events-none hidden sm:block bg-[#080B12] border border-amber-500/20 px-2.5 py-1 rounded-[2px] text-[10px] font-mono text-stone-400">
            Drag to orbit · Scroll to zoom · Click node to inspect
          </div>
        </div>
      </div>
    </section>
  );
};
