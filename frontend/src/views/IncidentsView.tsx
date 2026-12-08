import React, { useEffect, useMemo, useState } from 'react'
import {
  ShieldCheck,
  ShieldAlert,
  Clock,
  FileCode2,
  Download,
  Lock,
  CheckCircle2,
  AlertOctagon,
  RefreshCw,
} from 'lucide-react'
import { api, downloadExport } from '../api'
import { AuditEntry, AuditVerification, Incident } from '../types'

interface Props {
  incidents: Incident[]
  selectedIncId: string | null
  onSelectInc: (id: string) => void
  onToast: (tone: 'ok' | 'warn' | 'crit' | 'info', title: string, detail?: string) => void
}

function formatCountdown(deadlineIso: string | null, nowMs: number): string {
  if (!deadlineIso) return 'N/A'
  const diff = new Date(deadlineIso).getTime() - nowMs
  if (diff <= 0) return 'EXPIRED'
  const h = Math.floor(diff / 3600000)
  const m = Math.floor((diff % 3600000) / 60000)
  const s = Math.floor((diff % 60000) / 1000)
  return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`
}

export const IncidentsView: React.FC<Props> = ({
  incidents,
  selectedIncId,
  onSelectInc,
  onToast,
}) => {
  const [nowMs, setNowMs] = useState(Date.now())
  const [auditRows, setAuditRows] = useState<AuditEntry[]>([])
  const [verification, setVerification] = useState<AuditVerification | null>(null)
  const [checking, setChecking] = useState(false)

  const activeInc = useMemo(
    () => incidents.find((i) => i.id === selectedIncId) || incidents[0] || null,
    [incidents, selectedIncId],
  )

  const loadAudit = async (tamperSeq?: number) => {
    setChecking(true)
    try {
      const [rows, ver] = await Promise.all([api.getAudit(40), api.verifyAudit(tamperSeq)])
      setAuditRows(rows)
      setVerification(ver)
      if (tamperSeq) {
        onToast('crit', 'Tamper Detected (Simulation)', `1-bit edit broke SHA-256 chain at seq #${ver.broken_at_seq}`)
      }
    } catch (e: unknown) {
      onToast('crit', 'Audit verification failed', (e as Error).message)
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    loadAudit()
    const t = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(t)
  }, [incidents.length])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Incident Management &amp; Immutable Audit Vault
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft border border-cst-teal/30">
              05 · KRITIS / WORM
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Chain-of-custody cases, locked GDPR-blurred evidence, 24h BBK/BSI countdown &amp; live SHA-256 hash chain
          </p>
        </div>
        <div className="flex items-center gap-2">
          {activeInc && (
            <button
              onClick={() => downloadExport('kritis-xml', activeInc.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cst-teal text-[#06131a] hover:bg-cst-tealSoft"
            >
              <FileCode2 className="w-3.5 h-3.5" /> Export BBK/BSI XML
            </button>
          )}
          <button
            onClick={() => downloadExport('audit-proof-json')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-cst-borderHi text-cst-ink hover:bg-white/5"
          >
            <Download className="w-3.5 h-3.5" /> Download Audit Proof
          </button>
        </div>
      </div>

      {/* Case Selector Strip */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {incidents.map((i) => (
          <button
            key={i.id}
            onClick={() => onSelectInc(i.id)}
            className={`shrink-0 px-3 py-2 rounded-lg border text-left transition ${
              activeInc?.id === i.id
                ? 'bg-cst-elev border-cst-teal'
                : 'bg-cst-panel border-cst-border hover:border-cst-borderHi'
            }`}
          >
            <div className="flex items-center gap-2 text-[10px] font-mono">
              <span
                className={`px-1.5 py-0.5 rounded font-bold ${
                  i.severity === 'P1' ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'
                }`}
              >
                {i.severity}
              </span>
              <span className="text-cst-tealSoft font-semibold">{i.id}</span>
              <span className="text-cst-dim">{i.state}</span>
            </div>
            <div className="text-[11px] font-medium text-cst-ink mt-1 max-w-[230px] truncate">{i.title}</div>
          </button>
        ))}
      </div>

      {activeInc && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          {/* Case Header & Chronological Timeline */}
          <div className="xl:col-span-7 cst-card p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-cst-border">
              <div>
                <div className="flex items-center gap-2 text-xs font-mono">
                  <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 font-bold">{activeInc.severity}</span>
                  <span className="text-cst-tealSoft font-bold">{activeInc.id}</span>
                  <span className="text-cst-muted">· {activeInc.site_id} · {activeInc.zone}</span>
                </div>
                <h2 className="text-sm font-bold text-cst-ink mt-1.5">{activeInc.title}</h2>
              </div>

              {activeInc.kritis_applicable && (
                <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/35 text-right">
                  <div className="text-[9.5px] font-mono uppercase text-amber-300 flex items-center justify-end gap-1">
                    <Clock className="w-3 h-3" /> KRITIS-DachG 24h SLA
                  </div>
                  <div className="text-sm font-mono font-bold tabular text-amber-200 mt-0.5">
                    {formatCountdown(activeInc.kritis_report_deadline, nowMs)}
                  </div>
                </div>
              )}
            </div>

            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-cst-dim mb-1.5">
                Fused Raw Event Sub-Log ({activeInc.fused_event_count} raw → 1 case · −{activeInc.noise_reduction_pct}% noise)
              </div>
              <div className="rounded-lg border border-cst-border overflow-hidden text-[11px]">
                <table className="w-full">
                  <thead className="bg-cst-elev text-[9.5px] font-mono text-cst-dim uppercase">
                    <tr>
                      <th className="text-left px-2.5 py-1.5">Source</th>
                      <th className="text-left px-2.5 py-1.5">Event Type</th>
                      <th className="text-left px-2.5 py-1.5">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cst-border/60 font-mono text-[10px]">
                    {activeInc.raw_events.map((ev, idx) => (
                      <tr key={idx}>
                        <td className="px-2.5 py-1.5 text-cst-tealSoft whitespace-nowrap">{ev.source}</td>
                        <td className="px-2.5 py-1.5 text-cst-ink whitespace-nowrap">{ev.type}</td>
                        <td className="px-2.5 py-1.5 text-cst-muted font-sans text-[11px]">{ev.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-cst-dim mb-1.5">
                Chain-of-Custody Timeline
              </div>
              <div className="space-y-2 border-l-2 border-cst-borderHi pl-3 ml-1">
                {activeInc.timeline.map((t, idx) => (
                  <div key={idx} className="text-xs">
                    <div className="flex items-center gap-2 text-[10px] font-mono text-cst-dim">
                      <span className="text-cst-tealSoft">{t.ts.replace('T', ' ').slice(0, 19)}Z</span>
                      <span>·</span>
                      <span className="text-cst-ink font-semibold">{t.actor}</span>
                    </div>
                    <div className="text-cst-muted mt-0.5 leading-snug">{t.note}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Evidence Vault */}
          <div className="xl:col-span-5 cst-card p-4 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-cst-border">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-cst-tealSoft" /> Locked Evidence Vault (S3 WORM Sim)
              </h2>
              <span className="text-[10px] font-mono text-emerald-400">SHA-256 Sealed</span>
            </div>
            {activeInc.evidence.length > 0 ? (
              <div className="space-y-2">
                {activeInc.evidence.map((ev) => (
                  <div key={ev.id} className="cst-elev p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-cst-ink">{ev.name}</span>
                      <span className="font-mono text-[10px] text-cst-dim">{ev.size}</span>
                    </div>
                    <div className="text-[10.5px] text-cst-tealSoft">{ev.type}</div>
                    <div className="font-mono text-[9.5px] text-cst-dim bg-cst-base px-2 py-1 rounded truncate">
                      sha256:{ev.sha256}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="cst-elev p-6 text-center text-xs text-cst-dim">
                No locked forensic video clips attached to this case yet. Clips are exported on demand (metadata-first architecture).
              </div>
            )}

            <div className="p-3 rounded-lg bg-cst-base border border-cst-border text-[11px] text-cst-muted leading-relaxed">
              <strong className="text-cst-ink">Privacy by Design (GDPR):</strong> Bystander faces and non-involved license plates are blurred at the Edge Media Relay before export; badge identifiers are stored as salted SHA-256 hashes.
            </div>
          </div>
        </div>
      )}

      {/* LIVE CRYPTOGRAPHIC SHA-256 HASH-CHAINED AUDIT VAULT */}
      <div className="cst-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink flex items-center gap-2">
              Cryptographic SHA-256 Hash-Chained Audit Log (<code>audit_log_worm</code>)
            </h2>
            <p className="text-[11px] text-cst-dim">
              Append-only SQLite ledger where every row commits <code>sha256(prev_hash | actor | approver | action | payload)</code>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => loadAudit()}
              disabled={checking}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} /> Verify Full Chain
            </button>
            <button
              onClick={() => loadAudit(Math.max(1, Math.min(3, auditRows[0]?.seq_id || 1)))}
              disabled={checking || auditRows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-red-500/15 border border-red-500/35 text-red-300 hover:bg-red-500/25"
            >
              <AlertOctagon className="w-3.5 h-3.5" /> Simulate 1-Bit Tamper
            </button>
          </div>
        </div>

        {verification && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
              verification.intact
                ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
                : 'bg-red-950/50 border-red-500/60 text-red-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {verification.intact ? (
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
              )}
              <span>
                {verification.intact ? (
                  <>
                    <strong>CHAIN VERIFIED INTACT:</strong> {verification.verified_records} / {verification.total_records} records passed cryptographic recomputation.
                  </>
                ) : (
                  <>
                    <strong>TAMPER DETECTED (NON-DESTRUCTIVE SIM) at seq #{verification.broken_at_seq}:</strong>{' '}
                    {verification.broken_reason}
                  </>
                )}
              </span>
            </div>
            <span className="font-mono text-[10px] opacity-85">
              Merkle: {verification.merkle_root.slice(0, 16)}…
            </span>
          </div>
        )}

        <div className="overflow-x-auto max-h-[260px] overflow-y-auto border border-cst-border rounded-lg">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-cst-elev text-[9.5px] font-mono uppercase text-cst-dim border-b border-cst-border">
              <tr>
                <th className="text-left px-2.5 py-2">Seq</th>
                <th className="text-left px-2.5 py-2">UTC Time</th>
                <th className="text-left px-2.5 py-2">Action</th>
                <th className="text-left px-2.5 py-2">Tier</th>
                <th className="text-left px-2.5 py-2">Actor (+ Counter-Sign)</th>
                <th className="text-left px-2.5 py-2">Target</th>
                <th className="text-left px-2.5 py-2">SHA-256 Digest</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cst-border/60 font-mono text-[10px]">
              {auditRows.map((r) => {
                const broken = verification?.broken_at_seq === r.seq_id
                return (
                  <tr key={r.seq_id} className={broken ? 'bg-red-500/20' : 'hover:bg-white/[0.02]'}>
                    <td className="px-2.5 py-1.5 text-cst-dim">#{r.seq_id}</td>
                    <td className="px-2.5 py-1.5 text-cst-muted whitespace-nowrap">
                      {r.occurred_at.replace('T', ' ').slice(0, 19)}
                    </td>
                    <td className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                      <span
                        className={
                          r.action.includes('BLOCKED')
                            ? 'text-red-400'
                            : r.action.includes('TIER3')
                              ? 'text-amber-300'
                              : 'text-cst-tealSoft'
                        }
                      >
                        {r.action}
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-cst-dim">T{r.tier}</td>
                    <td className="px-2.5 py-1.5 font-sans text-[10.5px] text-cst-ink">
                      {r.actor_id}
                      {r.approver_id ? <span className="text-amber-300"> + {r.approver_id}</span> : null}
                    </td>
                    <td className="px-2.5 py-1.5 text-cst-muted">{r.target_ref}</td>
                    <td className="px-2.5 py-1.5 text-cst-dim inline-flex items-center gap-1">
                      {broken ? (
                        <ShieldAlert className="w-3 h-3 text-red-400" />
                      ) : (
                        <CheckCircle2 className="w-3 h-3 text-emerald-400/75" />
                      )}
                      {r.row_hash.slice(0, 14)}…
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
