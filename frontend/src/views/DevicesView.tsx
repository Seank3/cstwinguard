import React, { useMemo, useState } from 'react'
import { Search, ShieldAlert, Check, Flame, Lock, AlertTriangle } from 'lucide-react'
import { api } from '../api'
import { ActivePersona, Asset, TelemetryTick } from '../types'
import { FourEyesModal } from '../components/FourEyesModal'

interface Props {
  assets: Asset[]
  tick: TelemetryTick | null
  persona: ActivePersona
  onRefresh: () => Promise<void>
  onToast: (tone: 'ok' | 'warn' | 'crit' | 'info', title: string, detail?: string) => void
}

const BRICK_OPTIONS = [
  'brick:Access_Reader',
  'brick:Intrusion_Sensor',
  'brick:Security_Camera',
  'brick:Fire_Control_Panel',
  'brick:Smoke_Detector',
  'brick:Chiller',
  'brick:AHU',
  'brick:Zone_Air_Temperature_Sensor',
  'brick:UPS',
  'brick:Electrical_Meter',
  'brick:Network_Switch',
  'brick:RF_Sensor',
]

export const DevicesView: React.FC<Props> = ({ assets, tick, persona, onRefresh, onToast }) => {
  const [search, setSearch] = useState('')
  const [domain, setDomain] = useState('ALL')
  const [onlyFlagged, setOnlyFlagged] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editBrick, setEditBrick] = useState('')
  const [cmdTarget, setCmdTarget] = useState<Asset | null>(null)

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    return assets.filter((a) => {
      if (domain !== 'ALL' && a.domain !== domain) return false
      if (onlyFlagged && !a.cve_flag && a.ndaa_compliant && a.status === 'ONLINE') return false
      if (!q) return true
      return (
        a.name.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        a.tag.toLowerCase().includes(q) ||
        a.brick_class.toLowerCase().includes(q) ||
        a.manufacturer.toLowerCase().includes(q)
      )
    })
  }, [assets, search, domain, onlyFlagged])

  const saveBrick = async (id: string) => {
    try {
      await api.updateBrickTag(id, editBrick, persona.name)
      setEditingId(null)
      onToast('ok', `Brick Class Verified: ${id}`, `Mapped to ${editBrick} (100% confidence)`)
      await onRefresh()
    } catch (e: unknown) {
      onToast('crit', 'Update failed', (e as Error).message)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Device &amp; Infrastructure Registry
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft border border-cst-teal/30">
              06 · BRICK v1.4 ONTOLOGY
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Canonical cross-vendor inventory with AI semantic tagging, firmware CVE radar, NDAA §889 flags &amp; EN54 locks
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono">
          <span className="px-2.5 py-1 rounded bg-cst-panel border border-cst-border text-cst-muted">
            {filtered.length} / {assets.length} devices
          </span>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="cst-card p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[210px]">
          <Search className="w-3.5 h-3.5 text-cst-dim absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by ID, tag, vendor, or Brick ontology class…"
            className="w-full pl-8 pr-3 py-1.5 rounded-md bg-cst-base border border-cst-border text-xs text-cst-ink focus:outline-none focus:border-cst-teal"
          />
        </div>
        <div className="flex items-center gap-1">
          {['ALL', 'security', 'hvac', 'power', 'fire'].map((d) => (
            <button
              key={d}
              onClick={() => setDomain(d)}
              className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono uppercase border ${
                domain === d
                  ? 'bg-cst-teal text-[#06131a] border-cst-teal font-bold'
                  : 'bg-cst-base border-cst-border text-cst-muted hover:text-white'
              }`}
            >
              {d}
            </button>
          ))}
        </div>
        <button
          onClick={() => setOnlyFlagged((v) => !v)}
          className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono border inline-flex items-center gap-1 ${
            onlyFlagged
              ? 'bg-amber-500/20 border-amber-500/45 text-amber-300'
              : 'bg-cst-base border-cst-border text-cst-muted'
          }`}
        >
          <AlertTriangle className="w-3 h-3" /> Flagged / CVE Only
        </button>
      </div>

      {/* Table */}
      <div className="cst-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-cst-elev text-[10px] font-mono uppercase text-cst-dim border-b border-cst-border">
              <tr>
                <th className="text-left px-3 py-2.5">Status</th>
                <th className="text-left px-3 py-2.5">Asset / Vendor</th>
                <th className="text-left px-3 py-2.5">Brick Ontology (Conf.)</th>
                <th className="text-left px-3 py-2.5">Protocol</th>
                <th className="text-left px-3 py-2.5">Live Metric</th>
                <th className="text-left px-3 py-2.5">FW / CVE / NDAA</th>
                <th className="text-right px-3 py-2.5">Action / Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cst-border/70">
              {filtered.map((a) => {
                const liveV = tick?.metrics?.[a.id] !== undefined ? tick.metrics[a.id] : a.metric_value
                return (
                  <tr key={a.id} className="hover:bg-white/[0.025]">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                          a.status === 'CRITICAL'
                            ? 'bg-red-500/20 text-red-400'
                            : a.status === 'WARNING'
                              ? 'bg-amber-500/20 text-amber-400'
                              : 'bg-emerald-500/15 text-emerald-400'
                        }`}
                      >
                        {a.status}
                      </span>
                      <div className="text-[9.5px] font-mono text-cst-dim mt-0.5">{a.site_id}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-cst-ink">{a.name}</div>
                      <div className="text-[10px] font-mono text-cst-dim">
                        {a.tag} · {a.manufacturer} {a.model}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {editingId === a.id ? (
                        <div className="flex items-center gap-1">
                          <select
                            value={editBrick}
                            onChange={(e) => setEditBrick(e.target.value)}
                            className="px-1.5 py-1 rounded bg-cst-base border border-cst-teal font-mono text-[10px] text-cst-ink"
                          >
                            {BRICK_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                          <button
                            onClick={() => saveBrick(a.id)}
                            className="p-1 rounded bg-cst-teal text-[#06131a]"
                            title="Verify tag"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => {
                            setEditingId(a.id)
                            setEditBrick(a.brick_class)
                          }}
                          className="text-left group"
                          title="Click to remap / verify Brick tag"
                        >
                          <div className="font-mono text-[10.5px] text-cst-tealSoft group-hover:underline">
                            {a.brick_class}
                          </div>
                          <div className="text-[9.5px] font-mono text-cst-dim">
                            {Math.round(a.brick_confidence * 100)}% {a.brick_confidence >= 0.999 ? '✓ Verified' : 'AI Mapped'}
                          </div>
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[10px] text-cst-muted whitespace-nowrap">
                      {a.protocol}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular whitespace-nowrap">
                      <span className="font-bold text-cst-ink">{liveV}</span>{' '}
                      <span className="text-[10px] text-cst-dim">{a.metric_unit}</span>
                      <div className="text-[9.5px] text-cst-dim font-sans">{a.metric_label}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono text-[10px] text-cst-ink">{a.firmware}</div>
                      <div className="flex items-center gap-1 mt-0.5">
                        {a.cve_flag ? (
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">
                            {a.cve_flag}
                          </span>
                        ) : (
                          <span className="text-[9px] font-mono text-emerald-400">0 CVEs</span>
                        )}
                        {!a.ndaa_compliant && (
                          <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-amber-500/20 text-amber-300">
                            NON-NDAA
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {a.is_life_safety ? (
                        <button
                          onClick={() => setCmdTarget(a)}
                          className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-1 rounded bg-sky-500/15 border border-sky-500/35 text-sky-300 hover:bg-red-500/20 hover:border-red-500/40 hover:text-red-300 transition"
                        >
                          <Flame className="w-3 h-3" /> EN54 RO (Test)
                        </button>
                      ) : a.brick_class === 'brick:Access_Reader' ? (
                        <button
                          onClick={() => setCmdTarget(a)}
                          className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-1 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 hover:bg-amber-500/25"
                        >
                          <Lock className="w-3 h-3" /> {a.locked_state === 'LOCKDOWN_FAILSAFE' ? 'Restore' : '4-Eyes Lock'}
                        </button>
                      ) : (
                        <span className="text-[10px] font-mono text-cst-dim inline-flex items-center gap-1">
                          <ShieldAlert className="w-3 h-3 opacity-50" /> Health {a.health_score}%
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {cmdTarget && (
        <FourEyesModal
          open={!!cmdTarget}
          assetId={cmdTarget.id}
          assetName={cmdTarget.name}
          command={
            cmdTarget.is_life_safety
              ? `Suppress ${cmdTarget.tag} Alarm Loop`
              : cmdTarget.locked_state === 'LOCKDOWN_FAILSAFE'
                ? `Restore ${cmdTarget.tag} to Normal`
                : `Lockdown ${cmdTarget.tag}`
          }
          isLifeSafety={cmdTarget.is_life_safety}
          persona={persona}
          onClose={() => setCmdTarget(null)}
          onExecuted={async (msg, blocked) => {
            onToast(blocked ? 'crit' : 'ok', blocked ? 'EN54 Interlock Blocked' : 'Command Executed', msg)
            await onRefresh()
          }}
        />
      )}
    </div>
  )
}
