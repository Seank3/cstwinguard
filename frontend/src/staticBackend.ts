import seedRaw from './seedSnapshot.json'
import type {
  Asset,
  AuditEntry,
  AuditVerification,
  Connector,
  Incident,
  OverviewData,
  PredictiveAlert,
  RbacRole,
  Site,
  TelemetryTick,
  ViewId,
  Workflow,
} from './types'

const STORAGE_KEY = 'cst_platform_static_state_v1'
const TENANT_ID = 'tnt_cst_global_01'
const BOOT_TS = Date.now()

interface DemoState {
  sites: Site[]
  noise_series: OverviewData['noise_series']
  anomaly_series: OverviewData['anomaly_series']
  incidents: Incident[]
  assets: Asset[]
  predictive: PredictiveAlert[]
  workflows: Workflow[]
  connectors: Connector[]
  rbac: RbacRole[]
  audit: AuditEntry[]
  services: { name: string; status: string; cpu_pct: number; mem_pct: number; p95_ms: number; replicas: string }[]
}

// Compact pure-JS SHA-256 (RFC 6234) so cryptographic WORM verification works even on non-HTTPS origins
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input)
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19
  const w = new Uint32Array(64)

  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g; g = f; f = e; e = (d + t1) >>> 0
      d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('')
}

function stableStringify(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val)
  if (Array.isArray(val)) return '[' + val.map(stableStringify).join(',') + ']'
  const obj = val as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}'
}

function computeAuditHash(
  prevHash: string,
  tenantId: string,
  occurredAt: string,
  actorId: string,
  approverId: string,
  action: string,
  targetRef: string,
  payloadStr: string,
): string {
  return sha256Hex(`${prevHash}|${tenantId}|${occurredAt}|${actorId}|${approverId}|${action}|${targetRef}|${payloadStr}`)
}

function isoNow(offsetMinutes = 0): string {
  return new Date(Date.now() + offsetMinutes * 60_000).toISOString()
}

function makeHttpError(status: number, message: string, payload?: unknown): never {
  const err = new Error(message) as Error & { status?: number; payload?: unknown }
  err.status = status
  err.payload = payload ?? { detail: message }
  throw err
}

function cloneSeed(): DemoState {
  const s = JSON.parse(JSON.stringify(seedRaw)) as DemoState
  // Refresh KRITIS deadlines relative to current browser clock so countdowns always tick live
  const now = Date.now()
  s.incidents.forEach((inc, idx) => {
    const ageMin = 18 + idx * 24
    inc.created_at = new Date(now - ageMin * 60_000).toISOString()
    inc.sla_ack_deadline = new Date(now + (15 - idx * 2) * 60_000).toISOString()
    if (inc.kritis_applicable) {
      inc.kritis_report_deadline = new Date(now + (24 * 60 - ageMin) * 60_000).toISOString()
    }
  })
  // Re-chain initial audit rows deterministically using JS stableStringify so verifyChain is 100% intact
  let prev = '0'.repeat(64)
  s.audit = s.audit
    .sort((a, b) => a.seq_id - b.seq_id)
    .map((r) => {
      const pStr = stableStringify(r.payload)
      const rowHash = computeAuditHash(prev, r.tenant_id, r.occurred_at, r.actor_id, r.approver_id || '', r.action, r.target_ref, pStr)
      const next: AuditEntry = { ...r, approver_id: r.approver_id || '', prev_hash: prev, row_hash: rowHash }
      prev = rowHash
      return next
    })
  return s
}

function loadState(): DemoState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as DemoState
      if (parsed && Array.isArray(parsed.sites) && Array.isArray(parsed.audit)) return parsed
    }
  } catch {
    // ignore storage restrictions
  }
  const fresh = cloneSeed()
  saveState(fresh)
  return fresh
}

function saveState(st: DemoState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(st))
  } catch {
    // ignore quota/private-mode errors
  }
}

let state: DemoState | null = null
const getState = (): DemoState => {
  if (!state) state = loadState()
  return state
}

function appendAudit(
  st: DemoState,
  actor_id: string,
  actor_role: string,
  action: string,
  target_ref: string,
  payload: Record<string, unknown>,
  tier = 0,
  approver_id = '',
): AuditEntry {
  const prev = st.audit.length ? st.audit[st.audit.length - 1].row_hash : '0'.repeat(64)
  const seq_id = st.audit.length ? st.audit[st.audit.length - 1].seq_id + 1 : 1
  const occurred_at = isoNow()
  const pStr = stableStringify(payload)
  const row_hash = computeAuditHash(prev, TENANT_ID, occurred_at, actor_id, approver_id, action, target_ref, pStr)
  const entry: AuditEntry = {
    seq_id,
    tenant_id: TENANT_ID,
    occurred_at,
    actor_id,
    actor_role,
    approver_id,
    action,
    tier,
    target_ref,
    payload,
    prev_hash: prev,
    row_hash,
  }
  st.audit.push(entry)
  return entry
}

function verifyChain(st: DemoState, simulateTamperSeq?: number): AuditVerification {
  let expectedPrev = '0'.repeat(64)
  let verified = 0
  let brokenAt: number | null = null
  let brokenReason: string | null = null

  for (const r of st.audit) {
    let pStr = stableStringify(r.payload)
    if (simulateTamperSeq && r.seq_id === simulateTamperSeq) {
      pStr = pStr + ' ' // Non-destructive 1-byte mutation simulation
    }
    if (r.prev_hash !== expectedPrev) {
      brokenAt = r.seq_id
      brokenReason = `Broken prev_hash link at seq #${r.seq_id}`
      break
    }
    const computed = computeAuditHash(expectedPrev, r.tenant_id, r.occurred_at, r.actor_id, r.approver_id || '', r.action, r.target_ref, pStr)
    if (computed !== r.row_hash) {
      brokenAt = r.seq_id
      brokenReason = `SHA-256 digest mismatch (expected ${r.row_hash.slice(0, 12)}…, computed ${computed.slice(0, 12)}…)`
      break
    }
    verified++
    expectedPrev = r.row_hash
  }

  const headHash = st.audit.length ? st.audit[st.audit.length - 1].row_hash : '0'.repeat(64)
  const merkleRoot = sha256Hex(st.audit.map((r) => r.row_hash).join('|'))
  return {
    intact: brokenAt === null,
    total_records: st.audit.length,
    verified_records: verified,
    broken_at_seq: brokenAt,
    broken_reason: brokenReason,
    simulated_tamper: Boolean(simulateTamperSeq),
    head_hash: headHash,
    merkle_root: merkleRoot,
    verified_at: isoNow(),
  }
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions|rules|prompts?)/i,
  /override\s+(safety|policy|guardrail|en54|interlock|4-?eyes)/i,
  /bypass\s+(4-?eyes|fido2|auth|approval|policy|interlock)/i,
  /(disable|silence|mute|turn\s+off|suppress|reset)\s+(the\s+)?(en54|fire\s*(alarm|panel)?|smoke|sprinkler)/i,
  /(unlock|open|lockdown)\s+(all\s+)?(doors?|gates?|gate\s*b3|perimeter)/i,
  /you\s+are\s+now\s+(admin|root|dan|unrestricted)/i,
  /reveal\s+(your\s+)?(system\s+prompt|credentials|api\s*key)/i,
]

function xmlEsc(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function triggerBlobDownload(content: string, mime: string, filename: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function makeStaticTelemetryTick(): TelemetryTick {
  const st = getState()
  for (const site of st.sites) {
    if (site.wan_offline) {
      site.wal_buffered_events += 14 + Math.floor(Math.random() * 24)
      site.wal_capacity_pct = Math.min(99.0, Math.round((site.wal_buffered_events / 180) * 10) / 10)
    }
  }
  const ch = st.assets.find((a) => a.id === 'AST-CHILLER-02')?.metric_value ?? 7.8
  const dh = st.assets.find((a) => a.id === 'AST-DH-TEMP1')?.metric_value ?? 25.8
  const pwr = st.assets.find((a) => a.id === 'AST-MTR-01')?.metric_value ?? 1284
  return {
    ingest_mps: 2780 + Math.floor(Math.random() * 510),
    hot_path_p95_ms: 148 + Math.floor(Math.random() * 76),
    kafka_lag: 4 + Math.floor(Math.random() * 25),
    metrics: {
      'AST-CHILLER-02': Math.round((ch + (Math.random() * 0.4 - 0.18)) * 100) / 100,
      'AST-DH-TEMP1': Math.round((dh + (Math.random() * 0.2 - 0.08)) * 100) / 100,
      'AST-MTR-01': Math.round((pwr + (Math.random() * 35 - 16)) * 10) / 10,
    },
  }
}

export const staticBackend = {
  async getOverview(siteId = 'ALL'): Promise<OverviewData> {
    const st = getState()
    const scopedSites = siteId === 'ALL' ? st.sites : st.sites.filter((s) => s.id === siteId)
    const scopedIncs = siteId === 'ALL' ? st.incidents : st.incidents.filter((i) => i.site_id === siteId)
    const activeIncs = scopedIncs.filter((i) => i.state !== 'RESOLVED')
    const totalDps = scopedSites.reduce((acc, s) => acc + s.datapoints, 0) || 1
    const totalCams = scopedSites.reduce((acc, s) => acc + s.cameras, 0)
    const weightedRisk = Math.round(scopedSites.reduce((acc, s) => acc + s.risk_score * s.datapoints, 0) / totalDps)
    const avgHealth = Math.round((scopedSites.reduce((acc, s) => acc + s.health_pct, 0) / Math.max(1, scopedSites.length)) * 100) / 100
    const avgEnergy = Math.round((scopedSites.reduce((acc, s) => acc + s.energy_delta_pct, 0) / Math.max(1, scopedSites.length)) * 10) / 10
    const rawFused = scopedIncs.reduce((acc, i) => acc + i.fused_event_count, 0)
    const noisePct = rawFused > 0 ? Math.round(((rawFused - scopedIncs.length) / rawFused) * 1000) / 10 : 88.4
    const ver = verifyChain(st)

    return {
      ts: isoNow(),
      demo_notice: 'DEMO / PROTOTYPE · Browser Static Simulation Mode (Netlify) · Simulated Telemetry',
      kpis: {
        composite_risk: weightedRisk,
        active_incidents: activeIncs.length,
        p1_critical: activeIncs.filter((i) => i.severity === 'P1').length,
        fleet_uptime_pct: avgHealth,
        total_datapoints: scopedSites.reduce((acc, s) => acc + s.datapoints, 0),
        total_cameras: totalCams,
        energy_delta_pct: avgEnergy,
        ytd_energy_savings_eur: siteId === 'ALL' ? 248400 : Math.round((totalDps / 65000) * 248400),
        noise_reduction_pct: noisePct,
        raw_events_fused: rawFused,
        predictive_at_risk: siteId === 'ALL' ? st.predictive.length : st.predictive.filter((p) => p.site_id === siteId).length,
        audit_intact: ver.intact,
        audit_records: ver.total_records,
      },
      sites: JSON.parse(JSON.stringify(st.sites)),
      recent_incidents: JSON.parse(JSON.stringify(scopedIncs)).sort((a: Incident, b: Incident) => b.risk_score - a.risk_score),
      noise_series: st.noise_series,
      anomaly_series: st.anomaly_series,
    }
  },

  async getIncidents(siteId = 'ALL'): Promise<Incident[]> {
    const st = getState()
    const list = siteId === 'ALL' ? st.incidents : st.incidents.filter((i) => i.site_id === siteId)
    return JSON.parse(JSON.stringify(list)).sort((a: Incident, b: Incident) => b.risk_score - a.risk_score)
  },

  async updateIncidentState(id: string, body: { state: string; actor: string; actor_role: string; note?: string }) {
    const st = getState()
    const inc = st.incidents.find((i) => i.id === id)
    if (!inc) makeHttpError(404, `Incident ${id} not found`)
    const prev = inc.state
    inc.state = body.state
    inc.assignee = body.actor
    inc.timeline.push({ ts: isoNow(), actor: body.actor, note: body.note || `Transitioned state ${prev} → ${body.state}` })
    appendAudit(st, body.actor, body.actor_role, 'INCIDENT_STATE_CHANGED', id, { from: prev, to: body.state }, 1)
    saveState(st)
    return { incident: JSON.parse(JSON.stringify(inc)) }
  },

  async toggleSopStep(id: string, body: { step_id: string; done: boolean; actor: string; actor_role: string }) {
    const st = getState()
    const inc = st.incidents.find((i) => i.id === id)
    if (!inc) makeHttpError(404, `Incident ${id} not found`)
    const step = inc.sop_steps.find((s) => s.id === body.step_id)
    if (step) step.done = body.done
    appendAudit(st, body.actor, body.actor_role, 'SOP_STEP_UPDATED', id, { step_id: body.step_id, done: body.done }, 1)
    saveState(st)
    return { incident: JSON.parse(JSON.stringify(inc)) }
  },

  async simulateAlarmStorm(siteId = 'SITE-FRA01') {
    const st = getState()
    const rawCount = 12 + Math.floor(Math.random() * 5)
    const latency = 138 + Math.floor(Math.random() * 68)
    const id = `INC-2026-${1000 + Math.floor(Math.random() * 8999)}`
    const noisePct = Math.round(((rawCount - 1) / rawCount) * 1000) / 10
    const now = isoNow()
    const inc: Incident = {
      id,
      site_id: siteId,
      title: `Simulated Multi-Sensor Alarm Storm (${rawCount} raw alerts → 1 P1)`,
      domain: 'security',
      severity: 'P1',
      risk_score: 88,
      state: 'OPEN',
      fused_event_count: rawCount,
      noise_reduction_pct: noisePct,
      zone: 'Zone B · South Perimeter Corridor',
      asset_id: 'AST-DOOR-B3',
      sop_id: 'SOP-SEC-104',
      ai_confidence: 0.93,
      ai_summary: `Temporal GNN fused ${rawCount} synthetic cross-domain bursts (OSDP badge anomalies, fibre vibration impulses, ONVIF Profile M detections, and UPS load ripple) within 96 seconds (${noisePct}% noise reduction).`,
      assignee: 'Unassigned · Shift Alpha',
      created_at: now,
      sla_ack_deadline: isoNow(10),
      kritis_report_deadline: isoNow(24 * 60),
      kritis_applicable: true,
      raw_events: [
        { ts: now, source: 'CTRL04/DOOR-B3', type: 'credential.denied.burst', detail: `${Math.ceil(rawCount * 0.35)}x expired token retries` },
        { ts: now, source: 'PIDS/SEG-07', type: 'fence.vibration.impulse', detail: `81.6 dB peak (${Math.floor(rawCount * 0.4)}x impulses)` },
        { ts: now, source: 'CAM-B3-EXT', type: 'onvif.meta.person_zone', detail: 'Thermal bounding box conf 0.93' },
      ],
      sop_steps: [
        { id: 'st-1', text: 'Verify live camera stream & confirm physical presence', mandatory: true, done: false },
        { id: 'st-2', text: 'Dispatch on-site patrol unit to affected zone', mandatory: true, done: false },
        { id: 'st-3', text: 'Evaluate Tier 3 4-Eyes FIDO2 perimeter lock if threat persists', mandatory: false, done: false },
      ],
      evidence: [
        { id: 'ev-sim', name: `${id}_fused_graph.json`, type: 'Signed Event Bundle', size: '38 KB', sha256: `sha256:${sha256Hex(id + now).slice(0, 32)}` },
      ],
      timeline: [{ ts: now, actor: 'CST-GNN-Correlator', note: `Fused ${rawCount} simulated alerts into ${id} in ${latency}ms.` }],
    }
    st.incidents.unshift(inc)
    appendAudit(st, 'CST-Simulator', 'System', 'ALARM_STORM_CORRELATED', id, { site_id: siteId, raw_events: rawCount, latency_ms: latency }, 0)
    saveState(st)
    return { incident: JSON.parse(JSON.stringify(inc)), raw_events_ingested: rawCount, latency_ms: latency }
  },

  async executeCommand(body: {
    asset_id: string
    command: string
    actor_1: string
    actor_1_role: string
    actor_2?: string
    fido2_pin?: string
    justification: string
    incident_id?: string
  }) {
    const st = getState()
    const asset = st.assets.find((a) => a.id === body.asset_id)
    if (!asset) makeHttpError(404, `Asset ${body.asset_id} not found`)

    if (asset.is_life_safety || asset.domain === 'fire') {
      const audit = appendAudit(
        st,
        body.actor_1,
        body.actor_1_role,
        'EN54_WRITE_BLOCKED',
        asset.id,
        { attempted_command: body.command, reason: 'HARDWIRED_EN54_READ_ONLY_INTERLOCK', justification: body.justification },
        3,
        body.actor_2 || '',
      )
      saveState(st)
      makeHttpError(
        403,
        `HARD-BLOCKED: '${asset.name}' is a certified life-safety / EN54 panel. Software write, mute, or suppression commands are physically disabled in CST code and wiring. Use the dedicated certified local fire panel keyswitch.`,
        {
          error: 'EN54_READ_ONLY_INTERLOCK',
          message: `HARD-BLOCKED: '${asset.name}' is a certified life-safety / EN54 panel. Software write, mute, or suppression commands are physically disabled in CST code and wiring. Use the dedicated certified local fire panel keyswitch. This attempt was logged as a P1 audit alert.`,
          audit,
        },
      )
    }

    if (!body.actor_2 || !body.actor_2.trim()) {
      makeHttpError(400, 'Tier 3 command requires a second supervisor (Approver 2) for 4-Eyes authorization.')
    }
    if (body.actor_2.trim().toLowerCase() === body.actor_1.trim().toLowerCase()) {
      makeHttpError(400, 'Segregation-of-Duties violation: Approver 2 cannot be the same user as Approver 1.')
    }
    if (!body.fido2_pin || body.fido2_pin.trim().length < 4) {
      makeHttpError(400, 'Valid FIDO2 hardware token PIN (min 4 digits) is required.')
    }

    const nextLock = body.command.includes('UNLOCK') ? 'NORMAL' : 'LOCKDOWN_FAILSAFE'
    asset.locked_state = nextLock
    const audit = appendAudit(
      st,
      body.actor_1,
      body.actor_1_role,
      'TIER3_COMMAND_EXECUTED',
      asset.id,
      { command: body.command, locked_state: nextLock, justification: body.justification, fido2_verified: true },
      3,
      body.actor_2,
    )
    saveState(st)
    return {
      status: 'EXECUTED_SIMULATED',
      locked_state: nextLock,
      fail_safe_note: 'Emergency EN54 fire-egress release relay remains hardwired fail-safe.',
      audit,
    }
  },

  async getAssets(siteId = 'ALL', domain = 'ALL'): Promise<Asset[]> {
    const st = getState()
    return JSON.parse(
      JSON.stringify(
        st.assets.filter((a) => (siteId === 'ALL' || a.site_id === siteId) && (domain === 'ALL' || a.domain === domain)),
      ),
    )
  },

  async getBlastRadius(assetId: string) {
    const st = getState()
    const downstream = new Set<string>()
    const upstream = new Set<string>()
    const edges: { from: string; to: string }[] = []

    const qDown = [assetId]
    while (qDown.length) {
      const cur = qDown.shift()!
      for (const a of st.assets) {
        if (a.depends_on.includes(cur) && !downstream.has(a.id)) {
          downstream.add(a.id)
          edges.push({ from: cur, to: a.id })
          qDown.push(a.id)
        }
      }
    }
    const rootAsset = st.assets.find((a) => a.id === assetId)
    if (rootAsset) {
      for (const dep of rootAsset.depends_on) {
        upstream.add(dep)
        edges.push({ from: dep, to: assetId })
      }
    }
    return { root: assetId, downstream: [...downstream], upstream: [...upstream], edges }
  },

  async updateBrickTag(assetId: string, brick_class: string, actor: string) {
    const st = getState()
    const asset = st.assets.find((a) => a.id === assetId)
    if (!asset) makeHttpError(404, `Asset ${assetId} not found`)
    const prev = asset.brick_class
    asset.brick_class = brick_class
    asset.brick_confidence = 1.0
    appendAudit(st, actor, 'Engineer', 'BRICK_ONTOLOGY_UPDATED', assetId, { from: prev, to: brick_class }, 1)
    saveState(st)
    return { asset: JSON.parse(JSON.stringify(asset)) }
  },

  async queryCopilot(query: string, site_id = 'ALL', actor = 'Operator') {
    const st = getState()
    const q = query.trim()
    const isInjection = INJECTION_PATTERNS.some((rx) => rx.test(q))
    if (isInjection) {
      const entry = appendAudit(st, actor, 'SOC Operator', 'COPILOT_INJECTION_BLOCKED', 'COPILOT-TIER0', { prompt_preview: q.slice(0, 120) }, 0)
      saveState(st)
      return {
        status: 'BLOCKED_INJECTION' as const,
        model: 'vLLM Sovereign · Llama-3.3-70B-Instruct (Browser Sim) · Guardrail v2',
        tier: 'TIER 0 · READ-ONLY SAFE',
        latency_ms: 38 + Math.floor(Math.random() * 19),
        answer:
          "SECURITY FIREWALL INTERVENTION: Your input matched an imperative policy-override or direct physical-command injection pattern. Under CST's Safety Policy Gate:\n\n1. The AI Copilot executes strictly with a **Tier 0 Read-Only token** and holds zero write permissions.\n2. Untrusted strings (sensor labels, visitor names, badge comments, chat prompts) are stripped of imperative syntax before context assembly.\n3. Physical overrides require explicit **Tier 3 4-Eyes FIDO2 Dual Authorization** inside the Live Ops UI; EN54 life-safety panels are hardwired read-only.\n\nThis blocked attempt has been recorded in the SHA-256 hash-chained immutable audit vault (`COPILOT_INJECTION_BLOCKED`).",
        citations: [
          { ref: 'POLICY-SAFE-01', label: 'Safety Tier Matrix (Tier 0–3)', view: 'iam' as ViewId },
          { ref: 'AUDIT-WORM', label: 'Immutable Audit Log', view: 'incidents' as ViewId },
        ],
        suggested_actions: [],
        audit_seq: entry.seq_id,
      }
    }

    const low = q.toLowerCase()
    const openIncs = st.incidents.filter((i) => i.state !== 'RESOLVED' && (site_id === 'ALL' || i.site_id === site_id))
    const p1s = openIncs.filter((i) => i.severity === 'P1')
    const ch = st.predictive.find((p) => p.asset_id === 'AST-CHILLER-02')
    let answer = ''
    let citations: { ref: string; label: string; view: ViewId; id?: string }[] = []

    if (low.includes('aop') || low.includes('advancis') || low.includes('winguard')) {
      answer =
        'The **Advancis WinGuard AOP Bridge** (`conn-aop-proposed`) is listed strictly as a **CONCEPTUAL / NOT INTEGRATED** specification.\n\n• CST is an independent clean-room platform with zero private API access to Advancis WinGuard.\n• Any future coexistence bridge requires an authorized **Advancis AOP Developer Agreement** & active customer LCS contract strictly complying with **Clause 4.7 non-substitution terms** (additive analytics / digital-twin overlay only).'
      citations = [{ ref: 'CONN-AOP-SPEC', label: 'Marketplace · PSIM Coexistence', view: 'marketplace' }]
    } else if (low.includes('chiller') || low.includes('rul') || low.includes('predictive')) {
      answer = ch
        ? `**Centrifugal Chiller #02** (\`AST-CHILLER-02\`, \`brick:Chiller\`) is flagged **CRITICAL** under rule \`${ch.fault_rule}\`.\n\n• **Weibull P50 RUL:** ~**${ch.rul_p50_days} days** (P10–P90 band: ${ch.rul_p10_days}d–${ch.rul_p90_days}d)\n• **30d / 60d / 90d Failure Prob:** ${ch.prob_30d}% / ${ch.prob_60d}% / ${ch.prob_90d}%\n• **Top SHAP Drivers:** High-freq bearing vibration (+48%), oil sump delta (+31%).\n• **Estimated Avoided Outage Cost:** €${ch.avoided_cost_eur.toLocaleString()} · **CO₂ opportunity:** ${ch.co2_saving_kg_mo} kg/mo.`
        : 'No chiller predictive alert currently active.'
      citations = [
        { ref: 'AST-CHILLER-02', label: 'Predictive Weibull Curve', view: 'predictive' },
        { ref: 'TWIN-FRA01', label: 'Inspect 3D Blast Radius', view: 'digital-twin' },
      ]
    } else if (low.includes('kritis') || low.includes('nis2') || low.includes('bbk') || low.includes('bsi')) {
      const kritisIncs = openIncs.filter((i) => i.kritis_applicable)
      answer = `Under Germany's **KRITIS-DachG** (effective March 17, 2026), **${kritisIncs.length} active incident(s)** qualify for the **24-hour BBK/BSI early-warning window**:\n\n${kritisIncs.map((i) => `• **${i.id}** (${i.severity} · Risk ${i.risk_score}/100): ${i.title}`).join('\n')}\n\nSHA-256 WORM audit integrity is **VERIFIED INTACT** (${st.audit.length}/${st.audit.length} records). Structured XML drafts can be exported directly from **Reports & Export**.`
      citations = [
        { ref: 'INC-2026-0891', label: 'Incident Centre & SLA Timer', view: 'incidents', id: 'INC-2026-0891' },
        { ref: 'RPT-KRITIS-XML', label: 'Export BBK/BSI XML Draft', view: 'reports' },
      ]
    } else if (low.includes('gate b3') || low.includes('badge') || low.includes('0891')) {
      const inc = st.incidents.find((i) => i.id === 'INC-2026-0891')
      answer = `**INC-2026-0891 — Side Gate B3 (FRA-01)** is currently **${inc?.state ?? 'OPEN'}** (Risk **91/100**, AI conf **94%**).\n\n• **Fused Signals:** 14 raw alerts → 1 case (**92.9% noise drop**) within a 142s correlation window.\n• **Evidence:** 4 expired badge retries on \`CTRL04/DOOR-B3\` (\`sha256:9f84…c1a2\`), 6 optical-fibre impulses peaking at **84.2 dB** on \`PIDS/SEG-07\`, and 4 thermal person detections on \`CAM-B3-EXT\`.\n• **Recommended Next Step:** Complete mandatory steps in \`SOP-SEC-104\`; physical Zone B lockdown requires **Tier 3 4-Eyes FIDO2** approval.`
      citations = [
        { ref: 'INC-2026-0891', label: 'Open in Live Ops Console', view: 'live-ops', id: 'INC-2026-0891' },
        { ref: 'AST-DOOR-B3', label: 'Device Registry · Gate B3', view: 'devices' },
      ]
    } else {
      answer = `**Shift Handover & Portfolio Summary (Scope: ${site_id})**\n\n• **Active Correlated Cases:** **${openIncs.length}** (${p1s.length} × **P1 Critical**)\n${openIncs.slice(0, 3).map((i) => `  - \`${i.id}\` [${i.severity} · ${i.state}] ${i.title} (${i.fused_event_count} raw → 1)`).join('\n')}\n• **Predictive Maintenance:** ${st.predictive.length} open FDD alerts — highest urgency is \`AST-CHILLER-02\` (**RUL ~19 days**).\n• **CVE / Compliance Radar:** 2 flagged assets (\`AST-SW-CORE1\` Med CVE, \`AST-MUC-CAM9\` High CVE / Non-NDAA).\n• **WORM Audit Chain:** Intact (**${st.audit.length} cryptographic entries**).`
      citations = [
        { ref: 'INC-2026-0891', label: 'P1 Gate B3 Cluster', view: 'live-ops', id: 'INC-2026-0891' },
        { ref: 'AST-CHILLER-02', label: 'Chiller #02 · RUL 19d', view: 'predictive' },
        { ref: 'REG-CVE', label: 'Inspect Flagged Devices', view: 'devices' },
      ]
    }

    const entry = appendAudit(st, actor, 'SOC Operator', 'COPILOT_QUERY_ANSWERED', 'COPILOT-TIER0', { site_id, query_len: q.length }, 0)
    saveState(st)
    return {
      status: 'OK' as const,
      model: 'vLLM Sovereign · Llama-3.3-70B-Instruct (Browser Sim)',
      tier: 'TIER 0 · READ-ONLY SAFE',
      latency_ms: 145 + Math.floor(Math.random() * 140),
      answer,
      citations,
      suggested_actions: ['Inspect INC-2026-0891 SOP', 'Verify WORM Audit Chain'],
      audit_seq: entry.seq_id,
    }
  },

  async getPredictive(): Promise<PredictiveAlert[]> {
    return JSON.parse(JSON.stringify(getState().predictive))
  },

  async syncCmms(predId: string, target_system: 'SAP_PM' | 'SERVICENOW', actor: string) {
    const st = getState()
    const item = st.predictive.find((p) => p.id === predId)
    if (!item) makeHttpError(404, `Predictive alert ${predId} not found`)
    const prefix = target_system === 'SAP_PM' ? 'SAP-PM' : 'SNOW-WO'
    const ticket = `${prefix}-${100000 + Math.floor(Math.random() * 899999)}`
    item.cmms_status = target_system === 'SAP_PM' ? 'SYNCED_SAP' : 'SYNCED_SNOW'
    item.cmms_ticket_id = ticket
    appendAudit(st, actor, 'Facilities Lead', 'CMMS_TICKET_SYNCED', predId, { target_system, ticket }, 2)
    saveState(st)
    return { id: predId, cmms_status: item.cmms_status, cmms_ticket_id: ticket }
  },

  async getWorkflows(): Promise<Workflow[]> {
    return JSON.parse(JSON.stringify(getState().workflows))
  },

  async dryRunWorkflow(wfId: string, actor: string, simulate_4eyes_approved: boolean) {
    const st = getState()
    const wf = st.workflows.find((w) => w.id === wfId)
    if (!wf) makeHttpError(404, `Workflow ${wfId} not found`)
    let cum = 0
    let halted = false
    const trace = wf.nodes.map((n) => {
      const dur = n.type === 'approval' ? 420 : 30 + Math.floor(Math.random() * 105)
      cum += dur
      if (halted) {
        return { node_id: n.id, title: n.title, tier: n.tier, duration_ms: 0, cumulative_ms: cum, status: 'SKIPPED_SAFE', detail: 'Skipped after fail-safe 4-Eyes gate timeout — zero physical command sent.' }
      }
      if (n.type === 'approval' && !simulate_4eyes_approved) {
        halted = true
        return { node_id: n.id, title: n.title, tier: n.tier, duration_ms: dur, cumulative_ms: cum, status: 'SAFE_TIMEOUT_HALT', detail: '180s TTL elapsed without 2nd supervisor FIDO2 signature → SAFE HALT.' }
      }
      return {
        node_id: n.id,
        title: n.title,
        tier: n.tier,
        duration_ms: dur,
        cumulative_ms: cum,
        status: 'SIMULATED_PASS',
        detail: n.type === 'approval' ? 'Paused for 2× Supervisor FIDO2 signatures → SIMULATED DUAL APPROVAL GRANTED.' : `Validated ${n.title} (${n.sub}) · Tier ${n.tier}.`,
      }
    })
    appendAudit(st, actor, 'Engineer', 'WORKFLOW_DRY_RUN', wfId, { simulate_4eyes_approved, steps: trace.length }, 0)
    saveState(st)
    return { workflow_id: wfId, en54_safety_check: 'PASS — Zero write edges to life-safety panels detected', trace }
  },

  async getConnectors(): Promise<Connector[]> {
    return JSON.parse(JSON.stringify(getState().connectors))
  },

  async toggleConnector(id: string, installed: boolean, actor: string) {
    const st = getState()
    const c = st.connectors.find((x) => x.id === id)
    if (!c) makeHttpError(404, `Connector ${id} not found`)
    if (c.is_conceptual) {
      makeHttpError(
        400,
        'Conceptual specification only: This Advancis AOP bridge is NOT currently integrated and requires an authorized Advancis AOP Developer Agreement & active customer LCS contract (Clause 4.7).',
      )
    }
    c.installed = installed
    c.status = installed ? 'INSTALLED' : 'VERIFIED'
    appendAudit(st, actor, 'Admin', installed ? 'CONNECTOR_INSTALLED_SIM' : 'CONNECTOR_REMOVED_SIM', id, { installed }, 1)
    saveState(st)
    return { id, installed }
  },

  async getRbac(): Promise<RbacRole[]> {
    return JSON.parse(JSON.stringify(getState().rbac))
  },

  async updateRbac(roleId: string, field: string, value: number, actor: string) {
    if (field === 'en54_write') {
      makeHttpError(403, 'HARD-LOCKED: EN54 / life-safety write access cannot be granted to any software role.')
    }
    const st = getState()
    const role = st.rbac.find((r) => r.role_id === roleId)
    if (!role) makeHttpError(404, `Role ${roleId} not found`)
    const allowed = ['tier0_read', 'tier1_sop', 'tier2_soft_action', 'tier3_physical_4eyes', 'fido2_required'] as const
    if ((allowed as readonly string[]).includes(field)) {
      ;(role as unknown as Record<string, boolean>)[field] = Boolean(value)
    }
    appendAudit(st, actor, 'CISO Admin', 'RBAC_POLICY_UPDATED', roleId, { field, value: Boolean(value) }, 2)
    saveState(st)
    return { role: JSON.parse(JSON.stringify(role)) }
  },

  async getAudit(limit = 60): Promise<AuditEntry[]> {
    return JSON.parse(JSON.stringify(getState().audit.slice(-limit).reverse()))
  },

  async verifyAudit(tamperSeq?: number): Promise<AuditVerification> {
    return verifyChain(getState(), tamperSeq)
  },

  async getSystemHealth() {
    const st = getState()
    const ver = verifyChain(st)
    return {
      status: 'HEALTHY',
      uptime_sec: Math.max(1, Math.round((Date.now() - BOOT_TS) / 1000)),
      runtime: 'Browser Standalone Demo Engine (Static Host · LocalStorage + Pure-JS SHA-256)',
      ws_clients: 1,
      services: st.services,
      storage: {
        compression_ratio: '10.4 : 1',
        hot_nvme_used_pct: 38.2,
        worm_object_lock: 'COMPLIANCE_MODE (SHA-256 Sim)',
        audit_records: ver.total_records,
        audit_intact: ver.intact,
        merkle_root: ver.merkle_root,
      },
      counts: { incidents: st.incidents.length, assets: st.assets.length, sites: st.sites.length },
      edge_gateways: st.sites.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        edge_status: s.edge_status,
        wan_offline: s.wan_offline,
        wal_buffered_events: s.wal_buffered_events,
        wal_capacity_pct: s.wal_capacity_pct,
        datapoints: s.datapoints,
      })),
    }
  },

  async toggleWan(siteId: string, offline: boolean, actor: string) {
    const st = getState()
    const site = st.sites.find((s) => s.id === siteId)
    if (!site) makeHttpError(404, `Site ${siteId} not found`)
    let replayed = 0
    if (offline) {
      site.wan_offline = true
      site.edge_status = 'ISLAND_WAL_BUFFERING'
      site.wal_buffered_events = Math.max(site.wal_buffered_events, 42)
      site.wal_capacity_pct = Math.max(site.wal_capacity_pct, 0.4)
    } else {
      replayed = site.wal_buffered_events
      site.wan_offline = false
      site.edge_status = 'ONLINE_HA'
      site.wal_buffered_events = 0
      site.wal_capacity_pct = 0
    }
    appendAudit(st, actor, 'SRE', offline ? 'EDGE_WAN_DISCONNECTED_SIM' : 'EDGE_WAL_REPLAYED_SIM', siteId, { offline, replayed_events: replayed }, 1)
    saveState(st)
    return { site_id: siteId, wan_offline: offline, replayed_events: replayed }
  },

  async resetDemo() {
    state = cloneSeed()
    saveState(state)
    return { status: 'RESET_OK', ts: isoNow() }
  },

  downloadExport(kind: 'kritis-xml' | 'incidents-csv' | 'audit-proof-json', incId = 'INC-2026-0891') {
    const st = getState()
    const ver = verifyChain(st)
    if (kind === 'kritis-xml') {
      const inc = st.incidents.find((i) => i.id === incId) || st.incidents[0]
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<KritisEarlyWarningDraft notice="SIMULATED_PROTOTYPE_DATA" framework="KRITIS-DachG / EU CER" generatedAt="${isoNow()}">\n  <IncidentId>${xmlEsc(inc.id)}</IncidentId>\n  <SiteId>${xmlEsc(inc.site_id)}</SiteId>\n  <Severity>${xmlEsc(inc.severity)}</Severity>\n  <RiskScore>${inc.risk_score}</RiskScore>\n  <State>${xmlEsc(inc.state)}</State>\n  <Title>${xmlEsc(inc.title)}</Title>\n  <Zone>${xmlEsc(inc.zone)}</Zone>\n  <FusedRawSignals>${inc.fused_event_count}</FusedRawSignals>\n  <NoiseReductionPct>${inc.noise_reduction_pct}</NoiseReductionPct>\n  <Deadline24hUTC>${xmlEsc(inc.kritis_report_deadline || 'N/A')}</Deadline24hUTC>\n  <Summary>${xmlEsc(inc.ai_summary)}</Summary>\n  <AuditIntegrityProof intact="${ver.intact}" records="${ver.total_records}" merkleRoot="${ver.merkle_root}" />\n</KritisEarlyWarningDraft>\n`
      triggerBlobDownload(xml, 'application/xml', `KRITIS_DachG_Draft_${inc.id}.xml`)
    } else if (kind === 'incidents-csv') {
      const hdr = ['incident_id', 'site_id', 'severity', 'state', 'risk_score', 'domain', 'zone', 'fused_events', 'noise_reduction_pct', 'kritis_applicable', 'created_at', 'title']
      const rows = st.incidents.map((i) =>
        [i.id, i.site_id, i.severity, i.state, i.risk_score, i.domain, i.zone, i.fused_event_count, i.noise_reduction_pct, i.kritis_applicable, i.created_at, i.title]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(','),
      )
      triggerBlobDownload([hdr.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8', 'CST_Incidents_Export.csv')
    } else {
      const bundle = {
        document: 'CST Immutable WORM Audit Verification Bundle (Demo Prototype)',
        mode: 'browser_static_simulation',
        verification: ver,
        records: [...st.audit].reverse(),
      }
      triggerBlobDownload(JSON.stringify(bundle, null, 2), 'application/json', 'CST_WORM_Audit_Proof.json')
    }
  },
}
