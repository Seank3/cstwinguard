import React, { useEffect, useRef } from 'react'

interface Props {
  camId: string
  label: string
  mode: 'thermal' | 'ir' | 'optical'
  alertActive?: boolean
  latencyMs?: number
  compact?: boolean
}

/**
 * Procedural HTML5 Canvas simulated WebRTC edge-proxied camera feed.
 * Renders architectural perspective geometry, subtle scanlines, ONVIF Profile M detection boxes,
 * and live millisecond timestamp — zero external media network dependency.
 */
export const SyntheticCamera: React.FC<Props> = ({
  camId,
  label,
  mode,
  alertActive = false,
  latencyMs = 178,
  compact = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let t = Math.random() * 100

    const draw = () => {
      t += 0.018
      const w = canvas.width
      const h = canvas.height

      // Base feed background
      if (mode === 'thermal') {
        const g = ctx.createLinearGradient(0, 0, 0, h)
        g.addColorStop(0, '#091124')
        g.addColorStop(0.55, '#12213d')
        g.addColorStop(1, '#182b47')
        ctx.fillStyle = g
      } else if (mode === 'ir') {
        const g = ctx.createLinearGradient(0, 0, 0, h)
        g.addColorStop(0, '#090e14')
        g.addColorStop(1, '#141e28')
        ctx.fillStyle = g
      } else {
        const g = ctx.createLinearGradient(0, 0, 0, h)
        g.addColorStop(0, '#0a1420')
        g.addColorStop(1, '#122234')
        ctx.fillStyle = g
      }
      ctx.fillRect(0, 0, w, h)

      // Perspective corridor / perimeter fence lines
      ctx.strokeStyle = mode === 'thermal' ? 'rgba(94, 234, 212, 0.16)' : 'rgba(148, 163, 184, 0.18)'
      ctx.lineWidth = 1
      const vx = w * 0.52
      const vy = h * 0.36
      ctx.beginPath()
      // Horizon
      ctx.moveTo(0, vy)
      ctx.lineTo(w, vy)
      // Perspective rays
      for (const px of [0, w * 0.18, w * 0.36, w * 0.68, w * 0.85, w]) {
        ctx.moveTo(vx, vy)
        ctx.lineTo(px, h)
      }
      // Roof / wall frame
      ctx.moveTo(0, h * 0.08)
      ctx.lineTo(vx - 38, vy - 18)
      ctx.lineTo(vx + 38, vy - 18)
      ctx.lineTo(w, h * 0.08)
      ctx.stroke()

      if (mode === 'thermal') {
        // Fence vertical mesh along left perimeter
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.15)'
        for (let i = 0; i < 10; i++) {
          const x = 14 + i * 16
          ctx.beginPath()
          ctx.moveTo(x, vy - 26 + i * 1.4)
          ctx.lineTo(x, h - 10 - i * 4.2)
          ctx.stroke()
        }
        // Moving warm human silhouette + heat halo
        const px = w * 0.41 + Math.sin(t * 0.8) * 26
        const py = h * 0.54
        const rad = ctx.createRadialGradient(px, py + 4, 2, px, py + 4, 24)
        rad.addColorStop(0, 'rgba(251, 146, 60, 0.92)')
        rad.addColorStop(0.4, 'rgba(239, 68, 68, 0.45)')
        rad.addColorStop(1, 'rgba(239, 68, 68, 0)')
        ctx.fillStyle = rad
        ctx.beginPath()
        ctx.arc(px, py + 4, 24, 0, Math.PI * 2)
        ctx.fill()
        // Torso + head shape
        ctx.fillStyle = '#fde047'
        ctx.beginPath()
        ctx.arc(px, py - 9, 4.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillRect(px - 5.5, py - 3, 11, 20)

        // ONVIF Profile M bounding box
        ctx.strokeStyle = alertActive ? '#ef4444' : '#0ea5a4'
        ctx.lineWidth = 1.4
        ctx.strokeRect(px - 15, py - 19, 30, 44)
        ctx.fillStyle = alertActive ? 'rgba(239,68,68,0.88)' : 'rgba(14,165,164,0.85)'
        ctx.fillRect(px - 15, py - 30, 68, 11)
        ctx.fillStyle = '#ffffff'
        ctx.font = 'bold 7.5px monospace'
        ctx.fillText('PERSON 0.94', px - 12, py - 22)
      } else if (mode === 'ir') {
        // Server racks silhouette
        for (let r = 0; r < 4; r++) {
          const rx = 28 + r * 22
          ctx.fillStyle = 'rgba(30, 46, 71, 0.7)'
          ctx.fillRect(rx, vy - 18 + r * 3, 14, 52 - r * 5)
          // Blinking LED dots
          ctx.fillStyle = (Math.floor(t * 4) + r) % 3 === 0 ? '#10b981' : '#38bdf8'
          ctx.fillRect(rx + 3, vy - 10 + r * 3, 2, 2)
          ctx.fillRect(rx + 7, vy - 2 + r * 3, 2, 2)
        }
        // Subtle green thermal callout on rack
        ctx.strokeStyle = '#f59e0b'
        ctx.lineWidth = 1.1
        ctx.strokeRect(w * 0.62, h * 0.42, 46, 28)
        ctx.fillStyle = 'rgba(245,158,11,0.85)'
        ctx.fillRect(w * 0.62, h * 0.42 - 10, 56, 10)
        ctx.fillStyle = '#0b1220'
        ctx.font = 'bold 7px monospace'
        ctx.fillText('AISLE 25.8°C', w * 0.62 + 2, h * 0.42 - 2.5)
      } else {
        // Chiller / Gate optical outline
        ctx.fillStyle = 'rgba(14, 165, 164, 0.14)'
        ctx.strokeStyle = 'rgba(94, 234, 212, 0.35)'
        ctx.fillRect(w * 0.22, h * 0.44, w * 0.56, 34)
        ctx.strokeRect(w * 0.22, h * 0.44, w * 0.56, 34)
        // Pulsing motion box for lobby visitor
        const vx2 = w * 0.36 + Math.cos(t * 0.55) * 34
        ctx.strokeStyle = '#10b981'
        ctx.lineWidth = 1.2
        ctx.strokeRect(vx2, h * 0.47, 22, 32)
        ctx.fillStyle = 'rgba(16,185,129,0.85)'
        ctx.fillRect(vx2, h * 0.47 - 10, 48, 10)
        ctx.fillStyle = '#062018'
        ctx.font = 'bold 7px monospace'
        ctx.fillText('BLUR · OK', vx2 + 2, h * 0.47 - 2.5)
      }

      // Subtle CRT/scanline overlay
      ctx.fillStyle = 'rgba(0,0,0,0.16)'
      for (let y = 0; y < h; y += 3) {
        ctx.fillRect(0, y, w, 1)
      }

      // Reticle corners
      ctx.strokeStyle = 'rgba(241,245,249,0.28)'
      ctx.lineWidth = 1
      const c = 8
      ctx.beginPath()
      ctx.moveTo(6, 6 + c); ctx.lineTo(6, 6); ctx.lineTo(6 + c, 6)
      ctx.moveTo(w - 6 - c, 6); ctx.lineTo(w - 6, 6); ctx.lineTo(w - 6, 6 + c)
      ctx.moveTo(6, h - 6 - c); ctx.lineTo(6, h - 6); ctx.lineTo(6 + c, h - 6)
      ctx.moveTo(w - 6 - c, h - 6); ctx.lineTo(w - 6, h - 6); ctx.lineTo(w - 6, h - 6 - c)
      ctx.stroke()

      // Live UTC timestamp bar
      const now = new Date().toISOString().replace('T', ' ').slice(0, 21) + 'Z'
      ctx.fillStyle = 'rgba(11,18,32,0.72)'
      ctx.fillRect(0, h - 16, w, 16)
      ctx.fillStyle = '#cbd5e1'
      ctx.font = '8px monospace'
      ctx.fillText(`SIM · ${now}`, 7, h - 5)
      ctx.fillStyle = '#5eead4'
      ctx.textAlign = 'right'
      ctx.fillText(`WebRTC ${latencyMs}ms`, w - 7, h - 5)
      ctx.textAlign = 'left'

      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [mode, alertActive, latencyMs])

  return (
    <div
      className={`relative rounded-lg overflow-hidden border bg-[#070d18] ${
        alertActive ? 'border-red-500/60' : 'border-cst-border'
      }`}
    >
      <div className="absolute top-1.5 left-1.5 right-1.5 z-10 flex items-center justify-between gap-1 pointer-events-none">
        <span className="inline-flex items-center gap-1 text-[8px] font-mono font-semibold px-1.5 py-0.5 rounded bg-black/75 text-slate-100 whitespace-nowrap truncate max-w-[56%]">
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 pulse-dot ${alertActive ? 'bg-red-500' : 'bg-emerald-400'}`} />
          <span className="truncate">{camId}</span>
        </span>
        <span className="text-[7.5px] font-mono px-1.5 py-0.5 rounded bg-black/75 text-slate-300 uppercase whitespace-nowrap shrink-0">
          {mode} · ONVIF
        </span>
      </div>
      <canvas
        ref={canvasRef}
        width={compact ? 260 : 320}
        height={compact ? 118 : 148}
        className="w-full h-full block object-cover"
      />
      <div className="px-2 py-1 text-[10px] text-slate-300 bg-[#0b1322] border-t border-cst-border flex items-center justify-between">
        <span className="truncate">{label}</span>
        <span className="font-mono text-[9px] text-cst-dim">GDPR Blur</span>
      </div>
    </div>
  )
}
