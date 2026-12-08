import React from 'react'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Box,
  CheckCircle2,
  Cpu,
  Radio,
  ShieldCheck,
  TrendingDown,
  WifiOff,
  Zap,
} from 'lucide-react'
import { OverviewData, Site, TelemetryTick, ViewId } from '../types'

interface Props {
  data: OverviewData
  tick: TelemetryTick | null
  siteFilter: string
  onSelectSite: (id: string) => void
  onNavigate: (view: ViewId, incId?: string) => void
  onTriggerStorm: () => void
}

function riskColor(score: number) {
  if (score >= 60) return '#EF4444'
  if (score >= 35) return '#F59E0B'
  return '#10B981'
}

export const ExecutiveView: React.FC<Props> = ({
  data,
  tick,
  siteFilter,
  onSelectSite,
  onNavigate,
  onTriggerStorm,
}) => {
  const { kpis, sites, recent_incidents, noise_series } = data

  return (
    <div className="space-y-4">
      {/* Subtle header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Executive Portfolio Overview
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft border border-cst-teal/30">
              01 · MVP
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Unified cyber-physical posture across {sites.length} global sites · Clean-room provisional prototype (simulated telemetry)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onTriggerStorm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/35 hover:bg-amber-500/25 transition"
          >
            <Zap className="w-3.5 h-3.5" /> Simulate Alarm Storm
          </button>
          <button
            onClick={() => onNavigate('digital-twin')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cst-teal text-[#06131a] hover:bg-cst-tealSoft transition"
          >
            <Box className="w-3.5 h-3.5" /> Launch 3D Twin
          </button>
        </div>
      </div>

      {/* 4 Hero KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="cst-card p-4 relative overflow-hidden">
          <div className="flex items-center justify-between text-[11px] font-medium text-cst-muted uppercase tracking-wider">
            <span>Composite Risk Index</span>
            <Activity className="w-4 h-4 text-cst-tealSoft" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono tabular text-cst-ink">
              {kpis.composite_risk}
            </span>
            <span className="text-xs font-mono text-cst-dim">/ 100</span>
            <span
              className={`ml-auto text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold ${
                kpis.composite_risk >= 55
                  ? 'bg-red-500/15 text-red-400'
                  : kpis.composite_risk >= 35
                    ? 'bg-amber-500/15 text-amber-400'
                    : 'bg-emerald-500/15 text-emerald-400'
              }`}
            >
              {kpis.composite_risk >= 55 ? 'ELEVATED' : kpis.composite_risk >= 35 ? 'MODERATE' : 'CALM'}
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full rounded-full bg-cst-base overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${kpis.composite_risk}%`,
                background: riskColor(kpis.composite_risk),
              }}
            />
          </div>
          <div className="mt-2 text-[11px] text-cst-dim flex justify-between font-mono tabular">
            <span>Weighted by active DPs</span>
            <span>P95: {tick?.hot_path_p95_ms ?? 176}ms</span>
          </div>
        </div>

        <button
          onClick={() => onNavigate('live-ops')}
          className="cst-card p-4 text-left hover:border-cst-borderHi transition group"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-cst-muted uppercase tracking-wider">
            <span>Active Correlated Cases</span>
            <AlertTriangle className={`w-4 h-4 ${kpis.p1_critical > 0 ? 'text-red-400' : 'text-emerald-400'}`} />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono tabular text-cst-ink">
              {kpis.active_incidents}
            </span>
            <span className="text-xs text-cst-muted">open</span>
            {kpis.p1_critical > 0 && (
              <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30 font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 pulse-dot" />
                {kpis.p1_critical} P1 CRIT
              </span>
            )}
          </div>
          <div className="mt-3 text-[11px] text-cst-tealSoft font-mono tabular flex items-center justify-between">
            <span>{kpis.raw_events_fused} raw signals fused</span>
            <span className="font-semibold">−{kpis.noise_reduction_pct}% noise</span>
          </div>
          <div className="mt-1.5 text-[11px] text-cst-dim group-hover:text-cst-tealSoft flex items-center gap-1 transition">
            Open Live Ops Console <ArrowUpRight className="w-3 h-3" />
          </div>
        </button>

        <button
          onClick={() => onNavigate('devices')}
          className="cst-card p-4 text-left hover:border-cst-borderHi transition group"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-cst-muted uppercase tracking-wider">
            <span>Fleet Uptime &amp; Scale</span>
            <Radio className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono tabular text-cst-ink">
              {kpis.fleet_uptime_pct}%
            </span>
            <span className="ml-auto text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-semibold">
              SLA OK
            </span>
          </div>
          <div className="mt-3 text-[11px] text-cst-muted font-mono tabular flex justify-between">
            <span>{kpis.total_datapoints.toLocaleString()} DPs</span>
            <span>{kpis.total_cameras.toLocaleString()} cams</span>
          </div>
          <div className="mt-1.5 text-[11px] text-cst-dim font-mono tabular flex justify-between">
            <span>Stream: {(tick?.ingest_mps ?? 2980).toLocaleString()} msg/s</span>
            <span className="group-hover:text-cst-tealSoft inline-flex items-center gap-0.5">
              Registry <ArrowUpRight className="w-3 h-3" />
            </span>
          </div>
        </button>

        <button
          onClick={() => onNavigate('predictive')}
          className="cst-card p-4 text-left hover:border-cst-borderHi transition group"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-cst-muted uppercase tracking-wider">
            <span>Energy vs. Baseline</span>
            <TrendingDown className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold font-mono tabular text-emerald-400">
              {kpis.energy_delta_pct}%
            </span>
            <span className="ml-auto text-[10px] font-mono px-1.5 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft font-semibold">
              €{(kpis.ytd_energy_savings_eur / 1000).toFixed(0)}K YTD
            </span>
          </div>
          <div className="mt-3 text-[11px] text-cst-muted font-mono tabular flex justify-between">
            <span>{kpis.predictive_at_risk} FDD alerts open</span>
            <span>FRA: {tick?.metrics?.['AST-MTR-01'] ?? 1284} kW</span>
          </div>
          <div className="mt-1.5 text-[11px] text-cst-dim group-hover:text-cst-tealSoft flex items-center gap-1 transition">
            Predictive &amp; ESG View <ArrowUpRight className="w-3 h-3" />
          </div>
        </button>
      </div>

      {/* Main Middle Grid: Global Site Health Map + AI Noise Reduction Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Global Multi-Site Interactive SVG Map */}
        <div className="xl:col-span-7 cst-card p-4 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink">
                Global Multi-Site Live Posture Map
              </h2>
              <p className="text-[11px] text-cst-dim">
                Offline vector tiles ready · Click any site pin to scope portfolio
              </p>
            </div>
            {siteFilter !== 'ALL' && (
              <button
                onClick={() => onSelectSite('ALL')}
                className="text-[11px] font-mono px-2 py-0.5 rounded border border-cst-teal/40 text-cst-tealSoft hover:bg-cst-teal/15"
              >
                Reset to Global (6)
              </button>
            )}
          </div>

          <div className="relative rounded-lg bg-[#080f1d] border border-cst-border overflow-hidden flex-1 min-h-[240px]">
            <svg viewBox="0 0 920 340" className="w-full h-full block">
              {/* Subtle lat/lon graticule */}
              {[68, 136, 204, 272].map((y) => (
                <line key={y} x1="0" y1={y} x2="920" y2={y} stroke="#162339" strokeWidth="0.8" />
              ))}
              {[115, 230, 345, 460, 575, 690, 805].map((x) => (
                <line key={x} x1={x} y1="0" x2={x} y2="340" stroke="#162339" strokeWidth="0.8" />
              ))}

              {/* Stylized vector continent silhouettes (crisp & offline-safe) */}
              <g fill="#122036" stroke="#1e3554" strokeWidth="1">
                {/* North America */}
                <path d="M90,72 L185,55 L265,78 L280,122 L242,155 L205,168 L178,195 L155,180 L135,148 L95,120 Z" />
                {/* South America */}
                <path d="M232,202 L292,212 L318,248 L295,295 L268,324 L245,302 L238,258 L224,226 Z" />
                {/* Europe */}
                <path d="M430,86 L472,64 L548,66 L585,92 L568,128 L535,142 L495,148 L458,142 L434,122 Z" />
                {/* Africa */}
                <path d="M448,162 L525,156 L575,188 L585,232 L548,288 L508,302 L485,260 L465,220 L438,196 Z" />
                {/* Middle East & Asia */}
                <path d="M578,78 L715,62 L815,88 L835,138 L788,185 L745,215 L698,205 L665,175 L618,178 L580,148 Z" />
                {/* SE Asia & Australia */}
                <path d="M742,228 L782,235 L778,254 L744,248 Z" />
                <path d="M768,266 L848,262 L872,298 L838,322 L776,312 Z" />
              </g>

              {/* Federated backbone arcs from FRA-01 HQ */}
              {sites
                .filter((s) => s.id !== 'SITE-FRA01')
                .map((s) => (
                  <path
                    key={`arc-${s.id}`}
                    d={`M 495 118 Q ${(495 + s.map_x) / 2} ${Math.min(118, s.map_y) - 34} ${s.map_x} ${s.map_y}`}
                    fill="none"
                    stroke={s.wan_offline ? '#F59E0B' : '#0EA5A4'}
                    strokeOpacity={s.wan_offline ? 0.65 : 0.35}
                    strokeWidth={s.wan_offline ? 1.5 : 1.1}
                    strokeDasharray={s.wan_offline ? '3,4' : '4,3'}
                  />
                ))}

              {/* European zoom inset callout lines */}
              <rect x="448" y="96" width="90" height="52" rx="4" fill="none" stroke="#0EA5A4" strokeOpacity="0.45" strokeDasharray="3,2" />
              <text x="452" y="91" fill="#5EEAD4" fontSize="8" fontFamily="monospace" opacity="0.8">
                EMEA / DACH CLUSTER
              </text>

              {/* Site Pins */}
              {sites.map((s: Site) => {
                const col = s.wan_offline ? '#F59E0B' : riskColor(s.risk_score)
                const active = siteFilter === s.id
                return (
                  <g
                    key={s.id}
                    className="cursor-pointer"
                    onClick={() => onSelectSite(active ? 'ALL' : s.id)}
                  >
                    <circle cx={s.map_x} cy={s.map_y} r={active ? 16 : 11} fill={col} fillOpacity="0.22" />
                    <circle
                      cx={s.map_x}
                      cy={s.map_y}
                      r={active ? 6.5 : 4.8}
                      fill={col}
                      stroke="#0B1220"
                      strokeWidth="1.6"
                    />
                    {s.id === 'SITE-SIN06' || s.id === 'SITE-LON03' || s.id === 'SITE-FRA01' ? (
                      <text
                        x={s.id === 'SITE-LON03' ? s.map_x - 10 : s.map_x + 9}
                        y={s.id === 'SITE-FRA01' ? s.map_y - 9 : s.map_y + 3}
                        textAnchor={s.id === 'SITE-LON03' ? 'end' : 'start'}
                        fill="#E2E8F0"
                        fontSize="9"
                        fontFamily="monospace"
                        fontWeight="bold"
                      >
                        {s.code}
                      </text>
                    ) : null}
                  </g>
                )
              })}
            </svg>

            {/* Bottom site chips overlay */}
            <div className="px-3 py-2 bg-[#0b1322]/90 border-t border-cst-border grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
              {sites.map((s) => {
                const selected = siteFilter === s.id
                return (
                  <button
                    key={s.id}
                    onClick={() => onSelectSite(selected ? 'ALL' : s.id)}
                    className={`px-2 py-1 rounded text-left border transition ${
                      selected
                        ? 'bg-cst-teal/20 border-cst-teal text-white'
                        : 'bg-cst-base/60 border-cst-border hover:border-cst-borderHi text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono font-bold">
                      <span>{s.code}</span>
                      {s.wan_offline ? (
                        <WifiOff className="w-3 h-3 text-amber-400" />
                      ) : (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ background: riskColor(s.risk_score) }}
                        />
                      )}
                    </div>
                    <div className="text-[9.5px] font-mono text-slate-400 tabular truncate">
                      {s.wan_offline ? `WAL ${s.wal_buffered_events}` : `Risk ${s.risk_score} · ${s.energy_delta_pct}%`}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* 14-Day AI Alarm Noise Reduction Chart */}
        <div className="xl:col-span-5 cst-card p-4 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink">
                AI Event Correlation &amp; Noise Reduction (14d)
              </h2>
              <p className="text-[11px] text-cst-dim">
                Raw multi-sensor stream vs. correlated operator cases
              </p>
            </div>
            <span className="text-[11px] font-mono font-bold text-cst-tealSoft bg-cst-teal/15 px-2 py-0.5 rounded">
              ~82% Avg Drop
            </span>
          </div>

          <div className="flex-1 min-h-[225px] mt-1">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={noise_series} margin={{ top: 8, right: 6, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2E47" vertical={false} />
                <XAxis dataKey="day" tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    background: '#0B1220',
                    border: '1px solid #2B4266',
                    borderRadius: 8,
                    fontSize: 11,
                    color: '#F1F5F9',
                  }}
                />
                <Bar dataKey="correlated" stackId="a" fill="#0EA5A4" name="Actionable Incidents" radius={[0, 0, 2, 2]} />
                <Bar dataKey="suppressed" stackId="a" fill="#1E3A5F" name="Suppressed / Fused Noise" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-2 pt-2 border-t border-cst-border flex items-center justify-between text-[11px] text-cst-muted">
            <span className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-cst-teal" /> Correlated
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#1E3A5F]" /> Suppressed
              </span>
            </span>
            <button
              onClick={() => onNavigate('ai-intel')}
              className="text-cst-tealSoft hover:underline inline-flex items-center gap-1 font-medium"
            >
              Inspect AI Copilot <Cpu className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom: Priority Incident Feed + Regulatory Compliance Bar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <div className="xl:col-span-8 cst-card p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink">
              Top Correlated Operational Incidents
            </h2>
            <button
              onClick={() => onNavigate('incidents')}
              className="text-xs text-cst-tealSoft hover:underline inline-flex items-center gap-1"
            >
              View Case Centre <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] font-mono uppercase tracking-wider text-cst-dim border-b border-cst-border">
                  <th className="pb-2 pr-3">Sev</th>
                  <th className="pb-2 pr-3">Case ID</th>
                  <th className="pb-2 pr-3">Incident Title &amp; Zone</th>
                  <th className="pb-2 pr-3">Fused</th>
                  <th className="pb-2 pr-3">Risk</th>
                  <th className="pb-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cst-border/70">
                {recent_incidents.slice(0, 5).map((inc) => (
                  <tr
                    key={inc.id}
                    onClick={() => onNavigate('live-ops', inc.id)}
                    className="hover:bg-white/[0.03] cursor-pointer transition"
                  >
                    <td className="py-2.5 pr-3">
                      <span
                        className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          inc.severity === 'P1'
                            ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                            : inc.severity === 'P2'
                              ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                              : 'bg-sky-500/15 text-sky-400 border border-sky-500/30'
                        }`}
                      >
                        {inc.severity}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-cst-tealSoft whitespace-nowrap">
                      {inc.id}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-cst-ink leading-tight">{inc.title}</div>
                      <div className="text-[10.5px] text-cst-dim mt-0.5">
                        {inc.site_id} · {inc.zone}
                        {inc.kritis_applicable && (
                          <span className="ml-2 text-amber-400 font-mono">KRITIS 24h</span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular text-[11px] text-cst-muted whitespace-nowrap">
                      {inc.fused_event_count} → 1
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular font-bold">
                      <span style={{ color: riskColor(inc.risk_score) }}>{inc.risk_score}</span>
                    </td>
                    <td className="py-2.5">
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                          inc.state === 'OPEN'
                            ? 'bg-red-500/15 text-red-300'
                            : inc.state === 'RESOLVED'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-sky-500/15 text-sky-300'
                        }`}
                      >
                        {inc.state}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-4 cst-card p-4 flex flex-col justify-between space-y-3">
          <div>
            <div className="flex items-center gap-2 mb-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink">
                Governance &amp; Safety Posture
              </h2>
            </div>
            <div className="space-y-2 text-xs">
              <div className="cst-elev px-3 py-2 flex items-center justify-between">
                <span className="text-cst-muted">KRITIS-DachG / NIS2 24h Engine</span>
                <span className="font-mono text-[10.5px] text-emerald-400 font-semibold">READY</span>
              </div>
              <div className="cst-elev px-3 py-2 flex items-center justify-between">
                <span className="text-cst-muted">SHA-256 WORM Audit Chain</span>
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-emerald-400 font-semibold">
                  <CheckCircle2 className="w-3 h-3" /> {kpis.audit_records} INTACT
                </span>
              </div>
              <div className="cst-elev px-3 py-2 flex items-center justify-between">
                <span className="text-cst-muted">EN54 Fire Panel Interlock</span>
                <span className="font-mono text-[10.5px] text-cst-tealSoft font-semibold">READ-ONLY</span>
              </div>
              <div className="cst-elev px-3 py-2 flex items-center justify-between">
                <span className="text-cst-muted">AI Copilot Privilege Scope</span>
                <span className="font-mono text-[10.5px] text-sky-300 font-semibold">TIER 0 SAFE</span>
              </div>
              <div className="cst-elev px-3 py-2 flex items-center justify-between">
                <span className="text-cst-muted">Advancis AOP Integration</span>
                <span className="font-mono text-[10px] text-amber-300 font-semibold">CONCEPTUAL</span>
              </div>
            </div>
          </div>

          <button
            onClick={() => onNavigate('reports')}
            className="w-full py-2 rounded-lg text-xs font-semibold border border-cst-borderHi text-cst-ink hover:bg-white/5 transition"
          >
            Export KRITIS XML / Audit Proof →
          </button>
        </div>
      </div>
    </div>
  )
}
