export type ViewId =
  | 'executive'
  | 'live-ops'
  | 'ai-intel'
  | 'digital-twin'
  | 'incidents'
  | 'devices'
  | 'workflows'
  | 'predictive'
  | 'marketplace'
  | 'iam'
  | 'reports'
  | 'health'

export interface Site {
  id: string
  code: string
  name: string
  city: string
  country: string
  region: string
  vertical: string
  lat: number
  lon: number
  map_x: number
  map_y: number
  datapoints: number
  cameras: number
  health_pct: number
  risk_score: number
  energy_delta_pct: number
  energy_kw: number
  edge_status: string
  wan_offline: boolean
  wal_buffered_events: number
  wal_capacity_pct: number
  compliance_badge: string
}

export interface Asset {
  id: string
  site_id: string
  tag: string
  name: string
  domain: 'security' | 'hvac' | 'power' | 'fire' | string
  brick_class: string
  brick_confidence: number
  manufacturer: string
  model: string
  protocol: string
  floor: number
  zone: string
  pos_x: number
  pos_y: number
  pos_z: number
  status: 'ONLINE' | 'WARNING' | 'CRITICAL' | string
  health_score: number
  firmware: string
  cve_flag: string | null
  ndaa_compliant: boolean
  is_life_safety: boolean
  metric_label: string
  metric_value: number
  metric_unit: string
  locked_state: string | null
  depends_on: string[]
  last_seen: string
}

export interface RawEventItem {
  ts: string
  source: string
  type: string
  detail: string
}

export interface SopStep {
  id: string
  text: string
  mandatory: boolean
  done: boolean
}

export interface EvidenceItem {
  id: string
  name: string
  type: string
  size: string
  sha256: string
}

export interface TimelineItem {
  ts: string
  actor: string
  note: string
}

export interface Incident {
  id: string
  site_id: string
  title: string
  domain: string
  severity: 'P1' | 'P2' | 'P3' | 'P4' | string
  risk_score: number
  state: 'OPEN' | 'ACKED' | 'INVESTIGATING' | 'RESOLVED' | string
  fused_event_count: number
  noise_reduction_pct: number
  zone: string
  asset_id: string
  sop_id: string
  ai_confidence: number
  ai_summary: string
  assignee: string
  created_at: string
  sla_ack_deadline: string
  kritis_report_deadline: string | null
  kritis_applicable: boolean
  raw_events: RawEventItem[]
  sop_steps: SopStep[]
  evidence: EvidenceItem[]
  timeline: TimelineItem[]
}

export interface OverviewData {
  ts: string
  demo_notice: string
  kpis: {
    composite_risk: number
    active_incidents: number
    p1_critical: number
    fleet_uptime_pct: number
    total_datapoints: number
    total_cameras: number
    energy_delta_pct: number
    ytd_energy_savings_eur: number
    noise_reduction_pct: number
    raw_events_fused: number
    predictive_at_risk: number
    audit_intact: boolean
    audit_records: number
  }
  sites: Site[]
  recent_incidents: Incident[]
  noise_series: { day: string; raw: number; correlated: number; suppressed: number }[]
  anomaly_series: { slot: string; score: number | null; forecast: number | null; threshold: number }[]
}

export interface PredictiveAlert {
  id: string
  site_id: string
  asset_id: string
  asset_name: string
  brick_class: string
  fault_rule: string
  severity: string
  prob_30d: number
  prob_60d: number
  prob_90d: number
  rul_p10_days: number
  rul_p50_days: number
  rul_p90_days: number
  avoided_cost_eur: number
  co2_saving_kg_mo: number
  shap_drivers: { feature: string; weight: number }[]
  weibull_curve: { day: number; prob: number; p10: number; p90: number }[]
  cmms_status: string
  cmms_ticket_id: string | null
  detected_at: string
}

export interface WorkflowNode {
  id: string
  x: number
  y: number
  type: 'trigger' | 'ai' | 'action' | 'notify' | 'approval' | 'command'
  tier: number
  title: string
  sub: string
}

export interface WorkflowEdge {
  from: string
  to: string
  label: string
}

export interface Workflow {
  id: string
  name: string
  version: string
  description: string
  trigger_summary: string
  max_tier: number
  enabled: boolean
  en54_safe_verified: boolean
  runs_30d: number
  last_run_at: string
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
}

export interface Connector {
  id: string
  name: string
  publisher: string
  version: string
  category: string
  status: string
  installed: boolean
  is_conceptual: boolean
  read_only: boolean
  scorecard: string
  cve_status: string
  egress_ports: string
  license_note: string
  description: string
  sbom: { pkg: string; ver: string; lic: string }[]
}

export interface RbacRole {
  role_id: string
  role_name: string
  users_count: number
  sso_group: string
  fido2_required: boolean
  tier0_read: boolean
  tier1_sop: boolean
  tier2_soft_action: boolean
  tier3_physical_4eyes: boolean
  en54_write: boolean
  scope_sites: string
}

export interface AuditEntry {
  seq_id: number
  tenant_id: string
  occurred_at: string
  actor_id: string
  actor_role: string
  approver_id: string
  action: string
  tier: number
  target_ref: string
  payload: Record<string, unknown>
  prev_hash: string
  row_hash: string
}

export interface AuditVerification {
  intact: boolean
  total_records: number
  verified_records: number
  broken_at_seq: number | null
  broken_reason: string | null
  simulated_tamper: boolean
  head_hash: string
  merkle_root: string
  verified_at: string
}

export interface TelemetryTick {
  ingest_mps: number
  hot_path_p95_ms: number
  kafka_lag: number
  metrics: Record<string, number>
}

export interface ToastMsg {
  id: string
  tone: 'ok' | 'warn' | 'crit' | 'info'
  title: string
  detail?: string
}

export interface ActivePersona {
  name: string
  role: string
  short: string
  // V2: populated from the authenticated session user in live mode;
  // absent/undefined in static demo mode.
  user_id?: string
  username?: string
  display_name?: string
  role_id?: string
  permissions?: string[]
}

export interface AuthUser {
  id: string
  username: string
  display_name: string
  email?: string | null
  role_id: string
  role_name: string
  tenant_id: string
  permissions: string[]
  totp_enabled?: boolean
  webauthn_credentials?: number
  is_active?: boolean
  created_at?: string | null
  last_login_at?: string | null
}

export interface CommandApproval {
  id: string
  asset_id: string
  incident_id?: string | null
  command_text: string
  justification: string
  status: 'PENDING' | 'APPROVED' | 'EXECUTED' | string
  initiator_id: string
  approver_id?: string | null
  stepup_user_id?: string | null
  stepup_method?: string | null
  stepup_at?: string | null
  expires_at: string
  decided_at?: string | null
  executed_at?: string | null
  initiator?: { username: string; display_name: string } | null
  approver?: { username: string; display_name: string } | null
}
