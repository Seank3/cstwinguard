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
      const res = await fetch(`${API_BASE}/healthz`, {
        headers: { Accept: 'application/json' },
      })
      const ct = (res.headers.get('content-type') || '').toLowerCase()
      // On Netlify/static hosts, SPA fallback rewrites /healthz to index.html (200 text/html) or returns 404.
      // (V2: /api/* requires authentication, so the public /healthz probe is used.)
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
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(opts?.headers || {}) },
    ...opts,
  })
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    window.dispatchEvent(new CustomEvent('cst:unauthorized'))
  }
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

const staticUnavailable = async (): Promise<never> => {
  throw new Error('Not available in static demo mode — connect the live Enterprise backend for authentication and user administration.')
}

const staticDemoUser = (username = 'demo.operator'): import('./types').AuthUser => ({
  id: 'static-demo-user',
  username,
  display_name: 'Demo Operator (Static Mode)',
  role_id: 'static-demo',
  role_name: 'Static Demo (unauthenticated)',
  tenant_id: 'tnt_cst_global_01',
  permissions: [],
})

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
  // ---- Enterprise V2 auth (live backend; static mode is unauthenticated demo) ----
  login: (username: string, password: string) =>
    call(
      () => reqLive<{ mfa_required: boolean; method?: string; pending_token?: string; user?: import('./types').AuthUser }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
      async () => ({ mfa_required: false, user: staticDemoUser(username) }),
    ),
  mfaTotpLogin: (pending_token: string, code: string) =>
    call(
      () => reqLive<{ mfa_required: boolean; user: import('./types').AuthUser }>('/api/auth/login/mfa/totp', { method: 'POST', body: JSON.stringify({ pending_token, code }) }),
      staticUnavailable,
    ),
  webauthnLoginOptions: (username?: string) =>
    call(
      () => reqLive<Record<string, unknown>>('/api/auth/login/webauthn/options', { method: 'POST', body: JSON.stringify({ username: username || null }) }),
      staticUnavailable,
    ),
  webauthnLoginVerify: (credential: Record<string, unknown>) =>
    call(
      () => reqLive<{ mfa_required: boolean; user: import('./types').AuthUser }>('/api/auth/login/webauthn/verify', { method: 'POST', body: JSON.stringify({ credential }) }),
      staticUnavailable,
    ),
  logout: () =>
    call(
      () => reqLive('/api/auth/logout', { method: 'POST' }),
      async () => ({ status: 'STATIC_DEMO_NOOP' }),
    ),
  me: () =>
    call(
      () => reqLive<import('./types').AuthUser>('/api/auth/me'),
      async () => staticDemoUser(),
    ),
  passwordResetRequest: (username: string) =>
    call(
      () => reqLive<{ status: string; message: string; delivery?: string; dev_token?: string }>('/api/auth/password-reset/request', { method: 'POST', body: JSON.stringify({ username }) }),
      async () => ({ status: 'OK', message: 'Static demo mode: password reset is disabled (no accounts).', delivery: 'disabled' }),
    ),
  passwordResetConfirm: (token: string, new_password: string) =>
    call(
      () => reqLive('/api/auth/password-reset/confirm', { method: 'POST', body: JSON.stringify({ token, new_password }) }),
      staticUnavailable,
    ),
  changePassword: (current_password: string, new_password: string) =>
    call(
      () => reqLive('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ current_password, new_password }) }),
      staticUnavailable,
    ),
  totpEnroll: () =>
    call(
      () => reqLive<{ secret: string; provisioning_uri: string; message: string }>('/api/auth/mfa/totp/enroll', { method: 'POST' }),
      staticUnavailable,
    ),
  totpConfirm: (code: string) =>
    call(
      () => reqLive('/api/auth/mfa/totp/confirm', { method: 'POST', body: JSON.stringify({ code }) }),
      staticUnavailable,
    ),
  totpDisable: (code: string) =>
    call(
      () => reqLive('/api/auth/mfa/totp/disable', { method: 'POST', body: JSON.stringify({ code }) }),
      staticUnavailable,
    ),
  webauthnRegisterOptions: () =>
    call(
      () => reqLive<Record<string, unknown>>('/api/auth/webauthn/register/options', { method: 'POST' }),
      staticUnavailable,
    ),
  webauthnRegisterVerify: (credential: Record<string, unknown>, label?: string) =>
    call(
      () => reqLive('/api/auth/webauthn/register/verify', { method: 'POST', body: JSON.stringify({ credential, label: label || null }) }),
      staticUnavailable,
    ),
  listWebauthnCredentials: () =>
    call(
      () => reqLive<Array<{ id: string; label?: string | null; created_at: string; last_used_at?: string | null }>>('/api/auth/webauthn/credentials'),
      async () => [],
    ),
  deleteWebauthnCredential: (id: string) =>
    call(
      () => reqLive(`/api/auth/webauthn/credentials/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      staticUnavailable,
    ),
  listUsers: () =>
    call(
      () => reqLive<import('./types').AuthUser[]>('/api/auth/users'),
      async () => [],
    ),
  createUser: (body: { username: string; display_name: string; password: string; role_id: string; email?: string }) =>
    call(
      () => reqLive<import('./types').AuthUser>('/api/auth/users', { method: 'POST', body: JSON.stringify(body) }),
      staticUnavailable,
    ),
  updateUser: (id: string, body: { display_name?: string; email?: string | null; role_id?: string; is_active?: boolean }) =>
    call(
      () => reqLive<import('./types').AuthUser>(`/api/auth/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
      staticUnavailable,
    ),
  revokeUserSessions: (id: string) =>
    call(
      () => reqLive(`/api/auth/users/${encodeURIComponent(id)}/revoke-sessions`, { method: 'POST' }),
      staticUnavailable,
    ),
  getWsTicket: () =>
    call(
      () => reqLive<{ ticket: string; expires_in_seconds: number }>('/api/auth/ws-ticket', { method: 'POST' }),
      async () => ({ ticket: '', expires_in_seconds: 0 }),
    ),
  // ---- Enterprise V2 four-eyes approvals ----
  getApprovals: () =>
    call(
      () => reqLive<import('./types').CommandApproval[]>('/api/commands/approvals'),
      async () => [],
    ),
  createApproval: (body: { asset_id: string; command: string; justification: string; incident_id?: string }) =>
    call(
      () => reqLive<import('./types').CommandApproval>('/api/commands/approvals', { method: 'POST', body: JSON.stringify(body) }),
      staticUnavailable,
    ),
  approvalStepupTotp: (id: string, code: string) =>
    call(
      () => reqLive<import('./types').CommandApproval>(`/api/commands/approvals/${encodeURIComponent(id)}/stepup/totp`, { method: 'POST', body: JSON.stringify({ code }) }),
      staticUnavailable,
    ),
  approvalStepupPassword: (id: string, password: string) =>
    call(
      () => reqLive<import('./types').CommandApproval>(`/api/commands/approvals/${encodeURIComponent(id)}/stepup/password`, { method: 'POST', body: JSON.stringify({ password }) }),
      staticUnavailable,
    ),
  approvalStepupWebauthnOptions: (id: string) =>
    call(
      () => reqLive<Record<string, unknown>>(`/api/commands/approvals/${encodeURIComponent(id)}/stepup/webauthn/options`, { method: 'POST' }),
      staticUnavailable,
    ),
  approvalStepupWebauthnVerify: (id: string, credential: Record<string, unknown>) =>
    call(
      () => reqLive<import('./types').CommandApproval>(`/api/commands/approvals/${encodeURIComponent(id)}/stepup/webauthn/verify`, { method: 'POST', body: JSON.stringify({ credential }) }),
      staticUnavailable,
    ),
  approveApproval: (id: string) =>
    call(
      () => reqLive<import('./types').CommandApproval>(`/api/commands/approvals/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
      staticUnavailable,
    ),
  executeApprovedCommand: (body: { asset_id: string; command: string; justification: string; incident_id?: string; approval_id?: string }) =>
    call(
      () => reqLive<{ status: string; locked_state: string; approval_id?: string; fail_safe_note: string; audit: import('./types').AuditEntry }>('/api/commands/execute', { method: 'POST', body: JSON.stringify(body) }),
      () => staticBackend.executeCommand({ ...body, actor_1: 'Static Demo', actor_1_role: 'Demo', actor_2: 'Static Demo Approver', fido2_pin: '0000' }),
    ),
  createAuditCheckpoint: () =>
    call(
      () => reqLive<Record<string, unknown>>('/api/audit/checkpoint', { method: 'POST' }),
      async () => ({ simulated: true }),
    ),
  listAuditCheckpoints: () =>
    call(
      () => reqLive<Record<string, unknown>[]>('/api/audit/checkpoints'),
      async () => [],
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

export function getWsUrl(ticket?: string): string {
  const suffix = ticket ? `?ticket=${encodeURIComponent(ticket)}` : ''
  if (API_BASE) {
    return API_BASE.replace(/^http/, 'ws') + '/ws/telemetry' + suffix
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws/telemetry${suffix}`
}

export { makeStaticTelemetryTick }
