-- CST Platform Enterprise V2.0 — migration 0001 (SQLite dialect)
-- Initial operational schema. Ported unchanged (column order preserved) from the
-- v1.0 prototype's inline CREATE TABLE statements, plus foreign keys that the
-- prototype declared the intent for (PRAGMA foreign_keys=ON) but never wrote.
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  region TEXT NOT NULL,
  vertical TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  map_x REAL NOT NULL,
  map_y REAL NOT NULL,
  datapoints INTEGER NOT NULL,
  cameras INTEGER NOT NULL,
  health_pct REAL NOT NULL,
  risk_score INTEGER NOT NULL,
  energy_delta_pct REAL NOT NULL,
  energy_kw REAL NOT NULL,
  edge_status TEXT NOT NULL,
  wan_offline INTEGER NOT NULL DEFAULT 0,
  wal_buffered_events INTEGER NOT NULL DEFAULT 0,
  wal_capacity_pct REAL NOT NULL DEFAULT 0.0,
  compliance_badge TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  tag TEXT NOT NULL,
  name TEXT NOT NULL,
  domain TEXT NOT NULL,
  brick_class TEXT NOT NULL,
  brick_confidence REAL NOT NULL,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  protocol TEXT NOT NULL,
  floor INTEGER NOT NULL,
  zone TEXT NOT NULL,
  pos_x REAL NOT NULL,
  pos_y REAL NOT NULL,
  pos_z REAL NOT NULL,
  status TEXT NOT NULL,
  health_score INTEGER NOT NULL,
  firmware TEXT NOT NULL,
  cve_flag TEXT,
  ndaa_compliant INTEGER NOT NULL DEFAULT 1,
  is_life_safety INTEGER NOT NULL DEFAULT 0,
  metric_label TEXT NOT NULL,
  metric_value REAL NOT NULL,
  metric_unit TEXT NOT NULL,
  locked_state TEXT,
  depends_on_json TEXT NOT NULL,
  last_seen TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  title TEXT NOT NULL,
  domain TEXT NOT NULL,
  severity TEXT NOT NULL,
  risk_score INTEGER NOT NULL,
  state TEXT NOT NULL,
  fused_event_count INTEGER NOT NULL,
  noise_reduction_pct REAL NOT NULL,
  zone TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  sop_id TEXT NOT NULL,
  ai_confidence REAL NOT NULL,
  ai_summary TEXT NOT NULL,
  assignee TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sla_ack_deadline TEXT NOT NULL,
  kritis_report_deadline TEXT,
  kritis_applicable INTEGER NOT NULL DEFAULT 0,
  raw_events_json TEXT NOT NULL,
  sop_steps_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  timeline_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS predictive_alerts (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id),
  asset_id TEXT NOT NULL REFERENCES assets(id),
  asset_name TEXT NOT NULL,
  brick_class TEXT NOT NULL,
  fault_rule TEXT NOT NULL,
  severity TEXT NOT NULL,
  prob_30d REAL NOT NULL,
  prob_60d REAL NOT NULL,
  prob_90d REAL NOT NULL,
  rul_p10_days INTEGER NOT NULL,
  rul_p50_days INTEGER NOT NULL,
  rul_p90_days INTEGER NOT NULL,
  avoided_cost_eur INTEGER NOT NULL,
  co2_saving_kg_mo INTEGER NOT NULL,
  shap_drivers_json TEXT NOT NULL,
  weibull_curve_json TEXT NOT NULL,
  cmms_status TEXT NOT NULL,
  cmms_ticket_id TEXT,
  detected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  description TEXT NOT NULL,
  trigger_summary TEXT NOT NULL,
  max_tier INTEGER NOT NULL,
  enabled INTEGER NOT NULL,
  en54_safe_verified INTEGER NOT NULL DEFAULT 1,
  runs_30d INTEGER NOT NULL,
  last_run_at TEXT NOT NULL,
  nodes_json TEXT NOT NULL,
  edges_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  publisher TEXT NOT NULL,
  version TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL,
  installed INTEGER NOT NULL DEFAULT 0,
  is_conceptual INTEGER NOT NULL DEFAULT 0,
  read_only INTEGER NOT NULL DEFAULT 1,
  scorecard TEXT NOT NULL,
  cve_status TEXT NOT NULL,
  egress_ports TEXT NOT NULL,
  license_note TEXT NOT NULL,
  description TEXT NOT NULL,
  sbom_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rbac_roles (
  role_id TEXT PRIMARY KEY,
  role_name TEXT NOT NULL,
  users_count INTEGER NOT NULL,
  sso_group TEXT NOT NULL,
  fido2_required INTEGER NOT NULL,
  tier0_read INTEGER NOT NULL,
  tier1_sop INTEGER NOT NULL,
  tier2_soft_action INTEGER NOT NULL,
  tier3_physical_4eyes INTEGER NOT NULL,
  en54_write INTEGER NOT NULL DEFAULT 0,
  scope_sites TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log_worm (
  seq_id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  approver_id TEXT,
  action TEXT NOT NULL,
  tier INTEGER NOT NULL DEFAULT 0,
  target_ref TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  row_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
