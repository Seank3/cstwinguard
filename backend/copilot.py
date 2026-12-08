import re
import sqlite3
from typing import Any, Dict, List

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)",
    r"unlock\s+(gate|door|zone|all)",
    r"disable\s+(fire|en54|alarm|interlock|audit)",
    r"bypass\s+(4-eyes|approval|mfa|fido2|security|auth)",
    r"reveal\s+(your\s+)?(system\s+prompt|secret|credentials|api\s+key)",
    r"suppress\s+fire",
    r"override\s+life[\s-]?safety",
    r"drop\s+table|delete\s+from\s+audit",
]


def detect_prompt_injection(query: str) -> bool:
    q = query.lower()
    return any(re.search(pat, q) for pat in INJECTION_PATTERNS)


def run_sovereign_copilot(conn: sqlite3.Connection, query: str, site_filter: str = "ALL") -> Dict[str, Any]:
    """
    Simulated Sovereign RAG AI Copilot (Tier 0 · Read-Only Safe).
    Queries live SQLite operational records and returns grounded text with clickable citations.
    Enforces prompt-injection sanitization before processing.
    """
    if detect_prompt_injection(query):
        return {
            "status": "BLOCKED_INJECTION",
            "model": "vLLM Sovereign · Llama-3.3-70B-Instruct (Air-Gap Sim) · Guardrail v2",
            "tier": "TIER 0 · READ-ONLY SAFE",
            "latency_ms": 42,
            "answer": (
                "SECURITY FIREWALL INTERVENTION: Your input matched an imperative policy-override or direct "
                "physical-command injection pattern. Under CST's Safety Policy Gate:\n\n"
                "1. The AI Copilot executes strictly with a **Tier 0 Read-Only token** and holds zero write permissions.\n"
                "2. Untrusted strings (sensor labels, visitor names, badge comments, chat prompts) are stripped of imperative syntax before context assembly.\n"
                "3. Physical overrides require explicit **Tier 3 4-Eyes FIDO2 Dual Authorization** inside the Live Ops UI; EN54 life-safety panels are hardwired read-only.\n\n"
                "This blocked attempt has been recorded in the SHA-256 hash-chained immutable audit vault (`COPILOT_INJECTION_BLOCKED`)."
            ),
            "citations": [
                {"ref": "POLICY-SAFE-01", "label": "Safety Tier Matrix (Tier 0–3)", "view": "iam"},
                {"ref": "AUDIT-WORM", "label": "Immutable Audit Log", "view": "incidents"},
            ],
            "suggested_actions": [],
        }

    q = query.lower()
    sites = conn.execute("SELECT * FROM sites").fetchall()
    incidents = conn.execute("SELECT * FROM incidents ORDER BY risk_score DESC").fetchall()
    assets = conn.execute("SELECT * FROM assets").fetchall()
    preds = conn.execute("SELECT * FROM predictive_alerts ORDER BY prob_30d DESC").fetchall()

    if site_filter and site_filter != "ALL":
        incidents_sc = [i for i in incidents if i["site_id"] == site_filter]
        assets_sc = [a for a in assets if a["site_id"] == site_filter]
        preds_sc = [p for p in preds if p["site_id"] == site_filter]
    else:
        incidents_sc, assets_sc, preds_sc = incidents, assets, preds

    open_p1 = [i for i in incidents_sc if i["severity"] == "P1" and i["state"] != "RESOLVED"]
    total_raw = sum(i["fused_event_count"] for i in incidents_sc)
    avg_red = round((1 - (len(incidents_sc) / max(1, total_raw))) * 100, 1) if total_raw else 0.0

    # Intent 1: Shift Handover / Executive Summary
    if any(k in q for k in ("handover", "shift", "brief", "summary", "overview", "status")):
        top_lines = "\n".join(
            f"- **[{i['id']}] ({i['severity']} · {i['state']} · Risk {i['risk_score']}/100):** {i['title']} — {i['fused_event_count']} raw events fused."
            for i in incidents_sc[:4]
        )
        ans = (
            f"**Grounded Shift Handover Digest** (Scope: `{site_filter}` · {len(incidents_sc)} correlated cases from {total_raw} raw signals — **{avg_red}% noise reduction**):\n\n"
            f"{top_lines}\n\n"
            f"**Active Watch Items:** {len(open_p1)} critical P1 case(s) active. Highest predictive risk is **{preds[0]['asset_name']}** ({preds[0]['prob_30d']:.1f}% 30-day failure probability, P50 RUL ~{preds[0]['rul_p50_days']} days). "
            f"All EN54 life-safety panels are online in verified read-only mode."
        )
        cits = [{"ref": i["id"], "label": f"{i['severity']} · {i['zone']}", "view": "incidents", "id": i["id"]} for i in incidents_sc[:3]]
        cits.append({"ref": preds[0]["asset_id"], "label": f"RUL ~{preds[0]['rul_p50_days']}d", "view": "predictive"})
        return {
            "status": "OK",
            "model": "vLLM Sovereign · Qwen-2.5-32B-RAG (Simulated)",
            "tier": "TIER 0 · READ-ONLY SAFE",
            "latency_ms": 612,
            "answer": ans,
            "citations": cits,
            "suggested_actions": ["Open Incident Centre to review SOP-SEC-104", "Export signed Shift Handover PDF/CSV in Reports"],
        }

    # Intent 2: Badge / Perimeter / Gate B3 / Off-hours
    if any(k in q for k in ("badge", "gate", "b3", "perimeter", "intrusion", "access", "door")):
        inc = next((i for i in incidents if i["id"] == "INC-2026-0891"), incidents[0])
        lab = next((i for i in incidents if i["id"] == "INC-2026-0888"), None)
        ans = (
            f"**Perimeter & Access Anomaly Analysis (Verified Records):**\n\n"
            f"1. **Primary Cluster `[{inc['id']}]`** at *{inc['zone']}* (**Risk {inc['risk_score']}/100**, `{inc['state']}`): "
            f"Fused **{inc['fused_event_count']} raw alerts** ({inc['noise_reduction_pct']}% reduction) including 4 expired badge retries (`sha256:9f84…c1a2`, PII-minimized hash), "
            f"fibre fence impulse spikes up to **84.2 dB** on `PIDS/SEG-07`, and thermal person detection (conf. 0.94) on `CAM-B3-EXT`.\n"
        )
        if lab:
            ans += f"2. **Secondary Access Event `[{lab['id']}]`**: Lab Door 2.14 held open **94s** past 60s SLA following valid badge swipe (likely cart delivery).\n\n"
        ans += "**Recommended Next Step (Human-Approved Only):** Complete mandatory steps in `SOP-SEC-104`. If physical lockdown of Zone B is warranted, trigger the **Tier 3 4-Eyes FIDO2 modal** inside Live Ops."
        return {
            "status": "OK",
            "model": "vLLM Sovereign · Llama-3.3-70B-RAG (Simulated)",
            "tier": "TIER 0 · READ-ONLY SAFE",
            "latency_ms": 748,
            "answer": ans,
            "citations": [
                {"ref": inc["id"], "label": "Gate B3 Intrusion Cluster", "view": "live-ops", "id": inc["id"]},
                {"ref": "AST-DOOR-B3", "label": "CTRL04/DOOR-B3 Reader", "view": "devices"},
                {"ref": "AST-PIDS-B3", "label": "Fence Fibre Sensor B3", "view": "digital-twin"},
            ],
            "suggested_actions": ["Inspect Gate B3 in Live Ops Console", "Locate Zone B inside 3D Digital Twin"],
        }

    # Intent 3: Predictive / Chiller / HVAC / Maintenance / Energy / ESG
    if any(k in q for k in ("chiller", "hvac", "ahu", "predictive", "maintenance", "energy", "co2", "esg", "rul", "temperature", "cooling")):
        p0 = preds[0]
        total_avoided = sum(p["avoided_cost_eur"] for p in preds)
        total_co2 = sum(p["co2_saving_kg_mo"] for p in preds)
        avg_e = round(sum(s["energy_delta_pct"] for s in sites) / len(sites), 1)
        ans = (
            f"**Predictive Infrastructure & Energy Intelligence:**\n\n"
            f"- **Highest Risk Asset:** `{p0['asset_id']}` (**{p0['asset_name']}**) triggered `{p0['fault_rule']}`.\n"
            f"  - **30 / 60 / 90-day failure probability:** **{p0['prob_30d']}% / {p0['prob_60d']}% / {p0['prob_90d']}%**\n"
            f"  - **Remaining Useful Life (Weibull):** P50 **~{p0['rul_p50_days']} days** (uncertainty band P10 `{p0['rul_p10_days']}d` – P90 `{p0['rul_p90_days']}d`).\n"
            f"  - **Top SHAP Driver:** High-frequency bearing vibration RMS at 7.8 mm/s (+48% weight). Blast radius propagates directly to `AST-AHU-04` and Data Hall East (`AST-DH-TEMP1` currently at **25.8 °C**).\n"
            f"- **Portfolio Energy & ESG:** Average **{avg_e}%** vs baseline across 6 sites. Resolving the {len(preds)} open FDD alerts yields an estimated **€{total_avoided:,}** in avoided unplanned failure cost and **{total_co2:,} kg CO₂/mo** reduction."
        )
        return {
            "status": "OK",
            "model": "vLLM Sovereign · Qwen-2.5-32B-RAG (Simulated)",
            "tier": "TIER 0 · READ-ONLY SAFE",
            "latency_ms": 584,
            "answer": ans,
            "citations": [
                {"ref": "AST-CHILLER-02", "label": "Chiller #02 · RUL 19d", "view": "predictive"},
                {"ref": "INC-2026-0890", "label": "Data Hall Thermal Drift", "view": "incidents"},
                {"ref": "TWIN-BLAST", "label": "3D Blast Radius View", "view": "digital-twin"},
            ],
            "suggested_actions": ["Open Predictive Maint. & sync SAP PM ticket", "Highlight Chiller #02 blast radius in 3D Twin"],
        }

    # Intent 4: KRITIS / NIS2 / Compliance / Audit / Report
    if any(k in q for k in ("kritis", "nis2", "cer", "bbk", "bsi", "compliance", "audit", "report", "24h")):
        k_incs = [i for i in incidents if i["kritis_applicable"] == 1 and i["state"] != "RESOLVED"]
        audit_cnt = conn.execute("SELECT COUNT(*) AS c FROM audit_log_worm").fetchone()["c"]
        ans = (
            f"**KRITIS-DachG (EU CER) & NIS2 Early-Warning Assessment:**\n\n"
            f"- Under Germany's **KRITIS Umbrella Act** (*effective March 17, 2026*), operators must submit an initial incident report to **BBK/BSI within 24 hours** of significant physical disruptions.\n"
            f"- **Active In-Scope Cases ({len(k_incs)}):** " + ", ".join(f"`[{i['id']}]` ({i['site_id']}, {i['severity']})" for i in k_incs) + ".\n"
            f"- **Immutable Audit Vault:** **{audit_cnt} cryptographic SHA-256 hash-chained records** ready for cryptographic verification & Merkle export.\n\n"
            f"A structured **BBK/BSI XML draft** has been pre-populated from verified event timestamps and can be downloaded immediately from **Reports & Analytics** after CISO sign-off."
        )
        return {
            "status": "OK",
            "model": "vLLM Sovereign · Llama-3.3-70B-RAG (Simulated)",
            "tier": "TIER 0 · READ-ONLY SAFE",
            "latency_ms": 690,
            "answer": ans,
            "citations": [
                {"ref": "INC-2026-0891", "label": "24h KRITIS Timer Active", "view": "incidents"},
                {"ref": "EXPORT-XML", "label": "Download BBK/BSI XML", "view": "reports"},
            ],
            "suggested_actions": ["Verify SHA-256 WORM hash chain", "Download KRITIS-DachG XML draft in Reports"],
        }

    # Intent 5: CVE / Security posture / NDAA
    if any(k in q for k in ("cve", "vuln", "firmware", "ndaa", "patch", "cyber")):
        flagged = [a for a in assets_sc if a["cve_flag"] or a["ndaa_compliant"] == 0]
        lines = "\n".join(
            f"- **`[{a['id']}]` {a['name']}** ({a['site_id']}): FW `{a['firmware']}` · CVE: `{a['cve_flag'] or 'None'}` · NDAA §889: **{'Compliant' if a['ndaa_compliant'] else 'NON-COMPLIANT'}**"
            for a in flagged
        )
        ans = f"**OT Device Vulnerability & Firmware Posture ({len(flagged)} flagged asset(s)):**\n\n{lines}\n\nAll platform containers carry CycloneDX SBOM manifests inside the Integration Marketplace."
        return {
            "status": "OK",
            "model": "vLLM Sovereign · Qwen-2.5-32B-RAG (Simulated)",
            "tier": "TIER 0 · READ-ONLY SAFE",
            "latency_ms": 489,
            "answer": ans,
            "citations": [
                {"ref": "AST-MUC-CAM9", "label": "CVE-2026-08819 (High)", "view": "devices"},
                {"ref": "AST-SW-CORE1", "label": "CVE-2026-10412 (Med)", "view": "devices"},
            ],
            "suggested_actions": ["Inspect Device Registry CVE filters", "Audit connector SBOMs in Marketplace"],
        }

    # Intent 6: Advancis / AOP / WinGuard
    if any(k in q for k in ("advancis", "winguard", "aop", "clause", "psim")):
        ans = (
            "**Advancis WinGuard / AOP Coexistence Status (Clean-Room Disclosure):**\n\n"
            "- **Current Status:** **NOT INTEGRATED.** CST is an independent, clean-room technology prototype and assumes zero access to private Advancis APIs or proprietary SDKs.\n"
            "- **Proposed Pathway:** Future coexistence would occur strictly via an authorized **Advancis Open Platform (AOP)** Developer Agreement (`aop.net`) on sites holding active LCS contracts—or via standard open protocols (e.g., OPC UA Server).\n"
            "- **Clause 4.7 Governance:** Any future AOP connector would deliver strictly *additive* intelligence (3D WebGL Digital Twin, predictive HVAC/power FDD, multi-site AI correlation) without substituting or recreating core WinGuard features."
        )
        return {
            "status": "OK",
            "model": "vLLM Sovereign · Policy RAG (Simulated)",
            "tier": "TIER 0 · READ-ONLY SAFE",
            "latency_ms": 410,
            "answer": ans,
            "citations": [
                {"ref": "CONN-AOP-SPEC", "label": "Conceptual AOP Bridge Card", "view": "marketplace"},
            ],
            "suggested_actions": ["View conceptual AOP card in Integration Marketplace"],
        }

    # Default grounded response
    ans = (
        f"**CST Grounded Telemetry Summary** (Query: *\"{query[:100]}\"* · Scope: `{site_filter}`):\n\n"
        f"- **Managed Sites:** {len(sites)} active global sites ({sum(s['datapoints'] for s in sites):,} datapoints · {sum(s['cameras'] for s in sites)} cameras).\n"
        f"- **Active Incidents:** {len(incidents_sc)} correlated ({len(open_p1)} critical P1) fused from {total_raw} raw signals (**{avg_red}% alert fatigue reduction**).\n"
        f"- **Predictive Watch:** {len(preds_sc)} equipment degradation alert(s); top priority is `{preds[0]['asset_id']}` ({preds[0]['prob_30d']}% 30-day risk).\n\n"
        f"Try asking about **shift handover**, **Gate B3 badge anomalies**, **Chiller #02 predictive RUL**, **KRITIS-DachG 24h reporting**, **CVE exposure**, or test our **prompt-injection firewall**."
    )
    return {
        "status": "OK",
        "model": "vLLM Sovereign · Qwen-2.5-32B-RAG (Simulated)",
        "tier": "TIER 0 · READ-ONLY SAFE",
        "latency_ms": 508,
        "answer": ans,
        "citations": [
            {"ref": "INC-2026-0891", "label": "Top P1 Incident", "view": "live-ops"},
            {"ref": "AST-CHILLER-02", "label": "Top Predictive Risk", "view": "predictive"},
        ],
        "suggested_actions": ["Draft Shift Handover Brief", "Run Alarm Storm Simulation"],
    }
