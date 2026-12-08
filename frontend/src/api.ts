import { makeStaticTelemetryTick, staticBackend } from './staticBackend'

const API_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE || '').replace(/\/$/, '')
const FORCE_STATIC = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_STATIC_DEMO === 'true'

let mode: 'unknown' | 'live' | 'static' = FORCE_STATIC ? 'static' : 'unknown'
let modeProbePromise: Promise<'live' | 'static'> | null = null

export function isStaticDemoMode(): boolean {
  return mode === 'static'
}

export async function detectBackendMode(): Promise<'live' | 'static'> {
  if (mode !== 'unknown') return mode
  if (modeProbePromise) return modeProbePromise

  modeProbePromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/overview?site_id=ALL`, {
        headers: { Accept: 'application/json' },
      })
      const ct = (res.headers.get('content-type') || '').toLowerCase()
      // On Netlify/static hosts, SPA fallback rewrites /api/* to index.html (200 text/html) or returns 404
      if (res.ok && ct.includes('application/json')) {
        mode = 'live'
        return 'live'
      }
    } catch {
      // Network unreachable -> fall back cleanly to standalone browser simulation
    }
    mode = 'static'
    return 'static'
  })()

  return modeProbePromise
}

async function reqLive<T>(url: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    headers: { 'Content-Type': 'application/json', ...(opts?.headers || {}) },
    ...opts,
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) {
    const err = new Error(data.message || data.detail || `HTTP ${res.status}`) as Error & {
      status?: number
      payload?: unknown
    }
    err.status = res.status
    err.payload = data
    throw err
  }
  return data as T
}

async function call<T>(liveFn: () => Promise<T>, staticFn: () => Promise<T>): Promise<T> {
  const m = await detectBackendMode()
  if (m === 'static') return staticFn()
  return liveFn()
}

export const api = {
  getOverview: (siteId = 'ALL') =>
    call(
      () => reqLive<import('./types').OverviewData>(`/api/overview?site_id=${encodeURIComponent(siteId)}`),
      () => staticBackend.getOverview(siteId),
    ),
  getIncidents: (siteId = 'ALL') =>
    call(
      () => reqLive<import('./types').Incident[]>(`/api/incidents?site_id=${encodeURIComponent(siteId)}`),
      () => staticBackend.getIncidents(siteId),
    ),
  updateIncidentState: (id: string, body: { state: string; actor: string; actor_role: string; note?: string }) =>
    call(
      () =>
        reqLive<{ incident: import('./types').Incident }>(`/api/incidents/${encodeURIComponent(id)}/state`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        }),
      () => staticBackend.updateIncidentState(id, body),
    ),
  toggleSopStep: (id: string, body: { step_id: string; done: boolean; actor: string; actor_role: string }) =>
    call(
      () =>
        reqLive<{ incident: import('./types').Incident }>(`/api/incidents/${encodeURIComponent(id)}/sop`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        }),
      () => staticBackend.toggleSopStep(id, body),
    ),
  simulateAlarmStorm: (siteId = 'SITE-FRA01') =>
    call(
      () =>
        reqLive<{ incident: import('./types').Incident; raw_events_ingested: number; latency_ms: number }>(
          `/api/simulate/alarm-storm?site_id=${encodeURIComponent(siteId)}`,
          { method: 'POST' },
        ),
      () => staticBackend.simulateAlarmStorm(siteId),
    ),
  executeCommand: (body: {
    asset_id: string
    command: string
    actor_1: string
    actor_1_role: string
    actor_2?: string
    fido2_pin?: string
    justification: string
    incident_id?: string
  }) =>
    call(
      () =>
        reqLive<{ status: string; locked_state: string; fail_safe_note: string; audit: import('./types').AuditEntry }>(
          '/api/commands/execute',
          { method: 'POST', body: JSON.stringify(body) },
        ),
      () => staticBackend.executeCommand(body),
    ),
  getAssets: (siteId = 'ALL', domain = 'ALL') =>
    call(
      () =>
        reqLive<import('./types').Asset[]>(
          `/api/assets?site_id=${encodeURIComponent(siteId)}&domain=${encodeURIComponent(domain)}`,
        ),
      () => staticBackend.getAssets(siteId, domain),
    ),
  getBlastRadius: (assetId: string) =>
    call(
      () =>
        reqLive<{ root: string; downstream: string[]; upstream: string[]; edges: { from: string; to: string }[] }>(
          `/api/assets/${encodeURIComponent(assetId)}/blast-radius`,
        ),
      () => staticBackend.getBlastRadius(assetId),
    ),
  updateBrickTag: (assetId: string, brick_class: string, actor: string) =>
    call(
      () =>
        reqLive<{ asset: import('./types').Asset }>(`/api/assets/${encodeURIComponent(assetId)}/brick`, {
          method: 'PATCH',
          body: JSON.stringify({ brick_class, actor }),
        }),
      () => staticBackend.updateBrickTag(assetId, brick_class, actor),
    ),
  queryCopilot: (query: string, site_id = 'ALL', actor = 'Operator') =>
    call(
      () =>
        reqLive<{
          status: 'OK' | 'BLOCKED_INJECTION'
          model: string
          tier: string
          latency_ms: number
          answer: string
          citations: { ref: string; label: string; view: import('./types').ViewId; id?: string }[]
          suggested_actions: string[]
          audit_seq: number
        }>('/api/copilot/query', { method: 'POST', body: JSON.stringify({ query, site_id, actor }) }),
      () => staticBackend.queryCopilot(query, site_id, actor),
    ),
  getPredictive: () =>
    call(
      () => reqLive<import('./types').PredictiveAlert[]>('/api/predictive'),
      () => staticBackend.getPredictive(),
    ),
  syncCmms: (predId: string, target_system: 'SAP_PM' | 'SERVICENOW', actor: string) =>
    call(
      () =>
        reqLive<{ id: string; cmms_status: string; cmms_ticket_id: string }>(
          `/api/predictive/${encodeURIComponent(predId)}/cmms`,
          { method: 'POST', body: JSON.stringify({ target_system, actor }) },
        ),
      () => staticBackend.syncCmms(predId, target_system, actor),
    ),
  getWorkflows: () =>
    call(
      () => reqLive<import('./types').Workflow[]>('/api/workflows'),
      () => staticBackend.getWorkflows(),
    ),
  dryRunWorkflow: (wfId: string, actor: string, simulate_4eyes_approved: boolean) =>
    call(
      () =>
        reqLive<{
          workflow_id: string
          en54_safety_check: string
          trace: { node_id: string; title: string; tier: number; duration_ms: number; cumulative_ms: number; status: string; detail: string }[]
        }>(`/api/workflows/${encodeURIComponent(wfId)}/dry-run`, {
          method: 'POST',
          body: JSON.stringify({ actor, simulate_4eyes_approved }),
        }),
      () => staticBackend.dryRunWorkflow(wfId, actor, simulate_4eyes_approved),
    ),
  getConnectors: () =>
    call(
      () => reqLive<import('./types').Connector[]>('/api/connectors'),
      () => staticBackend.getConnectors(),
    ),
  toggleConnector: (id: string, installed: boolean, actor: string) =>
    call(
      () =>
        reqLive<{ id: string; installed: boolean }>(`/api/connectors/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ installed, actor }),
        }),
      () => staticBackend.toggleConnector(id, installed, actor),
    ),
  getRbac: () =>
    call(
      () => reqLive<import('./types').RbacRole[]>('/api/rbac'),
      () => staticBackend.getRbac(),
    ),
  updateRbac: (roleId: string, field: string, value: number, actor: string) =>
    call(
      () =>
        reqLive(`/api/rbac/${encodeURIComponent(roleId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ field, value, actor }),
        }),
      () => staticBackend.updateRbac(roleId, field, value, actor),
    ),
  getAudit: (limit = 60) =>
    call(
      () => reqLive<import('./types').AuditEntry[]>(`/api/audit?limit=${limit}`),
      () => staticBackend.getAudit(limit),
    ),
  verifyAudit: (tamperSeq?: number) =>
    call(
      () =>
        reqLive<import('./types').AuditVerification>(
          tamperSeq ? `/api/audit/verify?simulate_tamper_seq=${tamperSeq}` : '/api/audit/verify',
        ),
      () => staticBackend.verifyAudit(tamperSeq),
    ),
  getSystemHealth: () =>
    call(
      () =>
        reqLive<{
          status: string
          uptime_sec: number
          runtime: string
          ws_clients: number
          services: { name: string; status: string; cpu_pct: number; mem_pct: number; p95_ms: number; replicas: string }[]
          storage: { compression_ratio: string; hot_nvme_used_pct: number; worm_object_lock: string; audit_records: number; audit_intact: boolean; merkle_root: string }
          counts: { incidents: number; assets: number; sites: number }
          edge_gateways: { id: string; code: string; name: string; edge_status: string; wan_offline: boolean; wal_buffered_events: number; wal_capacity_pct: number; datapoints: number }[]
        }>('/api/health/system'),
      () => staticBackend.getSystemHealth(),
    ),
  toggleWan: (siteId: string, offline: boolean, actor: string) =>
    call(
      () =>
        reqLive<{ site_id: string; wan_offline: boolean; replayed_events: number }>(
          `/api/sites/${encodeURIComponent(siteId)}/wan`,
          { method: 'POST', body: JSON.stringify({ offline, actor }) },
        ),
      () => staticBackend.toggleWan(siteId, offline, actor),
    ),
  resetDemo: () =>
    call(
      () => reqLive('/api/demo/reset', { method: 'POST' }),
      () => staticBackend.resetDemo(),
    ),
}

export function downloadExport(kind: 'kritis-xml' | 'incidents-csv' | 'audit-proof-json', incId?: string): void {
  if (mode === 'static') {
    staticBackend.downloadExport(kind, incId)
    return
  }
  const url =
    kind === 'kritis-xml' && incId
      ? `${API_BASE}/api/reports/export/kritis-xml?inc_id=${encodeURIComponent(incId)}`
      : `${API_BASE}/api/reports/export/${kind}`
  window.location.href = url
}

export function getWsUrl(): string {
  if (API_BASE) {
    return API_BASE.replace(/^http/, 'ws') + '/ws/telemetry'
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws/telemetry`
}

export { makeStaticTelemetryTick }
