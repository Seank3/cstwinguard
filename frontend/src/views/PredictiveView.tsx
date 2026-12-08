import React, { useEffect, useState } from 'react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts'
import { Wrench, Leaf, Euro, CheckCircle2, Activity, Send } from 'lucide-react'
import { api } from '../api'
import { ActivePersona, PredictiveAlert } from '../types'

interface Props {
  persona: ActivePersona
  onToast: (tone: 'ok' | 'warn' | 'crit' | 'info', title: string, detail?: string) => void
}

export const PredictiveView: React.FC<Props> = ({ persona, onToast }) => {
  const [alerts, setAlerts] = useState<PredictiveAlert[]>([])
  const [selectedId, setSelectedId] = useState<string>('PRD-001')
  const [syncing, setSyncing] = useState<string | null>(null)

  const load = async () => {
    const data = await api.getPredictive()
    setAlerts(data)
    if (data.length > 0 && !data.some((a) => a.id === selectedId)) {
      setSelectedId(data[0].id)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const active = alerts.find((a) => a.id === selectedId) || alerts[0] || null
  const totalAvoided = alerts.reduce((s, a) => s + a.avoided_cost_eur, 0)
  const totalCo2 = alerts.reduce((s, a) => s + a.co2_saving_kg_mo, 0)

  const handleSync = async (id: string, sys: 'SAP_PM' | 'SERVICENOW') => {
    setSyncing(id + sys)
    try {
      const res = await api.syncCmms(id, sys, persona.name)
      onToast('ok', `CMMS Work Order Created: ${res.cmms_ticket_id}`, `Synced to ${sys} (simulated) & logged to WORM audit`)
      await load()
    } catch (e: unknown) {
      onToast('crit', 'CMMS sync failed', (e as Error).message)
    } finally {
      setSyncing(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Predictive Maintenance &amp; ESG Energy Intelligence
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/35">
              08 · BRICK FDD + WEIBULL RUL
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            100+ portable cross-vendor fault rules · Survival modeling with P10–P90 uncertainty bands · SHAP explainability
          </p>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="cst-card p-3.5">
          <div className="text-[10.5px] font-mono uppercase text-cst-muted flex justify-between">
            <span>Fleet Health Index</span> <Activity className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="text-2xl font-mono font-bold tabular text-cst-ink mt-1.5">88.4%</div>
          <div className="text-[10.5px] text-cst-dim mt-0.5">Across 6 sites · 65,000 DPs</div>
        </div>
        <div className="cst-card p-3.5">
          <div className="text-[10.5px] font-mono uppercase text-cst-muted flex justify-between">
            <span>At-Risk &lt;30 Days</span> <Wrench className="w-3.5 h-3.5 text-red-400" />
          </div>
          <div className="text-2xl font-mono font-bold tabular text-red-400 mt-1.5">
            {alerts.filter((a) => a.prob_30d >= 40).length} Assets
          </div>
          <div className="text-[10.5px] text-cst-dim mt-0.5">{alerts.length} total open FDD flags</div>
        </div>
        <div className="cst-card p-3.5">
          <div className="text-[10.5px] font-mono uppercase text-cst-muted flex justify-between">
            <span>Avoided Failure Cost</span> <Euro className="w-3.5 h-3.5 text-cst-tealSoft" />
          </div>
          <div className="text-2xl font-mono font-bold tabular text-cst-tealSoft mt-1.5">
            €{totalAvoided.toLocaleString()}
          </div>
          <div className="text-[10.5px] text-cst-dim mt-0.5">Est. if resolved before trip</div>
        </div>
        <div className="cst-card p-3.5">
          <div className="text-[10.5px] font-mono uppercase text-cst-muted flex justify-between">
            <span>CO₂ Reduction Opp.</span> <Leaf className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="text-2xl font-mono font-bold tabular text-emerald-400 mt-1.5">
            {(totalCo2 / 1000).toFixed(2)} t/mo
          </div>
          <div className="text-[10.5px] text-cst-dim mt-0.5">CSRD Scope 1/2 aligned</div>
        </div>
      </div>

      {/* Main Split: Weibull Chart + SHAP Drivers */}
      {active && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          <div className="xl:col-span-7 cst-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
              <div>
                <div className="text-[10px] font-mono text-cst-tealSoft">{active.fault_rule}</div>
                <h2 className="text-sm font-bold text-cst-ink mt-0.5">
                  Weibull Failure Probability — {active.asset_name}
                </h2>
                <p className="text-[11px] text-cst-dim">
                  Shaded band shows P10–P90 confidence interval (estimates, never absolute certainties)
                </p>
              </div>
              <div className="text-right font-mono">
                <div className="text-xs font-bold text-amber-300">P50 RUL: ~{active.rul_p50_days} days</div>
                <div className="text-[10px] text-cst-dim">
                  Band: {active.rul_p10_days}d – {active.rul_p90_days}d
                </div>
              </div>
            </div>

            <div className="h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={active.weibull_curve} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2E47" vertical={false} />
                  <XAxis
                    dataKey="day"
                    tickFormatter={(v) => `+${v}d`}
                    tick={{ fill: '#64748B', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: '#64748B', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(v: unknown) => `${v}%`}
                    labelFormatter={(l) => `Horizon: +${l} days`}
                    contentStyle={{ background: '#0B1220', border: '1px solid #2B4266', borderRadius: 8, fontSize: 11 }}
                  />
                  <Area type="monotone" dataKey="p90" stroke="none" fill="#EF4444" fillOpacity={0.14} name="P90 Upper" isAnimationActive={false} />
                  <Area type="monotone" dataKey="prob" stroke="#EF4444" strokeWidth={2.4} fill="#EF4444" fillOpacity={0.2} name="Expected Prob." isAnimationActive={false} />
                  <Area type="monotone" dataKey="p10" stroke="#F59E0B" strokeDasharray="3 3" fill="none" name="P10 Lower" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="xl:col-span-5 cst-card p-4 flex flex-col justify-between space-y-3">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink">
                Explainable SHAP Contributing Drivers
              </h2>
              <p className="text-[11px] text-cst-dim mb-3">
                Feature attribution for {active.asset_id} ({active.brick_class})
              </p>
              <div className="space-y-3">
                {active.shap_drivers.map((d, idx) => (
                  <div key={idx}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-cst-ink font-medium">{d.feature}</span>
                      <span className="font-mono font-bold text-cst-tealSoft tabular">
                        +{Math.round(d.weight * 100)}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-cst-base overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${d.weight * 100}%`,
                          background: idx === 0 ? '#EF4444' : idx === 1 ? '#F59E0B' : '#0EA5A4',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-cst-border space-y-2">
              <div className="flex justify-between text-xs font-mono">
                <span className="text-cst-muted">Est. Avoided Outage Cost</span>
                <span className="text-emerald-400 font-bold">€{active.avoided_cost_eur.toLocaleString()}</span>
              </div>
              {active.cmms_ticket_id ? (
                <div className="px-3 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-300 flex items-center justify-between font-mono">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" /> Synced: {active.cmms_ticket_id}
                  </span>
                  <span>{active.cmms_status.replace('SYNCED_', '')}</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => handleSync(active.id, 'SAP_PM')}
                    disabled={syncing !== null}
                    className="py-2 px-3 rounded-lg text-xs font-semibold bg-cst-teal text-[#06131a] hover:bg-cst-tealSoft inline-flex items-center justify-center gap-1.5"
                  >
                    <Send className="w-3 h-3" /> Push to SAP PM
                  </button>
                  <button
                    onClick={() => handleSync(active.id, 'SERVICENOW')}
                    disabled={syncing !== null}
                    className="py-2 px-3 rounded-lg text-xs font-semibold border border-cst-borderHi text-cst-ink hover:bg-white/5 inline-flex items-center justify-center gap-1.5"
                  >
                    <Send className="w-3 h-3" /> ServiceNow Ticket
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Work-Order Queue Table */}
      <div className="cst-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-cst-elev text-[10px] font-mono uppercase text-cst-dim border-b border-cst-border">
              <tr>
                <th className="text-left px-3 py-2.5">Priority</th>
                <th className="text-left px-3 py-2.5">Asset &amp; Fault Rule</th>
                <th className="text-left px-3 py-2.5">30d / 60d / 90d Prob</th>
                <th className="text-left px-3 py-2.5">RUL (P50)</th>
                <th className="text-left px-3 py-2.5">Avoided €</th>
                <th className="text-left px-3 py-2.5">CO₂/mo</th>
                <th className="text-right px-3 py-2.5">CMMS Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cst-border/70">
              {alerts.map((a) => (
                <tr
                  key={a.id}
                  onClick={() => setSelectedId(a.id)}
                  className={`cursor-pointer transition ${
                    active?.id === a.id ? 'bg-cst-teal/10' : 'hover:bg-white/[0.02]'
                  }`}
                >
                  <td className="px-3 py-2.5">
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                        a.severity === 'CRITICAL'
                          ? 'bg-red-500/20 text-red-400'
                          : a.severity === 'WARNING'
                            ? 'bg-amber-500/20 text-amber-400'
                            : 'bg-sky-500/20 text-sky-400'
                      }`}
                    >
                      {a.severity}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-cst-ink">{a.asset_name}</div>
                    <div className="text-[10px] font-mono text-cst-dim">{a.site_id} · {a.fault_rule}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular text-[11px]">
                    <span className="text-red-400 font-bold">{a.prob_30d}%</span> /{' '}
                    <span className="text-amber-300">{a.prob_60d}%</span> /{' '}
                    <span className="text-cst-muted">{a.prob_90d}%</span>
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular font-semibold text-cst-ink">
                    ~{a.rul_p50_days}d
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular text-cst-tealSoft">
                    €{a.avoided_cost_eur.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular text-emerald-400">
                    {a.co2_saving_kg_mo} kg
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-[10.5px]">
                    {a.cmms_ticket_id ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                        {a.cmms_ticket_id}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-cst-base border border-cst-border text-cst-muted">
                        DRAFT
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
