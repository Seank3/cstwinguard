import React, { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import {
  Box,
  Play,
  Pause,
  RotateCcw,
  GitBranch,
  Thermometer,
  Eye,
  Layers,
  ShieldAlert,
  ArrowUpRight,
} from 'lucide-react'
import { api } from '../api'
import { Asset, TelemetryTick, ViewId } from '../types'

interface Props {
  assets: Asset[]
  tick: TelemetryTick | null
  onNavigate: (view: ViewId) => void
  onToast: (tone: 'ok' | 'warn' | 'crit' | 'info', title: string, detail?: string) => void
}

export const DigitalTwinView: React.FC<Props> = ({ assets, tick, onNavigate, onToast }) => {
  const mountRef = useRef<HTMLDivElement | null>(null)
  const [webglFailed, setWebglFailed] = useState(false)
  const [floorMode, setFloorMode] = useState<'ALL' | 'EXPLODED' | 0 | 1 | 2>('ALL')
  const [layers, setLayers] = useState({ security: true, hvac: true, power: true, fire: true })
  const [showHeatmap, setShowHeatmap] = useState(true)
  const [showCones, setShowCones] = useState(true)
  const [selectedId, setSelectedId] = useState<string>('AST-CHILLER-02')
  const [blastIds, setBlastIds] = useState<{ root: string; downstream: string[]; upstream: string[]; edges: { from: string; to: string }[] } | null>(null)

  // DVR Historical Replay (-24h = 0 .. LIVE = 100)
  const [replayPos, setReplayPos] = useState<number>(100)
  const [playing, setPlaying] = useState<boolean>(false)
  const [rotResetCounter, setRotResetCounter] = useState(0)

  const fraAssets = useMemo(() => assets.filter((a) => a.site_id === 'SITE-FRA01'), [assets])
  const selectedAsset = useMemo(
    () => fraAssets.find((a) => a.id === selectedId) || fraAssets[0] || null,
    [fraAssets, selectedId],
  )

  useEffect(() => {
    if (!playing) return
    const id = window.setInterval(() => {
      setReplayPos((prev) => {
        if (prev >= 100) {
          setPlaying(false)
          return 100
        }
        return Math.min(100, prev + 2)
      })
    }, 180)
    return () => clearInterval(id)
  }, [playing])

  // Compute DVR simulated historical status based on scrubber position
  const dvrStatus = (a: Asset): string => {
    if (replayPos >= 92) return a.status
    if (a.id === 'AST-CHILLER-02') return replayPos >= 58 ? 'CRITICAL' : replayPos >= 34 ? 'WARNING' : 'ONLINE'
    if (a.id === 'AST-AHU-04') return replayPos >= 68 ? 'WARNING' : 'ONLINE'
    if (a.id === 'AST-DH-TEMP1') return replayPos >= 78 ? 'WARNING' : 'ONLINE'
    if (a.id === 'AST-DOOR-B3' || a.id === 'AST-PIDS-B3') return replayPos >= 86 ? 'CRITICAL' : 'ONLINE'
    if (a.id === 'AST-DOOR-LAB2') return replayPos >= 90 ? 'WARNING' : 'ONLINE'
    return 'ONLINE'
  }

  const dvrTimeLabel = useMemo(() => {
    if (replayPos >= 100) return 'LIVE · NOW'
    const hrsAgo = ((100 - replayPos) / 100) * 24
    const h = Math.floor(hrsAgo)
    const m = Math.round((hrsAgo - h) * 60)
    return `REPLAY T−${h}h ${String(m).padStart(2, '0')}m`
  }, [replayPos])

  const loadBlastRadius = async (assetId: string) => {
    try {
      const res = await api.getBlastRadius(assetId)
      setBlastIds(res)
      onToast(
        'info',
        `Blast Radius: ${assetId}`,
        `${res.downstream.length} downstream · ${res.upstream.length} upstream dependent nodes highlighted`,
      )
    } catch (e: unknown) {
      onToast('crit', 'Failed to compute blast radius', (e as Error).message)
    }
  }

  // Three.js WebGL2 interactive scene
  useEffect(() => {
    const container = mountRef.current
    if (!container || webglFailed) return

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'default' })
    } catch {
      setWebglFailed(true)
      return
    }

    const w = container.clientWidth || 720
    const h = container.clientHeight || 440
    renderer.setSize(w, h)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0x070e1b, 1)
    container.innerHTML = ''
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.fog = new THREE.FogExp2(0x070e1b, 0.022)

    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 120)

    // Orbit camera state
    let theta = 0.72
    let phi = 0.96
    let radius = 17.5
    let autoSpin = true
    let dragging = false
    let lastX = 0
    let lastY = 0
    const target = new THREE.Vector3(0, 2.7, 0)

    const updateCam = () => {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.cos(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.sin(theta),
      )
      camera.lookAt(target)
    }
    updateCam()

    // Lights
    scene.add(new THREE.AmbientLight(0xb8d4f0, 0.7))
    const keyLight = new THREE.DirectionalLight(0x5eead4, 1.0)
    keyLight.position.set(10, 18, 12)
    scene.add(keyLight)
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.6)
    rimLight.position.set(-12, 10, -10)
    scene.add(rimLight)

    // Ground CAD grid
    const grid = new THREE.GridHelper(28, 28, 0x1e3a5f, 0x0f1d32)
    grid.position.y = -0.05
    scene.add(grid)

    // Perimeter fence wireframe around campus
    const fenceGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(12.2, 0.75, 9.2))
    const fenceMat = new THREE.LineBasicMaterial({ color: 0x0ea5a4, transparent: true, opacity: 0.4 })
    const fence = new THREE.LineSegments(fenceGeo, fenceMat)
    fence.position.y = 0.37
    scene.add(fence)

    const floorY = (f: number) => (floorMode === 'EXPLODED' ? f * 3.8 : f * 2.55)

    // Build 3 architectural floors
    const floorColors = [0x112038, 0x13243f, 0x101d32]
    for (let f = 0; f < 3; f++) {
      const visible = floorMode === 'ALL' || floorMode === 'EXPLODED' || floorMode === f
      const opacityScale = visible ? 1.0 : 0.08
      const fy = floorY(f)
      const grp = new THREE.Group()
      grp.position.y = fy

      // Slab
      const slabGeo = new THREE.BoxGeometry(10.2, 0.16, 7.2)
      const slabMat = new THREE.MeshPhongMaterial({
        color: floorColors[f],
        transparent: true,
        opacity: 0.85 * opacityScale,
      })
      grp.add(new THREE.Mesh(slabGeo, slabMat))

      // Crisp edge outline
      const edgeGeo = new THREE.EdgesGeometry(slabGeo)
      const edgeMat = new THREE.LineBasicMaterial({
        color: f === 2 ? 0x5eead4 : 0x38bdf8,
        transparent: true,
        opacity: 0.55 * opacityScale,
      })
      grp.add(new THREE.LineSegments(edgeGeo, edgeMat))

      // Translucent architectural glass perimeter walls (L0 & L1)
      if (f < 2 && visible) {
        const wallGeo = new THREE.BoxGeometry(10.0, 2.15, 7.0)
        const wallMat = new THREE.MeshPhongMaterial({
          color: 0x0ea5a4,
          transparent: true,
          opacity: 0.055,
          depthWrite: false,
        })
        const wallMesh = new THREE.Mesh(wallGeo, wallMat)
        wallMesh.position.y = 1.12
        grp.add(wallMesh)

        const wEdge = new THREE.LineSegments(
          new THREE.EdgesGeometry(wallGeo),
          new THREE.LineBasicMaterial({ color: 0x2b4266, transparent: true, opacity: 0.65 }),
        )
        wEdge.position.y = 1.12
        grp.add(wEdge)

        // Corner columns
        const colGeo = new THREE.CylinderGeometry(0.09, 0.09, 2.25, 8)
        const colMat = new THREE.MeshBasicMaterial({ color: 0x334155 })
        for (const cx of [-4.85, 0, 4.85]) {
          for (const cz of [-3.35, 3.35]) {
            const cMesh = new THREE.Mesh(colGeo, colMat)
            cMesh.position.set(cx, 1.12, cz)
            grp.add(cMesh)
          }
        }
      }

      // Data hall racks on L1
      if (f === 1 && visible) {
        const rackGeo = new THREE.BoxGeometry(0.45, 1.35, 1.9)
        const rackMat = new THREE.MeshPhongMaterial({ color: 0x1e3554, transparent: true, opacity: 0.8 })
        for (let r = 0; r < 4; r++) {
          const rm = new THREE.Mesh(rackGeo, rackMat)
          rm.position.set(0.8 + r * 0.9, 0.76, -0.5)
          grp.add(rm)
        }
      }

      // Mechanical Chiller & AHU housings on L2
      if (f === 2 && visible) {
        const chGeo = new THREE.BoxGeometry(2.1, 1.1, 1.3)
        const chMat = new THREE.MeshPhongMaterial({
          color: replayPos >= 58 ? 0x7f1d1d : 0x1e3a5f,
          emissive: replayPos >= 58 ? 0x3a0c0c : 0x000000,
          transparent: true,
          opacity: 0.9,
        })
        const chMesh = new THREE.Mesh(chGeo, chMat)
        chMesh.position.set(1.9, 0.62, -1.5)
        grp.add(chMesh)

        const ahuMesh = new THREE.Mesh(
          new THREE.BoxGeometry(1.9, 0.95, 1.2),
          new THREE.MeshPhongMaterial({ color: 0x1e3554, transparent: true, opacity: 0.85 }),
        )
        ahuMesh.position.set(-1.4, 0.55, 0.6)
        grp.add(ahuMesh)
      }

      // Thermal heatmap discs when toggled
      if (showHeatmap && visible) {
        if (f === 1 && replayPos >= 68) {
          const hm = new THREE.Mesh(
            new THREE.CircleGeometry(2.3, 28),
            new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.22, side: THREE.DoubleSide }),
          )
          hm.rotation.x = -Math.PI / 2
          hm.position.set(2.1, 0.11, -0.4)
          grp.add(hm)
        }
        if (f === 2 && replayPos >= 34) {
          const hm2 = new THREE.Mesh(
            new THREE.CircleGeometry(2.2, 28),
            new THREE.MeshBasicMaterial({
              color: replayPos >= 58 ? 0xef4444 : 0xf59e0b,
              transparent: true,
              opacity: 0.28,
              side: THREE.DoubleSide,
            }),
          )
          hm2.rotation.x = -Math.PI / 2
          hm2.position.set(1.9, 0.11, -1.5)
          grp.add(hm2)
        }
        if (f === 0 && replayPos >= 86) {
          const hm0 = new THREE.Mesh(
            new THREE.CircleGeometry(1.75, 24),
            new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.26, side: THREE.DoubleSide }),
          )
          hm0.rotation.x = -Math.PI / 2
          hm0.position.set(-4.3, 0.11, 3.2)
          grp.add(hm0)
        }
      }

      scene.add(grp)
    }

    // Asset 3D Sensor Pins & Camera FOV Frustums
    const interactiveMeshes: THREE.Object3D[] = []
    const pulseRings: THREE.Mesh[] = []
    const posMap = new Map<string, THREE.Vector3>()

    fraAssets.forEach((a) => {
      if (layers[a.domain as keyof typeof layers] === false) return
      const visible = floorMode === 'ALL' || floorMode === 'EXPLODED' || floorMode === a.floor
      const fy = floorY(a.floor) + (a.brick_class.includes('Camera') ? 1.45 : 0.62)
      const p = new THREE.Vector3(a.pos_x, fy, a.pos_z)
      posMap.set(a.id, p)
      if (!visible) return

      const st = dvrStatus(a)
      const isBlast =
        blastIds &&
        (blastIds.root === a.id || blastIds.downstream.includes(a.id) || blastIds.upstream.includes(a.id))
      const colHex =
        st === 'CRITICAL'
          ? 0xef4444
          : st === 'WARNING'
            ? 0xf59e0b
            : a.is_life_safety
              ? 0x38bdf8
              : 0x10b981

      const geo = a.is_life_safety
        ? new THREE.OctahedronGeometry(0.28)
        : a.domain === 'hvac'
          ? new THREE.BoxGeometry(0.42, 0.42, 0.42)
          : new THREE.SphereGeometry(a.id === selectedId ? 0.3 : 0.22, 16, 16)

      const mat = new THREE.MeshPhongMaterial({
        color: isBlast && blastIds?.downstream.includes(a.id) ? 0xf97316 : colHex,
        emissive: colHex,
        emissiveIntensity: a.id === selectedId || st === 'CRITICAL' ? 0.7 : 0.28,
      })
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.copy(p)
      mesh.userData = { assetId: a.id }
      scene.add(mesh)
      interactiveMeshes.push(mesh)

      // Vertical drop stem to floor slab
      const stemPts = [new THREE.Vector3(a.pos_x, floorY(a.floor) + 0.08, a.pos_z), p]
      scene.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(stemPts),
          new THREE.LineBasicMaterial({ color: colHex, transparent: true, opacity: 0.45 }),
        ),
      )

      // Animated pulse ring for critical, selected, or blast radius nodes
      if (st === 'CRITICAL' || a.id === selectedId || isBlast) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.32, 0.42, 24),
          new THREE.MeshBasicMaterial({
            color: a.id === selectedId ? 0x5eead4 : colHex,
            transparent: true,
            opacity: 0.75,
            side: THREE.DoubleSide,
          }),
        )
        ring.rotation.x = -Math.PI / 2
        ring.position.set(a.pos_x, floorY(a.floor) + 0.13, a.pos_z)
        scene.add(ring)
        pulseRings.push(ring)
      }

      // Camera FOV Frustum Cones
      if (showCones && a.brick_class.includes('Camera')) {
        const coneGeo = new THREE.ConeGeometry(1.05, 2.3, 4, 1, true)
        const coneMat = new THREE.MeshBasicMaterial({
          color: 0x0ea5a4,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
        const cone = new THREE.Mesh(coneGeo, coneMat)
        cone.position.set(p.x - 0.55, p.y - 0.55, p.z + 0.45)
        cone.rotation.z = -0.65
        cone.rotation.x = 0.55
        scene.add(cone)
      }
    })

    // 3D Blast-Radius Dependency Arcs
    if (blastIds) {
      blastIds.edges.forEach((ed) => {
        const pFrom = posMap.get(ed.from)
        const pTo = posMap.get(ed.to)
        if (!pFrom || !pTo) return
        const mid = pFrom.clone().add(pTo).multiplyScalar(0.5)
        mid.y += 1.15
        const curve = new THREE.QuadraticBezierCurve3(pFrom, mid, pTo)
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 24, 0.055, 8, false),
          new THREE.MeshBasicMaterial({
            color: ed.to === blastIds.root ? 0x38bdf8 : 0xf97316,
            transparent: true,
            opacity: 0.92,
          }),
        )
        scene.add(tube)
      })
    }

    // Raycaster for clicking 3D asset nodes
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downX = 0
    let downY = 0

    const onDown = (e: PointerEvent) => {
      dragging = true
      autoSpin = false
      lastX = e.clientX
      lastY = e.clientY
      downX = e.clientX
      downY = e.clientY
    }
    const onMove = (e: PointerEvent) => {
      if (!dragging) return
      const dx = e.clientX - lastX
      const dy = e.clientY - lastY
      lastX = e.clientX
      lastY = e.clientY
      theta += dx * 0.0075
      phi = Math.max(0.28, Math.min(1.42, phi - dy * 0.0065))
      updateCam()
    }
    const onUp = (e: PointerEvent) => {
      dragging = false
      if (Math.hypot(e.clientX - downX, e.clientY - downY) < 5) {
        const rect = renderer.domElement.getBoundingClientRect()
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
        raycaster.setFromCamera(pointer, camera)
        const hits = raycaster.intersectObjects(interactiveMeshes, false)
        if (hits.length > 0 && hits[0].object.userData.assetId) {
          setSelectedId(hits[0].object.userData.assetId)
        }
      }
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      radius = Math.max(8, Math.min(28, radius + e.deltaY * 0.01))
      updateCam()
    }

    const dom = renderer.domElement
    dom.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    dom.addEventListener('wheel', onWheel, { passive: false })

    const onResize = () => {
      if (!container) return
      const nw = container.clientWidth
      const nh = container.clientHeight
      if (nw > 0 && nh > 0) {
        camera.aspect = nw / nh
        camera.updateProjectionMatrix()
        renderer.setSize(nw, nh)
      }
    }
    window.addEventListener('resize', onResize)

    let raf = 0
    let t = 0
    const animate = () => {
      t += 0.03
      if (autoSpin) {
        theta += 0.0022
        updateCam()
      }
      pulseRings.forEach((r, idx) => {
        const sc = 1 + 0.45 * Math.abs(Math.sin(t + idx * 0.7))
        r.scale.set(sc, sc, 1)
      })
      renderer.render(scene, camera)
      raf = requestAnimationFrame(animate)
    }
    animate()

    return () => {
      cancelAnimationFrame(raf)
      dom.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      dom.removeEventListener('wheel', onWheel)
      window.removeEventListener('resize', onResize)
      renderer.dispose()
    }
  }, [fraAssets, floorMode, layers, showHeatmap, showCones, selectedId, blastIds, replayPos, rotResetCounter, webglFailed])

  const liveMetricVal =
    selectedAsset && tick?.metrics?.[selectedAsset.id] !== undefined
      ? tick.metrics[selectedAsset.id]
      : selectedAsset?.metric_value

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              3D Digital Twin Explorer — FRA-01 Campus
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/35">
              04 · THREE.JS WEBGL2
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Drag to orbit · Scroll to zoom · Click any 3D sensor pin to inspect or trace multi-hop blast radius
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { k: 'ALL', l: 'All Floors' },
            { k: 'EXPLODED', l: 'Exploded View' },
            { k: 0, l: 'L0 Ground' },
            { k: 1, l: 'L1 Data Hall' },
            { k: 2, l: 'L2 Roof Mech' },
          ] as const).map((b) => (
            <button
              key={String(b.k)}
              onClick={() => setFloorMode(b.k)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition ${
                floorMode === b.k
                  ? 'bg-cst-teal text-[#06131a] border-cst-teal font-bold'
                  : 'bg-cst-panel border-cst-border text-cst-muted hover:text-cst-ink'
              }`}
            >
              {b.l}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* 3D Canvas Viewport */}
        <div className="xl:col-span-9 cst-card overflow-hidden flex flex-col">
          {/* Overlay toolbar */}
          <div className="px-3 py-2 bg-cst-elev border-b border-cst-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-cst-tealSoft" />
              {(['security', 'hvac', 'power', 'fire'] as const).map((d) => (
                <button
                  key={d}
                  onClick={() => setLayers((prev) => ({ ...prev, [d]: !prev[d] }))}
                  className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase border transition ${
                    layers[d]
                      ? 'bg-cst-teal/15 border-cst-teal/50 text-cst-tealSoft'
                      : 'bg-cst-base border-cst-border text-cst-dim opacity-55'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowHeatmap((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border ${
                  showHeatmap ? 'border-amber-400/50 bg-amber-500/15 text-amber-300' : 'border-cst-border text-cst-dim'
                }`}
              >
                <Thermometer className="w-3 h-3" /> Heatmap
              </button>
              <button
                onClick={() => setShowCones((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border ${
                  showCones ? 'border-cst-teal/50 bg-cst-teal/15 text-cst-tealSoft' : 'border-cst-border text-cst-dim'
                }`}
              >
                <Eye className="w-3 h-3" /> FOV Cones
              </button>
              <button
                onClick={() => {
                  setBlastIds(null)
                  setRotResetCounter((c) => c + 1)
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border border-cst-border text-cst-muted hover:text-white"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>
          </div>

          {/* 3D Viewport */}
          <div className="relative h-[450px] bg-[#070e1b]">
            {!webglFailed ? (
              <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
            ) : (
              /* Graceful 2.5D Isometric Vector Fallback if GPU/WebGL unavailable */
              <div className="w-full h-full flex flex-col items-center justify-center p-4">
                <svg viewBox="0 0 680 370" className="w-full max-w-2xl h-auto">
                  {[2, 1, 0].map((f) => {
                    const yOff = 235 - f * 78
                    return (
                      <g key={f}>
                        <polygon
                          points={`340,${yOff + 95} 580,${yOff + 10} 340,${yOff - 75} 100,${yOff + 10}`}
                          fill="#112038"
                          fillOpacity="0.72"
                          stroke={f === 2 ? '#5EEAD4' : '#38BDF8'}
                          strokeWidth="1.4"
                        />
                        <text x="115" y={yOff + 14} fill="#5EEAD4" fontSize="10" fontFamily="monospace">
                          FLOOR L{f}
                        </text>
                      </g>
                    )
                  })}
                  {fraAssets.map((a) => {
                    const yOff = 235 - a.floor * 78
                    const ix = 340 + a.pos_x * 22 - a.pos_z * 18
                    const iy = yOff + a.pos_x * 8 + a.pos_z * 9
                    const col = a.status === 'CRITICAL' ? '#EF4444' : a.status === 'WARNING' ? '#F59E0B' : '#10B981'
                    return (
                      <g key={a.id} className="cursor-pointer" onClick={() => setSelectedId(a.id)}>
                        <circle cx={ix} cy={iy} r={a.id === selectedId ? 9 : 6} fill={col} stroke="#0B1220" strokeWidth="1.5" />
                        <text x={ix + 9} y={iy + 3} fill="#E2E8F0" fontSize="8" fontFamily="monospace">{a.tag.split('/').pop()}</text>
                      </g>
                    )
                  })}
                </svg>
                <div className="text-[11px] font-mono text-cst-dim">
                  Graceful 2.5D Isometric SVG fallback active (WebGL context unavailable in this browser)
                </div>
              </div>
            )}

            {/* HUD status chip */}
            <div className="absolute top-3 left-3 pointer-events-none flex flex-col gap-1">
              <div className="px-2.5 py-1 rounded bg-[#0B1220]/85 border border-cst-border text-[10px] font-mono text-cst-tealSoft inline-flex items-center gap-1.5">
                <Box className="w-3 h-3" /> IFC/glTF Scene · DRACO 18.4 MB · {dvrTimeLabel}
              </div>
              {blastIds && (
                <div className="px-2.5 py-1 rounded bg-orange-950/85 border border-orange-500/50 text-[10px] font-mono text-orange-200">
                  Blast Radius Active: {blastIds.root} → {blastIds.downstream.length} downstream · {blastIds.upstream.length} upstream
                </div>
              )}
            </div>
          </div>

          {/* DVR Historical Event Replay Scrubber */}
          <div className="px-4 py-2.5 bg-cst-elev border-t border-cst-border flex flex-wrap items-center gap-3">
            <button
              onClick={() => {
                if (replayPos >= 100) setReplayPos(10)
                setPlaying((p) => !p)
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-cst-teal text-[#06131a] font-semibold text-[11px]"
            >
              {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {playing ? 'Pause' : 'DVR Replay'}
            </button>
            <span className="font-mono text-[10.5px] text-cst-dim">−24h</span>
            <input
              type="range"
              min={0}
              max={100}
              value={replayPos}
              onChange={(e) => {
                setPlaying(false)
                setReplayPos(Number(e.target.value))
              }}
              className="flex-1 accent-[#0EA5A4] cursor-pointer"
            />
            <span
              className={`font-mono text-[10.5px] font-bold px-2 py-0.5 rounded tabular ${
                replayPos >= 100 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {dvrTimeLabel}
            </span>
          </div>
        </div>

        {/* Right Asset Inspector & Quick Blast Radius */}
        <div className="xl:col-span-3 cst-card p-3.5 flex flex-col justify-between space-y-3">
          {selectedAsset && (
            <div className="space-y-3">
              <div className="pb-2 border-b border-cst-border">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10.5px] text-cst-tealSoft">{selectedAsset.id}</span>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                      dvrStatus(selectedAsset) === 'CRITICAL'
                        ? 'bg-red-500/20 text-red-400'
                        : dvrStatus(selectedAsset) === 'WARNING'
                          ? 'bg-amber-500/20 text-amber-400'
                          : 'bg-emerald-500/20 text-emerald-400'
                    }`}
                  >
                    {dvrStatus(selectedAsset)}
                  </span>
                </div>
                <div className="text-sm font-bold text-cst-ink mt-1">{selectedAsset.name}</div>
                <div className="text-[11px] font-mono text-cst-dim mt-0.5">{selectedAsset.brick_class}</div>
              </div>

              <div className="cst-elev p-3">
                <div className="text-[10px] font-mono uppercase text-cst-dim">{selectedAsset.metric_label}</div>
                <div className="mt-1 text-2xl font-mono font-bold tabular text-cst-ink">
                  {liveMetricVal} <span className="text-xs font-normal text-cst-muted">{selectedAsset.metric_unit}</span>
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-cst-base overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${selectedAsset.health_score}%`,
                      background: selectedAsset.health_score < 60 ? '#EF4444' : selectedAsset.health_score < 85 ? '#F59E0B' : '#10B981',
                    }}
                  />
                </div>
                <div className="mt-1 text-[10px] font-mono text-cst-dim flex justify-between">
                  <span>Health Index</span>
                  <span>{selectedAsset.health_score} / 100</span>
                </div>
              </div>

              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-cst-dim">Location</span>
                  <span className="text-cst-ink font-medium text-right">L{selectedAsset.floor} · {selectedAsset.zone.split('·').pop()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-cst-dim">Vendor / Model</span>
                  <span className="text-cst-ink text-right">{selectedAsset.manufacturer}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-cst-dim">Protocol</span>
                  <span className="font-mono text-[10px] text-cst-tealSoft">{selectedAsset.protocol}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-cst-dim">Firmware</span>
                  <span className="font-mono text-[10px] text-cst-ink">{selectedAsset.firmware}</span>
                </div>
                {selectedAsset.is_life_safety && (
                  <div className="p-2 rounded bg-sky-500/10 border border-sky-500/30 text-[10px] text-sky-300 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" /> EN54 Life-Safety · Hardwired Read-Only
                  </div>
                )}
              </div>

              <button
                onClick={() => loadBlastRadius(selectedAsset.id)}
                className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-orange-500/20 border border-orange-500/45 text-orange-200 hover:bg-orange-500/30 inline-flex items-center justify-center gap-1.5 transition"
              >
                <GitBranch className="w-3.5 h-3.5" /> Show 3D Blast Radius
              </button>

              {blastIds && blastIds.root === selectedAsset.id && (
                <div className="cst-elev p-2.5 text-[10.5px] space-y-1">
                  <div className="font-mono text-orange-300 font-semibold">
                    Downstream Impact ({blastIds.downstream.length}):
                  </div>
                  <div className="text-cst-muted font-mono">
                    {blastIds.downstream.length > 0 ? blastIds.downstream.join(', ') : 'None (leaf node)'}
                  </div>
                  <div className="font-mono text-sky-300 font-semibold pt-1">
                    Upstream Power / Net ({blastIds.upstream.length}):
                  </div>
                  <div className="text-cst-muted font-mono">
                    {blastIds.upstream.length > 0 ? blastIds.upstream.join(', ') : 'Primary root'}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quick Asset Picker Chips */}
          <div className="pt-2 border-t border-cst-border">
            <div className="text-[10px] font-mono uppercase text-cst-dim mb-1.5">Quick Focus Node</div>
            <div className="flex flex-wrap gap-1">
              {['AST-CHILLER-02', 'AST-UPS-01', 'AST-SW-CORE1', 'AST-DOOR-B3', 'AST-FIRE-EN54'].map((id) => (
                <button
                  key={id}
                  onClick={() => {
                    setSelectedId(id)
                    loadBlastRadius(id)
                  }}
                  className={`text-[9.5px] font-mono px-1.5 py-0.5 rounded border ${
                    selectedId === id
                      ? 'bg-cst-teal/20 border-cst-teal text-cst-tealSoft'
                      : 'bg-cst-base border-cst-border text-cst-muted hover:text-white'
                  }`}
                >
                  {id.replace('AST-', '')}
                </button>
              ))}
            </div>
            <button
              onClick={() => onNavigate('predictive')}
              className="mt-2.5 w-full text-[11px] text-cst-tealSoft hover:underline inline-flex items-center justify-center gap-1"
            >
              Inspect Predictive RUL Curves <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
