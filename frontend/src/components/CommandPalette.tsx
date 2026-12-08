import React, { useEffect, useState } from 'react'
import { Search, ArrowRight, Zap, ShieldCheck, Box, Terminal } from 'lucide-react'
import { Incident, ViewId } from '../types'

interface NavItem {
  id: ViewId
  num: string
  label: string
  group: string
}

interface Props {
  open: boolean
  navItems: NavItem[]
  incidents: Incident[]
  onClose: () => void
  onNavigate: (view: ViewId, incId?: string) => void
  onTriggerStorm: () => void
}

export const CommandPalette: React.FC<Props> = ({
  open,
  navItems,
  incidents,
  onClose,
  onNavigate,
  onTriggerStorm,
}) => {
  const [q, setQ] = useState('')

  useEffect(() => {
    if (open) setQ('')
  }, [open])

  if (!open) return null

  const ql = q.toLowerCase().trim()
  const matchedViews = navItems.filter(
    (v) => !ql || v.label.toLowerCase().includes(ql) || v.num.includes(ql) || v.group.toLowerCase().includes(ql),
  )
  const matchedIncs = incidents
    .filter((i) => !ql || i.id.toLowerCase().includes(ql) || i.title.toLowerCase().includes(ql) || i.zone.toLowerCase().includes(ql))
    .slice(0, 4)

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl cst-card border border-cst-borderHi shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-cst-border bg-cst-elev">
          <Search className="w-4 h-4 text-cst-tealSoft" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Jump to interface (01–12), incident ID, or run simulation…"
            className="flex-1 bg-transparent text-sm text-cst-ink placeholder:text-cst-dim focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cst-base border border-cst-border text-cst-muted">
            ESC
          </kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-3">
          {!ql && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-cst-dim">
                Quick Demo Actions
              </div>
              <button
                onClick={() => {
                  onClose()
                  onTriggerStorm()
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-md text-xs hover:bg-cst-teal/15 text-left transition"
              >
                <span className="flex items-center gap-2 text-amber-300 font-medium">
                  <Zap className="w-3.5 h-3.5" /> Simulate Cross-Domain Alarm Storm (12–16 events → 1 P1)
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-cst-dim" />
              </button>
              <button
                onClick={() => {
                  onClose()
                  onNavigate('digital-twin')
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-md text-xs hover:bg-cst-teal/15 text-left transition"
              >
                <span className="flex items-center gap-2 text-cst-tealSoft font-medium">
                  <Box className="w-3.5 h-3.5" /> Launch Interactive 3D Digital Twin (Three.js WebGL2)
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-cst-dim" />
              </button>
              <button
                onClick={() => {
                  onClose()
                  onNavigate('ai-intel')
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-md text-xs hover:bg-cst-teal/15 text-left transition"
              >
                <span className="flex items-center gap-2 text-sky-300 font-medium">
                  <Terminal className="w-3.5 h-3.5" /> Open Sovereign RAG Copilot &amp; Injection Firewall
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-cst-dim" />
              </button>
            </div>
          )}

          {matchedViews.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-cst-dim">
                Interfaces ({matchedViews.length})
              </div>
              <div className="grid grid-cols-2 gap-1">
                {matchedViews.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => {
                      onClose()
                      onNavigate(v.id)
                    }}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs hover:bg-white/5 text-left"
                  >
                    <span>
                      <span className="font-mono text-cst-tealSoft mr-1.5">{v.num}</span>
                      <span className="text-cst-ink font-medium">{v.label}</span>
                    </span>
                    <span className="text-[10px] text-cst-dim">{v.group}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {matchedIncs.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-cst-dim">
                Correlated Incidents
              </div>
              {matchedIncs.map((inc) => (
                <button
                  key={inc.id}
                  onClick={() => {
                    onClose()
                    onNavigate('incidents', inc.id)
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs hover:bg-white/5 text-left"
                >
                  <span className="truncate pr-3">
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded mr-2 ${
                        inc.severity === 'P1'
                          ? 'bg-red-500/20 text-red-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {inc.severity}
                    </span>
                    <span className="font-mono text-cst-muted mr-1.5">{inc.id}</span>
                    <span className="text-cst-ink">{inc.title}</span>
                  </span>
                  <ShieldCheck className="w-3.5 h-3.5 text-cst-dim shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
