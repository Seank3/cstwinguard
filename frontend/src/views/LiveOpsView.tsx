import React, { useMemo, useState } from 'react'
import {
  CheckSquare,
  Square,
  Lock,
  Flame,
  AlertTriangle,
  Radio,
  CheckCircle2,
  Eye,
  ShieldAlert,
  Box,
  Clock,
  Layers,
} from 'lucide-react'
import { api } from '../api'
import { ActivePersona, Asset, Incident, ViewId } from '../types'
import { SyntheticCamera } from '../components/SyntheticCamera'
import { FourEyesModal } from '../components/FourEyesModal'

interface Props {
  incidents: Incident[]
  assets: Asset[]
  selectedIncId: string | null
  persona: ActivePersona
  onSelectInc: (id: string) => void
  onRefresh: () => Promise<void>
  onToast: (tone: 'ok' | 'warn' | 'crit' | 'info', title: string, detail?: string) => void
  onNavigate: (view: ViewId, incId?: string) => void
}

export const LiveOpsView: React.FC<Props> = ({
  incidents,
  assets,
  selectedIncId,
  persona,
  onSelectInc,
  onRefresh,
  onToast,
  onNavigate,
}) => {
  const [floor, setFloor] = useState<number>(0)
  const [layers, setLayers] = useState({ security: true, hvac: true, power: true, fire: true })
  const [modalCfg, setModalCfg] = useState<{
    open: boolean
    assetId: string
    assetName: string
    command: string
    isLifeSafety?: boolean
  }>({ open: false, assetId: '', assetName: '', command: '' })

  const activeInc = useMemo(
    () => incidents.find((i) => i.id === selectedIncId) || incidents[0] || null,
    [incidents, selectedIncId],
  )

  const doorB3 = assets.find((a) => a.id === 'AST-DOOR-B3')
  const firePanel = assets.find((a) => a.id === 'AST-FIRE-EN54')

  const floorAssets = useMemo(
    () =>
      assets.filter(
        (a) =>
          a.site_id === 'SITE-FRA01' &&
          a.floor === floor &&
          layers[a.domain as keyof typeof layers] !== false,
      ),
    [assets, floor, layers],
  )

  const handleState = async (newState: string) => {
    if (!activeInc) return
    try {
      await api.updateIncidentState(activeInc.id, {
        state: newState,
        actor: persona.name,
        actor_role: persona.role,
      })
      onToast('ok', `${activeInc.id} → ${newState}`, `Sealed in SHA-256 audit log by ${persona.short}`)
      await onRefresh()
    } catch (e: unknown) {
      onToast('crit', 'Update failed', (e as Error).message)
    }
  }

  const handleSopToggle = async (stepId: string, done: boolean) => {
    if (!activeInc) return
    try {
      await api.toggleSopStep(activeInc.id, {
        step_id: stepId,
        done,
        actor: persona.name,
        actor_role: persona.role,
      })
      await onRefresh()
    } catch (e: unknown) {
      onToast('crit', 'SOP update failed', (e as Error).message)
    }
  }

  const mandatoryPending = activeInc
    ? activeInc.sop_steps.filter((s) => s.mandatory && !s.done).length
    : 0

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold tracking-tight text-cst-ink">
            Live Operations Command Centre
          </h1>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft border border-cst-teal/30">
            02 · 24/7 SOC
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
            <Radio className="w-3 h-3" /> HOT PATH &lt;500ms
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('digital-twin')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-cst-borderHi text-cst-ink hover:bg-white/5"
          >
            <Box className="w-3.5 h-3.5 text-cst-tealSoft" /> Switch to 3D Twin
          </button>
          <button
            onClick={() =>
              setModalCfg({
                open: true,
                assetId: firePanel?.id || 'AST-FIRE-EN54',
                assetName: firePanel?.name || 'Primary Fire Alarm Panel (EN54)',
                command: 'Mute / Suppress Fire Loop #4 (Interlock Test)',
                isLifeSafety: true,
              })
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-red-500/15 text-red-300 border border-red-500/35 hover:bg-red-500/25"
          >
            <Flame className="w-3.5 h-3.5" /> Test EN54 Write Block
          </button>
        </div>
      </div>

      {/* 3-Column Aerospace SOC Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* LEFT: Correlated Alarm Queue */}
        <div className="xl:col-span-3 cst-card p-3 flex flex-col max-h-[670px]">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-cst-border">
            <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-cst-ink">
              Correlated Queue ({incidents.length})
            </span>
            <span className="text-[10px] font-mono text-cst-dim">Risk ↓</span>
          </div>
          <div className="space-y-2 overflow-y-auto pr-1 flex-1">
            {incidents.map((inc) => {
              const selected = activeInc?.id === inc.id
              const isP1 = inc.severity === 'P1' && inc.state !== 'RESOLVED'
              return (
                <button
                  key={inc.id}
                  onClick={() => {
                    onSelectInc(inc.id)
                    const matched = assets.find((a) => a.id === inc.asset_id)
                    if (matched && matched.site_id === 'SITE-FRA01') setFloor(matched.floor)
                  }}
                  className={`w-full text-left p-2.5 rounded-lg border transition ${
                    selected
                      ? 'bg-cst-elev border-cst-teal shadow-sm'
                      : isP1
                        ? 'bg-red-950/20 border-red-500/35 hover:border-red-400/60'
                        : 'bg-cst-base/50 border-cst-border hover:border-cst-borderHi'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                          inc.severity === 'P1'
                            ? 'bg-red-500/20 text-red-400'
                            : inc.severity === 'P2'
                              ? 'bg-amber-500/20 text-amber-400'
                              : 'bg-sky-500/20 text-sky-400'
                        }`}
                      >
                        {inc.severity}
                      </span>
                      <span className="font-mono text-[10.5px] text-cst-tealSoft">{inc.id}</span>
                    </span>
                    <span className="text-[10px] font-mono tabular text-cst-muted">
                      {inc.fused_event_count} fused
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-medium text-cst-ink line-clamp-2 leading-snug">
                    {inc.title}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-cst-dim">
                    <span className="truncate pr-2">{inc.site_id}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded ${
                        inc.state === 'RESOLVED'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : inc.state === 'OPEN'
                            ? 'bg-red-500/15 text-red-300'
                            : 'bg-sky-500/15 text-sky-300'
                      }`}
                    >
                      {inc.state}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* CENTRE: Interactive 2D CAD Floor Plan + 3 Live WebRTC Canvas Camera Tiles */}
        <div className="xl:col-span-6 space-y-3">
          <div className="cst-card p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-cst-tealSoft" />
                <span className="text-[11px] font-mono font-semibold uppercase text-cst-ink">
                  FRA-01 Interactive 2D Floor Plan
                </span>
                <div className="flex rounded-md overflow-hidden border border-cst-border ml-2">
                  {[
                    { f: 0, lbl: 'L0 Ground' },
                    { f: 1, lbl: 'L1 Data Hall' },
                    { f: 2, lbl: 'L2 Roof Mech' },
                  ].map((item) => (
                    <button
                      key={item.f}
                      onClick={() => setFloor(item.f)}
                      className={`px-2 py-0.5 text-[10px] font-mono transition ${
                        floor === item.f
                          ? 'bg-cst-teal text-[#06131a] font-bold'
                          : 'bg-cst-base text-cst-muted hover:text-white'
                      }`}
                    >
                      {item.lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1">
                {(['security', 'hvac', 'power', 'fire'] as const).map((dom) => (
                  <button
                    key={dom}
                    onClick={() => setLayers((prev) => ({ ...prev, [dom]: !prev[dom] }))}
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono uppercase border transition ${
                      layers[dom]
                        ? 'bg-cst-elev border-cst-teal/50 text-cst-tealSoft'
                        : 'bg-cst-base border-cst-border text-cst-dim opacity-55'
                    }`}
                  >
                    {dom}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg bg-[#080f1d] border border-cst-border overflow-hidden">
              <svg viewBox="0 0 600 285" className="w-full h-auto block">
                {/* Architectural CAD grid */}
                {Array.from({ length: 12 }).map((_, i) => (
                  <line key={`gx-${i}`} x1={i * 50} y1="0" x2={i * 50} y2="285" stroke="#132138" strokeWidth="0.7" />
                ))}
                {Array.from({ length: 6 }).map((_, i) => (
                  <line key={`gy-${i}`} x1="0" y1={i * 50} x2="600" y2={i * 50} stroke="#132138" strokeWidth="0.7" />
                ))}

                {/* Perimeter Fence Line */}
                <rect
                  x="28"
                  y="22"
                  width="544"
                  height="240"
                  rx="4"
                  fill="none"
                  stroke={floor === 0 ? '#EF4444' : '#2B4266'}
                  strokeOpacity={floor === 0 ? 0.5 : 0.7}
                  strokeWidth="1.2"
                  strokeDasharray="6,4"
                />

                {/* Building Shell */}
                <rect x="70" y="48" width="460" height="186" rx="2" fill="#0f1b2f" stroke="#38BDF8" strokeOpacity="0.45" strokeWidth="1.5" />

                {floor === 0 && (
                  <>
                    <rect x="70" y="48" width="160" height="186" fill="#132238" stroke="#1e3a5f" />
                    <rect x="230" y="48" width="160" height="186" fill="#0e192b" stroke="#1e3a5f" />
                    <rect x="390" y="48" width="140" height="94" fill="#132238" stroke="#1e3a5f" />
                    <rect x="390" y="142" width="140" height="92" fill="#141e30" stroke="#1e3a5f" />
                    {/* Gate B3 alert zone */}
                    <rect
                      x="30"
                      y="175"
                      width="108"
                      height="82"
                      fill={doorB3?.locked_state === 'LOCKDOWN_FAILSAFE' ? '#F59E0B' : '#EF4444'}
                      fillOpacity="0.14"
                      stroke={doorB3?.locked_state === 'LOCKDOWN_FAILSAFE' ? '#F59E0B' : '#EF4444'}
                      strokeDasharray="4,2"
                    />
                    <text x="84" y="250" textAnchor="middle" fill="#FCA5A5" fontSize="8.5" fontFamily="monospace" fontWeight="bold">
                      {doorB3?.locked_state === 'LOCKDOWN_FAILSAFE' ? 'ZONE B · LOCKDOWN' : 'ZONE B · GATE B3'}
                    </text>
                    <text x="150" y="68" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">WEST APRON</text>
                    <text x="310" y="68" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">ZONE A · MAIN ATRIUM</text>
                    <text x="460" y="130" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">ELEC VAULT C</text>
                    <text x="460" y="162" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">FIRE CMD ROOM</text>
                    {/* Camera FOV cone */}
                    <polygon points="118,225 42,188 58,255" fill="#0EA5A4" fillOpacity="0.18" />
                  </>
                )}

                {floor === 1 && (
                  <>
                    <rect x="70" y="48" width="185" height="186" fill="#132238" stroke="#1e3a5f" />
                    <rect x="255" y="48" width="275" height="186" fill="#182338" stroke="#1e3a5f" />
                    <rect x="330" y="88" width="160" height="90" fill="#F59E0B" fillOpacity="0.12" stroke="#F59E0B" strokeDasharray="3,2" />
                    <text x="162" y="68" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">WEST BIO-LAB WING</text>
                    <text x="392" y="68" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">DATA HALL 1 (COLD AISLE 25.8°C)</text>
                  </>
                )}

                {floor === 2 && (
                  <>
                    <rect x="70" y="48" width="220" height="186" fill="#101d32" stroke="#1e3a5f" />
                    <rect x="290" y="48" width="240" height="186" fill="#152236" stroke="#1e3a5f" />
                    <circle cx="408" cy="112" r="44" fill="#EF4444" fillOpacity="0.14" stroke="#EF4444" strokeDasharray="4,2" />
                    <text x="180" y="68" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">ROOF DECK · AHU / C-UAS</text>
                    <text x="410" y="68" textAnchor="middle" fill="#64748B" fontSize="8.5" fontFamily="monospace">MECH PENTHOUSE · CHILLERS</text>
                  </>
                )}

                {/* Live Asset Pins */}
                {floorAssets.map((a) => {
                  const sx = 300 + a.pos_x * 46
                  const sy = 142 + a.pos_z * 26
                  const col =
                    a.status === 'CRITICAL'
                      ? '#EF4444'
                      : a.status === 'WARNING'
                        ? '#F59E0B'
                        : a.is_life_safety
                          ? '#38BDF8'
                          : '#10B981'
                  const isSelected = activeInc?.asset_id === a.id
                  return (
                    <g key={a.id}>
                      {(a.status === 'CRITICAL' || isSelected) && (
                        <circle cx={sx} cy={sy} r="17" fill={col} fillOpacity="0.22" stroke={col} strokeWidth="0.9" />
                      )}
                      {a.is_life_safety ? (
                        <polygon points={`${sx},${sy-8} ${sx+8},${sy+6} ${sx-8},${sy+6}`} fill={col} stroke="#0B1220" strokeWidth="1.4" />
                      ) : a.domain === 'hvac' ? (
                        <rect x={sx - 6} y={sy - 6} width="12" height="12" rx="2" fill={col} stroke="#0B1220" strokeWidth="1.4" />
                      ) : (
                        <circle cx={sx} cy={sy} r="6.5" fill={col} stroke="#0B1220" strokeWidth="1.4" />
                      )}
                      <text
                        x={sx}
                        y={sy - 10}
                        textAnchor="middle"
                        fill="#E2E8F0"
                        fontSize="7.5"
                        fontFamily="monospace"
                        fontWeight="bold"
                      >
                        {a.tag.split('/').pop()}
                      </text>
                    </g>
                  )
                })}
              </svg>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-cst-dim">
              <span>Shape + Color dual-encoded (WCAG 2.1 AA): ● Security/Power · ■ HVAC · ▲ EN54 RO</span>
              <span>{floorAssets.length} active sensors shown</span>
            </div>
          </div>

          {/* 3 Live Procedural WebRTC CCTV Tiles */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <SyntheticCamera
              camId="CAM-B3-EXT"
              label="Side Gate B3 Thermal PTZ"
              mode="thermal"
              alertActive={activeInc?.severity === 'P1'}
              latencyMs={168}
              compact
            />
            <SyntheticCamera
              camId="CAM-L1-DH1"
              label="Data Hall 1 Cold Aisle"
              mode="ir"
              alertActive={false}
              latencyMs={184}
              compact
            />
            <SyntheticCamera
              camId="CAM-L0-MAIN"
              label="Main Atrium Turnstiles"
              mode="optical"
              alertActive={false}
              latencyMs={152}
              compact
            />
          </div>
        </div>

        {/* RIGHT: Dynamic Guided SOP & Physical Action Controls */}
        <div className="xl:col-span-3 cst-card p-3 flex flex-col justify-between max-h-[670px] overflow-y-auto">
          {activeInc ? (
            <div className="space-y-3">
              <div className="pb-2 border-b border-cst-border">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-cst-tealSoft">{activeInc.sop_id}</span>
                  <span className="text-[10px] font-mono text-cst-muted inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Risk {activeInc.risk_score}/100
                  </span>
                </div>
                <div className="text-xs font-semibold text-cst-ink mt-1 leading-snug">
                  {activeInc.title}
                </div>
                <div className="text-[10.5px] text-cst-dim mt-0.5">{activeInc.zone}</div>
              </div>

              {/* AI-Assisted Summary Card */}
              <div className="p-2.5 rounded-lg bg-sky-500/10 border border-sky-500/25 text-[11px] leading-relaxed">
                <div className="flex items-center justify-between text-[9.5px] font-mono font-bold text-sky-300 uppercase mb-1">
                  <span>AI-Assisted Triage · Verify</span>
                  <span>Conf {Math.round(activeInc.ai_confidence * 100)}%</span>
                </div>
                <p className="text-cst-ink/90">{activeInc.ai_summary}</p>
              </div>

              {/* Dynamic SOP Checklist */}
              <div>
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-cst-muted mb-1.5">
                  <span>Guided SOP Steps</span>
                  <span>
                    {activeInc.sop_steps.filter((s) => s.done).length}/{activeInc.sop_steps.length} done
                  </span>
                </div>
                <div className="space-y-1.5">
                  {activeInc.sop_steps.map((st) => (
                    <button
                      key={st.id}
                      onClick={() => handleSopToggle(st.id, !st.done)}
                      className={`w-full text-left flex items-start gap-2 p-2 rounded-md border text-[11px] transition ${
                        st.done
                          ? 'bg-emerald-500/10 border-emerald-500/25 text-cst-muted line-through'
                          : 'bg-cst-base/70 border-cst-border hover:border-cst-borderHi text-cst-ink'
                      }`}
                    >
                      {st.done ? (
                        <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-cst-dim shrink-0 mt-0.5" />
                      )}
                      <span className="leading-snug">
                        {st.text}
                        {st.mandatory && !st.done && (
                          <span className="ml-1 text-[9px] font-mono text-amber-400 no-underline">REQ</span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Tier 3 Physical Action Section */}
              <div className="pt-2 border-t border-cst-border space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-amber-400 flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3" /> Tier 3 · Requires 4-Eyes FIDO2
                </div>
                <button
                  onClick={() =>
                    setModalCfg({
                      open: true,
                      assetId: 'AST-DOOR-B3',
                      assetName: 'Side Gate B3 Access Reader (Zone B)',
                      command:
                        doorB3?.locked_state === 'LOCKDOWN_FAILSAFE'
                          ? 'Restore Zone B Gate B3 to Normal Secured'
                          : 'Lockdown Zone B Perimeter Gate B3',
                      isLifeSafety: false,
                    })
                  }
                  className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-amber-600/90 hover:bg-amber-500 keep-white flex items-center justify-center gap-1.5 transition"
                >
                  <Lock className="w-3.5 h-3.5" />
                  {doorB3?.locked_state === 'LOCKDOWN_FAILSAFE'
                    ? 'Restore Zone B (4-Eyes FIDO2)'
                    : 'Lockdown Zone B (4-Eyes FIDO2)'}
                </button>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => handleState('ACKED')}
                    disabled={activeInc.state === 'ACKED'}
                    className="py-1.5 rounded-md text-[11px] font-semibold bg-cst-elev border border-cst-borderHi text-cst-ink hover:bg-white/10 disabled:opacity-40"
                  >
                    Acknowledge
                  </button>
                  <button
                    onClick={() => handleState('INVESTIGATING')}
                    disabled={activeInc.state === 'INVESTIGATING'}
                    className="py-1.5 rounded-md text-[11px] font-semibold bg-sky-500/20 border border-sky-500/40 text-sky-300 hover:bg-sky-500/30 disabled:opacity-40"
                  >
                    Investigate
                  </button>
                </div>

                <button
                  onClick={() => {
                    if (mandatoryPending > 0) {
                      onToast(
                        'warn',
                        'Mandatory SOP Steps Pending',
                        `Complete ${mandatoryPending} required checklist item(s) before closing ${activeInc.id}.`,
                      )
                      return
                    }
                    handleState('RESOLVED')
                  }}
                  className="w-full py-1.5 rounded-md text-[11px] font-semibold bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 inline-flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Resolve Case {mandatoryPending > 0 ? `(${mandatoryPending} req left)` : ''}
                </button>

                <button
                  onClick={() => onNavigate('incidents', activeInc.id)}
                  className="w-full py-1 text-[11px] text-cst-tealSoft hover:underline inline-flex items-center justify-center gap-1"
                >
                  <Eye className="w-3 h-3" /> Open Evidence Vault &amp; KRITIS Timer
                </button>
              </div>
            </div>
          ) : (
            <div className="text-xs text-cst-muted p-6 text-center">No active incidents.</div>
          )}
        </div>
      </div>

      <FourEyesModal
        open={modalCfg.open}
        assetId={modalCfg.assetId}
        assetName={modalCfg.assetName}
        command={modalCfg.command}
        isLifeSafety={modalCfg.isLifeSafety}
        incidentId={activeInc?.id}
        persona={persona}
        onClose={() => setModalCfg((p) => ({ ...p, open: false }))}
        onExecuted={async (msg, blocked) => {
          onToast(blocked ? 'crit' : 'ok', blocked ? 'EN54 Interlock Enforced' : '4-Eyes Command Logged', msg)
          await onRefresh()
        }}
      />
    </div>
  )
}
