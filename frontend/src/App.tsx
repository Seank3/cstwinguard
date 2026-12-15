import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  Box,
  Cpu,
  FileBarChart2,
  GitFork,
  LayoutDashboard,
  Menu,
  Moon,
  Package,
  Radio,
  Search,
  Server,
  ShieldAlert,
  Sun,
  Users,
  Wrench,
  X,
  Zap,
  PanelLeftClose,
  PanelLeftOpen,
  HardDrive,
  LogOut,
} from 'lucide-react'
import { api, detectBackendMode, getWsUrl, makeStaticTelemetryTick } from './api'
import { ActivePersona, Asset, AuthUser, Incident, OverviewData, TelemetryTick, ToastMsg, ViewId } from './types'
import { LoginView } from './components/LoginView'
import { CommandPalette } from './components/CommandPalette'
import { ExecutiveView } from './views/ExecutiveView'
import { LiveOpsView } from './views/LiveOpsView'
import { AiIntelView } from './views/AiIntelView'
import { DigitalTwinView } from './views/DigitalTwinView'
import { IncidentsView } from './views/IncidentsView'
import { DevicesView } from './views/DevicesView'
import { WorkflowsView } from './views/WorkflowsView'
import { PredictiveView } from './views/PredictiveView'
import { HealthView, IamView, MarketplaceView, ReportsView } from './views/SecondaryViews'

const NAV_ITEMS: { id: ViewId; num: string; label: string; group: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'executive', num: '01', label: 'Executive Overview', group: 'Command', icon: LayoutDashboard },
  { id: 'live-ops', num: '02', label: 'Live Ops Command', group: 'Command', icon: Radio },
  { id: 'incidents', num: '05', label: 'Incident Centre', group: 'Command', icon: ShieldAlert },
  { id: 'ai-intel', num: '03', label: 'AI & Copilot', group: 'Intelligence', icon: Cpu },
  { id: 'digital-twin', num: '04', label: '3D Digital Twin', group: 'Intelligence', icon: Box },
  { id: 'predictive', num: '08', label: 'Predictive & ESG', group: 'Intelligence', icon: Wrench },
  { id: 'workflows', num: '07', label: 'Workflow Builder', group: 'Orchestration', icon: GitFork },
  { id: 'devices', num: '06', label: 'Device Registry', group: 'Orchestration', icon: HardDrive },
  { id: 'marketplace', num: '09', label: 'Marketplace', group: 'Orchestration', icon: Package },
  { id: 'iam', num: '10', label: 'Users & RBAC', group: 'Platform', icon: Users },
  { id: 'reports', num: '11', label: 'Reports & Export', group: 'Platform', icon: FileBarChart2 },
  { id: 'health', num: '12', label: 'System Health', group: 'Platform', icon: Server },
]

// V2: there is no persona switcher. In live mode the persona is the
// authenticated session user (GET /api/auth/me). In static demo mode a
// clearly-labelled unauthenticated demo identity is synthesised in-browser.
const STATIC_DEMO_PERSONA: ActivePersona = {
  name: 'Demo Operator (Static)',
  role: 'Static Demo — unauthenticated',
  short: 'Demo',
  display_name: 'Demo Operator (Static)',
  username: 'demo.operator',
  permissions: [],
}

const GROUPS = ['Command', 'Intelligence', 'Orchestration', 'Platform']

export default function App() {
  const [view, setView] = useState<ViewId>('executive')
  const [siteFilter, setSiteFilter] = useState<string>('ALL')
  const [selectedIncId, setSelectedIncId] = useState<string | null>('INC-2026-0891')
  const [collapsed, setCollapsed] = useState<boolean>(false)
  const [mobileNav, setMobileNav] = useState<boolean>(false)
  const [daylight, setDaylight] = useState<boolean>(false)
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false)
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [authChecked, setAuthChecked] = useState<boolean>(false)

  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [wsConnected, setWsConnected] = useState<boolean>(false)
  const [staticMode, setStaticMode] = useState<boolean>(false)
  const [tick, setTick] = useState<TelemetryTick | null>(null)
  const [utcStr, setUtcStr] = useState<string>(() => new Date().toISOString().slice(11, 19) + 'Z')
  const [toasts, setToasts] = useState<ToastMsg[]>([])
  const [stormBusy, setStormBusy] = useState(false)

  const persona: ActivePersona = authUser
    ? {
        name: `${authUser.display_name} (${authUser.username})`,
        role: authUser.role_name,
        short: authUser.display_name,
        user_id: authUser.id,
        username: authUser.username,
        display_name: authUser.display_name,
        role_id: authUser.role_id,
        permissions: authUser.permissions,
      }
    : STATIC_DEMO_PERSONA

  // --- V2 session bootstrap: live mode requires a real session; static mode is demo-only ---
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const m = await detectBackendMode()
      if (cancelled) return
      if (m === 'static') {
        setStaticMode(true)
        setAuthUser({
          id: 'static-demo-user', username: 'demo.operator', display_name: 'Demo Operator (Static)',
          role_id: 'static-demo', role_name: 'Static Demo (unauthenticated)', tenant_id: 'tnt_cst_global_01', permissions: [],
        })
        setAuthChecked(true)
        return
      }
      try {
        const me = await api.me()
        if (!cancelled) setAuthUser(me)
      } catch {
        if (!cancelled) setAuthUser(null)
      } finally {
        if (!cancelled) setAuthChecked(true)
      }
    })()
    return () => { cancelled = true }
  }, [])

  const doLogout = useCallback(async () => {
    try { await api.logout() } catch { /* session may already be gone */ }
    setAuthUser(null)
    setOverview(null)
    setIncidents([])
    setAssets([])
  }, [])

  useEffect(() => {
    const onUnauthorized = () => { setAuthUser(null); setOverview(null) }
    const onLogoutRequest = () => { void doLogout() }
    window.addEventListener('cst:unauthorized', onUnauthorized)
    window.addEventListener('cst:logout-request', onLogoutRequest)
    return () => {
      window.removeEventListener('cst:unauthorized', onUnauthorized)
      window.removeEventListener('cst:logout-request', onLogoutRequest)
    }
  }, [doLogout])

  const pushToast = useCallback((tone: ToastMsg['tone'], title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random()}`
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 4800)
  }, [])

  const loadCore = useCallback(async () => {
    try {
      const [ov, incs, asts] = await Promise.all([
        api.getOverview(siteFilter),
        api.getIncidents(siteFilter),
        api.getAssets(siteFilter),
      ])
      setOverview(ov)
      setIncidents(incs)
      setAssets(asts)
    } catch (e: unknown) {
      console.error('Core load failed', e)
    }
  }, [siteFilter])

  useEffect(() => {
    if (authUser) loadCore()
  }, [loadCore, authUser])

  // Live UTC clock
  useEffect(() => {
    const id = window.setInterval(() => setUtcStr(new Date().toISOString().slice(11, 19) + 'Z'), 1000)
    return () => clearInterval(id)
  }, [])

  // Keyboard shortcut Cmd/Ctrl + K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      } else if (e.key === 'Escape') {
        setPaletteOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Live WebSocket Telemetry Stream (authenticated in live mode via a
  // 60s single-use ticket; auto-switches to a local 2.5s ticker on static hosts)
  const loadRef = useRef(loadCore)
  loadRef.current = loadCore

  useEffect(() => {
    if (!authUser) return
    let ws: WebSocket | null = null
    let closed = false
    let retryTimer: number | null = null
    let simTimer: number | null = null
    let pingTimer: number | null = null

    const connectWs = async () => {
      if (closed) return
      try {
        let url = getWsUrl()
        try {
          const t = await api.getWsTicket()
          if (t.ticket) url = getWsUrl(t.ticket)
        } catch { /* fall back to session cookie auth */ }
        if (closed) return
        ws = new WebSocket(url)
        ws.onopen = () => {
          setWsConnected(true)
          pingTimer = window.setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) ws.send('ping')
          }, 15000)
        }
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data)
            if (msg.type === 'ping') {
              ws?.send('pong')
            } else if (msg.type === 'telemetry_tick') {
              setTick({
                ingest_mps: msg.ingest_mps,
                hot_path_p95_ms: msg.hot_path_p95_ms,
                kafka_lag: msg.kafka_lag,
                metrics: msg.metrics || {},
              })
            } else if (
              msg.type === 'incident_updated' ||
              msg.type === 'alarm_storm' ||
              msg.type === 'command_executed' ||
              msg.type === 'wan_state_changed' ||
              msg.type === 'demo_reset'
            ) {
              loadRef.current()
            }
          } catch {
            // ignore parse noise
          }
        }
        ws.onclose = () => {
          setWsConnected(false)
          if (pingTimer) { window.clearInterval(pingTimer); pingTimer = null }
          if (!closed) {
            retryTimer = window.setTimeout(() => { void connectWs() }, 2500)
          }
        }
        ws.onerror = () => ws?.close()
      } catch {
        setWsConnected(false)
      }
    }

    detectBackendMode().then((m) => {
      if (closed) return
      if (m === 'static') {
        setStaticMode(true)
        setWsConnected(true)
        setTick(makeStaticTelemetryTick())
        simTimer = window.setInterval(() => setTick(makeStaticTelemetryTick()), 2500)
      } else {
        setStaticMode(false)
        void connectWs()
      }
    })

    return () => {
      closed = true
      if (retryTimer) clearTimeout(retryTimer)
      if (simTimer) clearInterval(simTimer)
      if (pingTimer) clearInterval(pingTimer)
      ws?.close()
    }
  }, [authUser])

  const navigate = (nextView: ViewId, incId?: string) => {
    if (incId) setSelectedIncId(incId)
    setView(nextView)
    setMobileNav(false)
  }

  const triggerStorm = async () => {
    if (stormBusy) return
    if (!staticMode && !persona.permissions?.includes('user_admin')) {
      pushToast('warn', 'Alarm-storm simulator unavailable', 'Demo simulation endpoints require CST_DEMO_MODE and the CISO/Admin role. Contact an administrator.')
      return
    }
    setStormBusy(true)
    try {
      const targetSite = siteFilter === 'ALL' ? 'SITE-FRA01' : siteFilter
      const res = await api.simulateAlarmStorm(targetSite)
      setSelectedIncId(res.incident.id)
      pushToast(
        'warn',
        `Alarm Storm Correlated: ${res.raw_events_ingested} → 1 P1`,
        `${res.incident.id} fused in ${res.latency_ms}ms (${res.incident.noise_reduction_pct}% noise drop)`,
      )
      await loadCore()
      if (view === 'executive') setView('live-ops')
    } catch (e: unknown) {
      pushToast('crit', 'Simulation error', (e as Error).message)
    } finally {
      setStormBusy(false)
    }
  }

  const p1Open = overview?.kpis.p1_critical ?? 0

  const SidebarContent = ({ isMobile = false }: { isMobile?: boolean }) => (
    <div className="flex flex-col h-full bg-cst-panel border-r border-cst-border">
      {/* Brand mark */}
      <div className="h-12 px-3 flex items-center justify-between border-b border-cst-border shrink-0">
        <button
          onClick={() => navigate('executive')}
          className="flex items-center gap-2.5 text-left overflow-hidden"
        >
          <div className="w-7 h-7 rounded-md bg-gradient-to-br from-[#0D9488] via-[#0EA5A4] to-[#38BDF8] flex items-center justify-center font-extrabold text-[10px] text-[#06131a] shrink-0 tracking-tight">
            CST
          </div>
          {(!collapsed || isMobile) && (
            <div className="leading-tight truncate">
              <div className="text-[11.5px] font-bold tracking-wide text-cst-ink truncate">
                CONNECTED SYSTEMS
              </div>
              <div className="text-[8.5px] font-mono text-cst-tealSoft tracking-widest uppercase">
                ENTERPRISE v2.0
              </div>
            </div>
          )}
        </button>
        {isMobile ? (
          <button onClick={() => setMobileNav(false)} className="text-cst-muted hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="text-cst-dim hover:text-cst-ink p-1 rounded hidden lg:block"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {/* Grouped 12 Primary Interfaces */}
      <nav className="flex-1 overflow-y-auto py-2.5 px-2 space-y-3">
        {GROUPS.map((grp) => (
          <div key={grp}>
            {(!collapsed || isMobile) && (
              <div className="px-2 pb-1 text-[9px] font-mono font-semibold uppercase tracking-widest text-cst-dim">
                {grp}
              </div>
            )}
            <div className="space-y-0.5">
              {NAV_ITEMS.filter((i) => i.group === grp).map((item) => {
                const Icon = item.icon
                const active = view === item.id
                return (
                  <button
                    key={item.id}
                    onClick={() => navigate(item.id)}
                    title={`${item.num} · ${item.label}`}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-xs transition relative ${
                      active
                        ? 'bg-cst-teal/15 text-cst-tealSoft font-semibold border border-cst-teal/35'
                        : 'text-cst-muted hover:text-cst-ink hover:bg-white/[0.04] border border-transparent'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cst-tealSoft' : 'text-cst-dim'}`} />
                    {(!collapsed || isMobile) && (
                      <>
                        <span className="truncate flex-1 text-left">{item.label}</span>
                        {item.id === 'live-ops' && p1Open > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-red-500/20 text-red-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-500 pulse-dot" />
                            {p1Open}
                          </span>
                        ) : (
                          <span className="text-[9px] font-mono text-cst-dim">{item.num}</span>
                        )}
                      </>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Clean-Room Attribution */}
      {(!collapsed || isMobile) && (
        <div className="p-2.5 border-t border-cst-border text-[9.5px] font-mono text-cst-dim leading-snug bg-cst-base/35">
          <div className="flex items-center justify-between text-cst-muted">
            <span className="inline-flex items-center gap-1">
              <Activity className={`w-3 h-3 ${wsConnected ? 'text-emerald-400' : 'text-amber-400'}`} />
              {staticMode ? 'BROWSER SIM LIVE' : wsConnected ? 'WS STREAM LIVE' : 'RECONNECTING…'}
            </span>
            <span className="tabular">{tick?.hot_path_p95_ms ?? 172}ms</span>
          </div>
          <div className="mt-1 text-[8.5px] opacity-80">
            Clean-room prototype · Simulated telemetry · Not integrated w/ Advancis
          </div>
        </div>
      )}
    </div>
  )

  if (!authChecked) {
    return (
      <div className="h-full flex items-center justify-center bg-cst-base text-xs font-mono text-cst-tealSoft animate-pulse">
        Initializing CST Enterprise Control Plane…
      </div>
    )
  }

  if (!authUser) {
    return <LoginView onAuthenticated={(u) => setAuthUser(u)} />
  }

  return (
    <div className={`${daylight ? 'daylight' : ''} h-full flex bg-cst-base text-cst-ink overflow-hidden`}>
      {/* Desktop Rail */}
      <aside className={`hidden lg:block shrink-0 transition-all duration-200 no-print ${collapsed ? 'w-[58px]' : 'w-[238px]'}`}>
        <SidebarContent />
      </aside>

      {/* Mobile Drawer */}
      {mobileNav && (
        <div className="fixed inset-0 z-50 lg:hidden flex bg-black/70" onClick={() => setMobileNav(false)}>
          <aside className="w-64 h-full" onClick={(e) => e.stopPropagation()}>
            <SidebarContent isMobile />
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Sleek 48px Operational Top Bar */}
        <header className="h-12 px-3 sm:px-4 bg-cst-panel border-b border-cst-border flex items-center justify-between gap-2 shrink-0 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setMobileNav(true)}
              className="lg:hidden p-1.5 rounded hover:bg-white/10 text-cst-muted"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>

            {/* Site Scope Selector */}
            <select
              value={siteFilter}
              onChange={(e) => setSiteFilter(e.target.value)}
              aria-label="Select site scope"
              className="px-2.5 py-1 rounded-md bg-cst-base border border-cst-borderHi text-xs font-mono text-cst-ink focus:outline-none focus:border-cst-teal max-w-[190px]"
            >
              <option value="ALL">GLOBAL · 6 SITES</option>
              {overview?.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.city}
                </option>
              ))}
            </select>

            {/* Command Palette Trigger */}
            <button
              onClick={() => setPaletteOpen(true)}
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-cst-base border border-cst-border text-xs text-cst-dim hover:text-cst-ink hover:border-cst-borderHi transition"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Jump or run action…</span>
              <kbd className="text-[9.5px] font-mono px-1 py-0.2 rounded bg-cst-elev border border-cst-border text-cst-muted">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <span className="hidden xl:inline-flex items-center gap-1 text-[9.5px] font-mono font-semibold px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300">
              DEMO · SIMULATED DATA
            </span>

            <button
              onClick={triggerStorm}
              disabled={stormBusy}
              title="Inject 12–16 simulated cross-domain alarms and fuse into 1 P1 incident"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-mono font-semibold bg-amber-500/15 border border-amber-500/35 text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
            >
              <Zap className="w-3 h-3" />
              <span className="hidden md:inline">{stormBusy ? 'Fusing…' : 'Storm'}</span>
            </button>

            {/* Authenticated user (V2: server session, no persona switcher) */}
            <span
              className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-cst-base border border-cst-border text-[11px] text-cst-ink max-w-[190px]"
              title={staticMode ? 'Static demo mode — unauthenticated browser simulation' : `Signed in as ${persona.name}`}
            >
              <span className="truncate">{persona.short}</span>
              <span className="text-[9px] font-mono text-cst-dim truncate">{staticMode ? 'STATIC DEMO' : persona.role}</span>
            </span>
            {!staticMode && (
              <button
                onClick={() => void doLogout()}
                className="p-1.5 rounded-md bg-cst-base border border-cst-border text-cst-muted hover:text-cst-ink"
                title="Sign out (revokes this session)"
                aria-label="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              onClick={() => setDaylight((d) => !d)}
              className="p-1.5 rounded-md bg-cst-base border border-cst-border text-cst-muted hover:text-cst-ink"
              title={daylight ? 'Switch to Dark Operational Theme' : 'Switch to Daylight Tablet Mode'}
              aria-label="Toggle theme"
            >
              {daylight ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>

            <span className="hidden md:inline-block font-mono text-[10.5px] tabular text-cst-muted px-2 py-1 rounded bg-cst-base border border-cst-border">
              {utcStr}
            </span>
          </div>
        </header>

        {/* Scrollable Active Interface Canvas */}
        <main className="flex-1 overflow-y-auto p-3.5 sm:p-5">
          {!overview ? (
            <div className="h-full flex items-center justify-center text-xs font-mono text-cst-tealSoft animate-pulse">
              Initializing CST Control Plane &amp; verifying SHA-256 WORM audit chain…
            </div>
          ) : (
            <div className="max-w-[1560px] mx-auto">
              {view === 'executive' && (
                <ExecutiveView
                  data={overview}
                  tick={tick}
                  siteFilter={siteFilter}
                  onSelectSite={setSiteFilter}
                  onNavigate={navigate}
                  onTriggerStorm={triggerStorm}
                />
              )}
              {view === 'live-ops' && (
                <LiveOpsView
                  incidents={incidents}
                  assets={assets}
                  selectedIncId={selectedIncId}
                  persona={persona}
                  onSelectInc={setSelectedIncId}
                  onRefresh={loadCore}
                  onToast={pushToast}
                  onNavigate={navigate}
                />
              )}
              {view === 'ai-intel' && (
                <AiIntelView
                  overview={overview}
                  siteFilter={siteFilter}
                  persona={persona}
                  onNavigate={navigate}
                  onToast={pushToast}
                />
              )}
              {view === 'digital-twin' && (
                <DigitalTwinView
                  assets={assets}
                  tick={tick}
                  onNavigate={navigate}
                  onToast={pushToast}
                />
              )}
              {view === 'incidents' && (
                <IncidentsView
                  incidents={incidents}
                  selectedIncId={selectedIncId}
                  onSelectInc={setSelectedIncId}
                  onToast={pushToast}
                />
              )}
              {view === 'devices' && (
                <DevicesView
                  assets={assets}
                  tick={tick}
                  persona={persona}
                  onRefresh={loadCore}
                  onToast={pushToast}
                />
              )}
              {view === 'workflows' && <WorkflowsView persona={persona} onToast={pushToast} />}
              {view === 'predictive' && <PredictiveView persona={persona} onToast={pushToast} />}
              {view === 'marketplace' && <MarketplaceView persona={persona} onToast={pushToast} />}
              {view === 'iam' && <IamView persona={persona} onToast={pushToast} />}
              {view === 'reports' && <ReportsView incidents={incidents} />}
              {view === 'health' && (
                <HealthView tick={tick} persona={persona} onRefresh={loadCore} onToast={pushToast} />
              )}
            </div>
          )}
        </main>
      </div>

      {/* Global Command Palette (Cmd+K) */}
      <CommandPalette
        open={paletteOpen}
        navItems={NAV_ITEMS}
        incidents={incidents}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onTriggerStorm={triggerStorm}
      />

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-3.5 py-2.5 rounded-lg border shadow-xl text-xs backdrop-blur-md ${
              t.tone === 'crit'
                ? 'bg-red-950/95 border-red-500/60 text-red-100'
                : t.tone === 'warn'
                  ? 'bg-amber-950/95 border-amber-500/60 text-amber-100'
                  : t.tone === 'ok'
                    ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                    : 'bg-cst-panel/95 border-cst-teal/50 text-cst-ink'
            }`}
          >
            <div className="font-semibold">{t.title}</div>
            {t.detail && <div className="text-[11px] opacity-85 mt-0.5 leading-snug">{t.detail}</div>}
          </div>
        ))}
      </div>
    </div>
  )
}
