import React, { useEffect, useState } from 'react'
import { Play, ShieldCheck, CheckCircle2, AlertTriangle, Clock, Plus, Lock } from 'lucide-react'
import { api } from '../api'
import { ActivePersona, Workflow, WorkflowNode } from '../types'

interface Props {
  persona: ActivePersona
  onToast: (tone: 'ok' | 'warn' | 'crit' | 'info', title: string, detail?: string) => void
}

interface TraceStep {
  node_id: string
  title: string
  tier: number
  duration_ms: number
  cumulative_ms: number
  status: string
  detail: string
}

const NODE_COLORS: Record<WorkflowNode['type'], { bg: string; border: string; label: string }> = {
  trigger: { bg: '#0f2438', border: '#38BDF8', label: 'TRIGGER' },
  ai: { bg: '#1e1638', border: '#A78BFA', label: 'AI / ML' },
  action: { bg: '#0c2627', border: '#0EA5A4', label: 'ACTION' },
  notify: { bg: '#0e2920', border: '#10B981', label: 'NOTIFY' },
  approval: { bg: '#2e1f08', border: '#F59E0B', label: '4-EYES GATE' },
  command: { bg: '#301218', border: '#EF4444', label: 'TIER 3 CMD' },
}

export const WorkflowsView: React.FC<Props> = ({ persona, onToast }) => {
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const [selectedId, setSelectedId] = useState<string>('WF-SEC-104')
  const [nodes, setNodes] = useState<WorkflowNode[]>([])
  const [approveSim, setApproveSim] = useState(true)
  const [running, setRunning] = useState(false)
  const [trace, setTrace] = useState<TraceStep[]>([])
  const [activeStepIdx, setActiveStepIdx] = useState<number>(-1)
  const [safetyBanner, setSafetyBanner] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)

  const load = async () => {
    const list = await api.getWorkflows()
    setWorkflows(list)
    const curr = list.find((w) => w.id === selectedId) || list[0]
    if (curr) {
      setSelectedId(curr.id)
      setNodes(curr.nodes)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const activeWf = workflows.find((w) => w.id === selectedId) || null

  const selectWf = (wf: Workflow) => {
    setSelectedId(wf.id)
    setNodes(wf.nodes)
    setTrace([])
    setActiveStepIdx(-1)
    setSafetyBanner(null)
  }

  const runDryRun = async () => {
    if (!activeWf || running) return
    setRunning(true)
    setTrace([])
    setActiveStepIdx(-1)
    try {
      const res = await api.dryRunWorkflow(activeWf.id, persona.name, approveSim)
      setSafetyBanner(res.en54_safety_check)
      // Step-by-step animated playback
      for (let i = 0; i < res.trace.length; i++) {
        await new Promise((r) => setTimeout(r, 260))
        setActiveStepIdx(i)
        setTrace((prev) => [...prev, res.trace[i]])
      }
      onToast(
        approveSim ? 'ok' : 'warn',
        `Dry-Run Complete: ${activeWf.id}`,
        approveSim ? 'All nodes passed including 4-Eyes gate (logged to audit)' : 'Timed out safely at 4-Eyes gate; physical lock skipped',
      )
    } catch (e: unknown) {
      onToast('crit', 'Dry-run failed', (e as Error).message)
    } finally {
      setRunning(false)
    }
  }

  const addDraftNode = (kind: 'notify' | 'action') => {
    const newId = `n_custom_${nodes.length + 1}`
    setNodes((prev) => [
      ...prev,
      {
        id: newId,
        x: 560,
        y: kind === 'notify' ? 215 : 22,
        type: kind,
        tier: 1,
        title: kind === 'notify' ? 'Webhook → SIEM' : 'Tag Incident Case',
        sub: 'Draft node (drag me)',
      },
    ])
    onToast('info', 'Draft Node Added', 'Drag any node on the canvas to rearrange your playbook DAG.')
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Automation Workflow Builder (Temporal DAG)
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/35">
              07 · NO-CODE / LOW-CODE
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Drag nodes to arrange · Durable replay state · Mandatory Tier 3 4-Eyes gates &amp; EN54 write validator
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1.5 rounded-md bg-cst-panel border border-cst-border text-cst-muted cursor-pointer">
            <input
              type="checkbox"
              checked={approveSim}
              onChange={(e) => setApproveSim(e.target.checked)}
              className="accent-[#0EA5A4]"
            />
            Simulate 4-Eyes Approved
          </label>
          <button
            onClick={runDryRun}
            disabled={running || !activeWf}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-cst-teal text-[#06131a] hover:bg-cst-tealSoft disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" /> {running ? 'Simulating…' : 'Run Dry-Run Trace'}
          </button>
        </div>
      </div>

      {/* Playbook Tabs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {workflows.map((wf) => (
          <button
            key={wf.id}
            onClick={() => selectWf(wf)}
            className={`text-left p-3 rounded-lg border transition ${
              selectedId === wf.id
                ? 'bg-cst-elev border-cst-teal'
                : 'bg-cst-panel border-cst-border hover:border-cst-borderHi'
            }`}
          >
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="text-cst-tealSoft font-bold">{wf.id} · {wf.version}</span>
              <span className="text-emerald-400 inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" /> EN54 Safe
              </span>
            </div>
            <div className="text-xs font-bold text-cst-ink mt-1">{wf.name}</div>
            <div className="text-[10.5px] text-cst-dim mt-1 flex justify-between font-mono">
              <span>Max Tier {wf.max_tier}</span>
              <span>{wf.runs_30d} runs / 30d</span>
            </div>
          </button>
        ))}
      </div>

      {activeWf && (
        <div className="cst-card overflow-hidden">
          {/* Canvas toolbar */}
          <div className="px-4 py-2 bg-cst-elev border-b border-cst-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="font-mono text-[10.5px] text-cst-muted truncate">
              <span className="text-cst-tealSoft font-semibold">RULE:</span> {activeWf.trigger_summary}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => addDraftNode('notify')}
                className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-cst-borderHi hover:bg-white/5 text-cst-ink"
              >
                <Plus className="w-3 h-3" /> Webhook Node
              </button>
              <button
                onClick={() => addDraftNode('action')}
                className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-cst-borderHi hover:bg-white/5 text-cst-ink"
              >
                <Plus className="w-3 h-3" /> Action Node
              </button>
              <button
                onClick={() =>
                  onToast(
                    'crit',
                    'EN54 Validator Blocked Node',
                    'Adding a write command targeting brick:Fire_Control_Panel is disabled by platform safety rules.',
                  )
                }
                className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-red-500/40 bg-red-500/10 text-red-300"
              >
                <Lock className="w-3 h-3" /> Add Fire-Write (Blocked)
              </button>
            </div>
          </div>

          {/* Interactive Draggable SVG Dot-Grid DAG Canvas */}
          <div className="bg-[#070d19] overflow-x-auto select-none">
            <svg
              viewBox="0 0 960 280"
              className="w-full min-w-[760px] h-[280px] block"
              onPointerMove={(e) => {
                if (!draggingId) return
                const svg = e.currentTarget
                const rect = svg.getBoundingClientRect()
                const sx = ((e.clientX - rect.left) / rect.width) * 960
                const sy = ((e.clientY - rect.top) / rect.height) * 280
                setNodes((prev) =>
                  prev.map((n) =>
                    n.id === draggingId
                      ? { ...n, x: Math.max(12, Math.min(790, sx - 76)), y: Math.max(12, Math.min(206, sy - 30)) }
                      : n,
                  ),
                )
              }}
              onPointerUp={() => setDraggingId(null)}
              onPointerLeave={() => setDraggingId(null)}
            >
              <defs>
                <pattern id="dotGrid" width="22" height="22" patternUnits="userSpaceOnUse">
                  <circle cx="2" cy="2" r="1" fill="#1e2e47" />
                </pattern>
                <marker id="wfArr" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                  <polygon points="0 0, 7 3.5, 0 7" fill="#5EEAD4" />
                </marker>
              </defs>
              <rect width="960" height="280" fill="url(#dotGrid)" />

              {/* Edges */}
              {activeWf.edges.map((ed, idx) => {
                const a = nodeById.get(ed.from)
                const b = nodeById.get(ed.to)
                if (!a || !b) return null
                const x1 = a.x + 150
                const y1 = a.y + 30
                const x2 = b.x
                const y2 = b.y + 30
                const mx = (x1 + x2) / 2
                const stepDone = trace.some((t) => t.node_id === ed.to && t.status === 'SIMULATED_PASS')
                return (
                  <g key={idx}>
                    <path
                      d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={stepDone ? '#10B981' : '#38BDF8'}
                      strokeOpacity={stepDone ? 0.95 : 0.45}
                      strokeWidth={stepDone ? 2.4 : 1.5}
                      markerEnd="url(#wfArr)"
                    />
                  </g>
                )
              })}

              {/* Draggable Nodes */}
              {nodes.map((n) => {
                const style = NODE_COLORS[n.type]
                const tr = trace.find((t) => t.node_id === n.id)
                const isRunning = activeStepIdx >= 0 && trace[activeStepIdx]?.node_id === n.id
                const borderCol = tr
                  ? tr.status === 'SIMULATED_PASS'
                    ? '#10B981'
                    : tr.status === 'SAFE_TIMEOUT_HALT'
                      ? '#F59E0B'
                      : '#64748B'
                  : style.border
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x}, ${n.y})`}
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={() => setDraggingId(n.id)}
                  >
                    {isRunning && (
                      <rect x="-4" y="-4" width="158" height="68" rx="10" fill="none" stroke={borderCol} strokeWidth="2" strokeOpacity="0.6" />
                    )}
                    <rect width="150" height="60" rx="7" fill={style.bg} stroke={borderCol} strokeWidth={tr ? 2 : 1.3} />
                    <rect width="150" height="16" rx="7" fill={borderCol} fillOpacity="0.22" />
                    <text x="8" y="11" fill={borderCol} fontSize="7.5" fontWeight="bold" fontFamily="monospace">
                      {style.label} · T{n.tier}
                    </text>
                    {tr && (
                      <text x="142" y="11" textAnchor="end" fill={borderCol} fontSize="7" fontFamily="monospace">
                        {tr.status === 'SIMULATED_PASS' ? '✓ OK' : tr.status === 'SAFE_TIMEOUT_HALT' ? '⏸ HALT' : 'SKIP'}
                      </text>
                    )}
                    <text x="8" y="34" fill="#F8FAFC" fontSize="10" fontWeight="bold">
                      {n.title}
                    </text>
                    <text x="8" y="49" fill="#94A3B8" fontSize="8" fontFamily="monospace">
                      {n.sub}
                    </text>
                  </g>
                )
              })}

              {/* Edge label pills drawn above curves so text never clips */}
              {activeWf.edges.map((ed, idx) => {
                if (!ed.label) return null
                const a = nodeById.get(ed.from)
                const b = nodeById.get(ed.to)
                if (!a || !b) return null
                const x1 = a.x + 150
                const y1 = a.y + 30
                const x2 = b.x
                const y2 = b.y + 30
                const mx = (x1 + x2) / 2
                const my = Math.abs(y2 - y1) < 8 ? y1 - 14 : (y1 + y2) / 2 + (y2 < y1 ? -12 : 16)
                const pw = Math.max(38, ed.label.length * 4.8 + 8)
                return (
                  <g key={`lbl-${idx}`} pointerEvents="none">
                    <rect x={mx - pw / 2} y={my - 8} width={pw} height={13} rx={3} fill="#0B1220" fillOpacity="0.92" stroke="#1E2E47" strokeWidth="0.7" />
                    <text x={mx} y={my + 1} textAnchor="middle" fill="#CBD5E1" fontSize="6.8" fontFamily="monospace">
                      {ed.label}
                    </text>
                  </g>
                )
              })}
            </svg>
          </div>
        </div>
      )}

      {/* Dry-Run Simulator Trace Console */}
      <div className="cst-card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink">
            Dry-Run Trace Output (Sandbox Replay — Zero Real Commands Sent)
          </h2>
          {safetyBanner && (
            <span className="text-[10.5px] font-mono px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
              ✓ {safetyBanner}
            </span>
          )}
        </div>

        {trace.length === 0 ? (
          <div className="cst-elev p-5 text-center text-xs text-cst-dim">
            Click <strong>Run Dry-Run Trace</strong> above to validate execution order, 4-Eyes timeout safety, and latency against a recorded event trace.
          </div>
        ) : (
          <div className="space-y-1.5">
            {trace.map((st, idx) => (
              <div
                key={idx}
                className={`px-3 py-2 rounded-md border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  st.status === 'SIMULATED_PASS'
                    ? 'bg-emerald-950/25 border-emerald-500/30'
                    : st.status === 'SAFE_TIMEOUT_HALT'
                      ? 'bg-amber-950/35 border-amber-500/45'
                      : 'bg-cst-base border-cst-border opacity-70'
                }`}
              >
                <div className="flex items-center gap-2">
                  {st.status === 'SIMULATED_PASS' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  <span className="font-mono text-[10.5px] font-bold text-cst-ink">{st.title}</span>
                  <span className="text-cst-muted text-[11px]">{st.detail}</span>
                </div>
                <span className="font-mono text-[10px] text-cst-dim inline-flex items-center gap-1 tabular">
                  <Clock className="w-3 h-3" /> +{st.duration_ms}ms ({st.cumulative_ms}ms)
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
