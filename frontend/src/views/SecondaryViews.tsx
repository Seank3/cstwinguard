import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Lock,
  Package,
  Printer,
  RotateCcw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import { api, downloadExport, isStaticDemoMode } from '../api'
import { attestationToJSON, prepareRegistrationOptions } from '../components/webauthn'
import { ActivePersona, Connector, Incident, RbacRole, TelemetryTick } from '../types'

type ToastFn = (tone: 'ok' | 'warn' | 'crit' | 'info', title: string, detail?: string) => void

/* ==================== 09 · INTEGRATION MARKETPLACE ==================== */
export const MarketplaceView: React.FC<{ persona: ActivePersona; onToast: ToastFn }> = ({ persona, onToast }) => {
  const [items, setItems] = useState<Connector[]>([])
  const [cat, setCat] = useState('ALL')
  const [sbomModal, setSbomModal] = useState<Connector | null>(null)

  const load = async () => setItems(await api.getConnectors())
  useEffect(() => {
    load()
  }, [])

  const cats = ['ALL', ...Array.from(new Set(items.map((i) => i.category)))]
  const shown = cat === 'ALL' ? items : items.filter((i) => i.category === cat)

  const toggle = async (c: Connector) => {
    if (c.is_conceptual) {
      onToast(
        'warn',
        'Conceptual Architecture Only (Not Integrated)',
        'Requires authorized Advancis AOP Developer Agreement & active customer LCS contract (Clause 4.7).',
      )
      return
    }
    try {
      await api.toggleConnector(c.id, !c.installed, persona.name)
      onToast('ok', `${c.name} ${!c.installed ? 'installed' : 'removed'}`, 'Signed OCI manifest verified & logged')
      await load()
    } catch (e: unknown) {
      onToast('crit', 'Action blocked', (e as Error).message)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Open Integration Marketplace &amp; SDK Hub
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/35">
              09 · 80/20 REV-SHARE · SBOM
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Sandboxed OCI connectors with mandatory CycloneDX SBOMs, CVE scanning &amp; Apache-2.0 Python/TS/C# SDKs
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {cats.map((c) => (
            <button
              key={c}
              onClick={() => setCat(c)}
              className={`px-2 py-1 rounded text-[10px] font-mono border ${
                cat === c
                  ? 'bg-cst-teal text-[#06131a] border-cst-teal font-bold'
                  : 'bg-cst-panel border-cst-border text-cst-muted hover:text-white'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {shown.map((c) => (
          <div
            key={c.id}
            className={`cst-card p-4 flex flex-col justify-between space-y-3 ${
              c.is_conceptual ? 'border-amber-500/50 bg-amber-950/10' : ''
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-cst-elev border border-cst-border flex items-center justify-center">
                    <Package className={`w-4 h-4 ${c.is_conceptual ? 'text-amber-400' : 'text-cst-tealSoft'}`} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-cst-ink leading-tight">{c.name}</div>
                    <div className="text-[10px] font-mono text-cst-dim">
                      {c.publisher} · {c.version}
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded whitespace-nowrap ${
                    c.is_conceptual
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : c.installed
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-cst-base border border-cst-border text-cst-muted'
                  }`}
                >
                  {c.is_conceptual ? 'CONCEPTUAL' : c.installed ? 'INSTALLED' : c.status}
                </span>
              </div>

              <p className="text-[11px] text-cst-muted mt-2.5 leading-relaxed">{c.description}</p>

              <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[9.5px] font-mono">
                <div className="cst-elev px-2 py-1 text-center">
                  <div className="text-cst-dim">Score</div>
                  <div className="text-cst-ink font-semibold">{c.scorecard}</div>
                </div>
                <div className="cst-elev px-2 py-1 text-center">
                  <div className="text-cst-dim">CVE Scan</div>
                  <div className={c.cve_status.startsWith('0') ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                    {c.cve_status}
                  </div>
                </div>
                <div className="cst-elev px-2 py-1 text-center">
                  <div className="text-cst-dim">Scope</div>
                  <div className="text-cst-tealSoft font-semibold">{c.read_only ? 'Read-Only' : 'Bi-Dir'}</div>
                </div>
              </div>
              <div className="mt-2 text-[10px] font-mono text-cst-dim">
                Egress: {c.egress_ports} · {c.license_note}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-cst-border">
              <button
                onClick={() => setSbomModal(c)}
                className="px-2.5 py-1.5 rounded-md text-[11px] font-mono border border-cst-border text-cst-muted hover:text-cst-ink"
              >
                Inspect SBOM
              </button>
              <button
                onClick={() => toggle(c)}
                className={`flex-1 py-1.5 rounded-md text-[11px] font-semibold transition ${
                  c.is_conceptual
                    ? 'bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                    : c.installed
                      ? 'bg-cst-base border border-cst-borderHi text-cst-muted hover:text-red-300'
                      : 'bg-cst-teal text-[#06131a] hover:bg-cst-tealSoft'
                }`}
              >
                {c.is_conceptual ? 'Not Integrated (View Notice)' : c.installed ? 'Remove' : 'Install (Edge Sim)'}
              </button>
            </div>
          </div>
        ))}
      </div>

      {sbomModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={() => setSbomModal(null)}>
          <div className="w-full max-w-md cst-card p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-cst-border pb-2">
              <div>
                <div className="text-[10px] font-mono text-cst-tealSoft">CYCLONEDX 1.5 SBOM</div>
                <div className="text-sm font-bold text-cst-ink">{sbomModal.name}</div>
              </div>
              <button onClick={() => setSbomModal(null)} className="text-cst-muted hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 text-xs font-mono">
              {sbomModal.sbom.map((p, i) => (
                <div key={i} className="cst-elev px-3 py-2 flex justify-between">
                  <span className="text-cst-ink">{p.pkg} <span className="text-cst-tealSoft">@{p.ver}</span></span>
                  <span className="text-cst-dim">{p.lic}</span>
                </div>
              ))}
            </div>
            <div className="text-[10.5px] text-cst-dim">
              Cosign SLSA Level 3 attestation · Default-deny container egress policy · Ports: {sbomModal.egress_ports}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ==================== 10 · USERS, ORGS & RBAC ==================== */
const SecuritySettingsPanel: React.FC<{ persona: ActivePersona; onToast: ToastFn }> = ({ persona, onToast }) => {
  const isStatic = !persona.user_id
  const [totpSecret, setTotpSecret] = useState('')
  const [totpUri, setTotpUri] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [creds, setCreds] = useState<Array<{ id: string; label?: string | null; created_at: string }>>([])
  const [newUser, setNewUser] = useState({ username: '', display_name: '', password: '', role_id: 'role-op', email: '' })
  const [users, setUsers] = useState<Array<{ id: string; username: string; display_name: string; role_name: string; is_active?: boolean }>>([])
  const isAdmin = Boolean(persona.permissions?.includes('user_admin'))

  const refresh = async () => {
    if (isStatic) return
    try { setCreds(await api.listWebauthnCredentials()) } catch { /* non-fatal */ }
    if (isAdmin) {
      try { setUsers(await api.listUsers()) } catch { /* non-fatal */ }
    }
  }
  useEffect(() => { void refresh() }, [isStatic, isAdmin])

  const enrollTotp = async () => {
    try {
      const res = await api.totpEnroll()
      setTotpSecret(res.secret); setTotpUri(res.provisioning_uri)
      onToast('info', 'TOTP enrolment started', 'Scan the provisioning URI / secret with your authenticator, then confirm with a code.')
    } catch (e: unknown) { onToast('crit', 'TOTP enrolment failed', (e as Error).message) }
  }
  const confirmTotp = async () => {
    try {
      await api.totpConfirm(totpCode.trim()); setTotpSecret(''); setTotpCode('')
      onToast('ok', 'TOTP MFA enabled', 'You will be asked for an authenticator code after your password at sign-in.')
    } catch (e: unknown) { onToast('crit', 'TOTP confirmation failed', (e as Error).message) }
  }
  const registerKey = async () => {
    try {
      if (!window.PublicKeyCredential) throw new Error('WebAuthn is not available in this browser/context (HTTPS origin required).')
      const options = await api.webauthnRegisterOptions()
      const cred = (await navigator.credentials.create({
        publicKey: prepareRegistrationOptions(options as Record<string, unknown>),
      })) as PublicKeyCredential | null
      if (!cred) throw new Error('No security key was registered.')
      await api.webauthnRegisterVerify(attestationToJSON(cred) as Record<string, unknown>, 'Security key')
      onToast('ok', 'Security key registered', 'It can be used for passwordless sign-in and four-eyes step-up.')
      await refresh()
    } catch (e: unknown) { onToast('crit', 'Security key registration failed', (e as Error).message) }
  }
  const createUser = async () => {
    try {
      await api.createUser({ ...newUser, email: newUser.email || undefined })
      onToast('ok', 'User created', `${newUser.username} can now sign in (share the initial password securely).`)
      setNewUser({ username: '', display_name: '', password: '', role_id: 'role-op', email: '' })
      await refresh()
    } catch (e: unknown) { onToast('crit', 'User creation failed', (e as Error).message) }
  }

  if (isStatic) {
    return (
      <div className="cst-card p-4 text-xs text-cst-muted">
        <span className="font-semibold text-amber-300">Static demo mode:</span> authentication, MFA and user administration require the live Enterprise backend.
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="cst-card p-4 space-y-3">
        <div className="text-xs font-mono uppercase tracking-wider text-cst-tealSoft font-bold">My sign-in security — {persona.display_name}</div>
        <div className="space-y-2">
          <button onClick={() => void enrollTotp()} className="px-3 py-1.5 rounded bg-cst-elev border border-cst-borderHi text-[11px] font-semibold text-cst-ink hover:border-cst-teal">Enrol authenticator (TOTP)</button>
          {totpSecret && (
            <div className="space-y-2">
              <div className="text-[11px] text-cst-muted break-all">Secret: <span className="font-mono text-cst-ink">{totpSecret}</span></div>
              <div className="text-[10px] font-mono text-cst-dim break-all">{totpUri}</div>
              <div className="flex gap-2">
                <input className="px-2 py-1.5 rounded bg-cst-base border border-cst-border text-xs text-cst-ink w-36" placeholder="6-digit code" maxLength={6} value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))} />
                <button onClick={() => void confirmTotp()} disabled={totpCode.length !== 6} className="px-3 py-1.5 rounded bg-cst-teal text-black text-[11px] font-bold disabled:opacity-50">Confirm TOTP</button>
              </div>
            </div>
          )}
        </div>
        <div className="space-y-2 pt-2 border-t border-cst-border">
          <button onClick={() => void registerKey()} className="px-3 py-1.5 rounded bg-cst-elev border border-cst-borderHi text-[11px] font-semibold text-cst-ink hover:border-cst-teal">Register security key (WebAuthn/FIDO2)</button>
          <div className="text-[11px] text-cst-muted">
            {creds.length === 0 ? 'No security keys registered.' : creds.map((c) => (
              <div key={c.id} className="flex items-center justify-between py-0.5">
                <span>{c.label || 'Security key'} · <span className="font-mono text-cst-dim">{c.id.slice(0, 14)}…</span></span>
                <button className="text-red-300 hover:text-red-200 underline underline-offset-2" onClick={() => void api.deleteWebauthnCredential(c.id).then(refresh).catch((e: unknown) => onToast('crit', 'Removal failed', (e as Error).message))}>remove</button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="cst-card p-4 space-y-3">
          <div className="text-xs font-mono uppercase tracking-wider text-cst-tealSoft font-bold">User administration (CISO/Admin)</div>
          <div className="grid grid-cols-2 gap-2">
            <input className="px-2 py-1.5 rounded bg-cst-base border border-cst-border text-xs text-cst-ink" placeholder="Username" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} />
            <input className="px-2 py-1.5 rounded bg-cst-base border border-cst-border text-xs text-cst-ink" placeholder="Display name" value={newUser.display_name} onChange={(e) => setNewUser({ ...newUser, display_name: e.target.value })} />
            <input className="px-2 py-1.5 rounded bg-cst-base border border-cst-border text-xs text-cst-ink" type="password" placeholder="Initial password (min. 12 chars)" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} />
            <select className="px-2 py-1.5 rounded bg-cst-base border border-cst-border text-xs text-cst-ink" value={newUser.role_id} onChange={(e) => setNewUser({ ...newUser, role_id: e.target.value })}>
              <option value="role-exec">Executive Viewer</option>
              <option value="role-op">SOC Operator (L1)</option>
              <option value="role-sup">SOC Supervisor (L2)</option>
              <option value="role-fac">Facilities Engineer</option>
              <option value="role-ciso">CISO / Security Admin</option>
              <option value="role-contractor">External Contractor</option>
            </select>
          </div>
          <button onClick={() => void createUser()} disabled={!newUser.username || !newUser.display_name || newUser.password.length < 12} className="px-3 py-1.5 rounded bg-cst-teal text-black text-[11px] font-bold disabled:opacity-50">Create user</button>
          <div className="text-[11px] text-cst-muted space-y-1 pt-1 border-t border-cst-border max-h-44 overflow-y-auto">
            {users.map((u) => (
              <div key={u.id} className="flex items-center justify-between gap-2">
                <span><span className="text-cst-ink font-semibold">{u.username}</span> · {u.display_name} · {u.role_name}{u.is_active === false ? ' · INACTIVE' : ''}</span>
                <span className="flex gap-2 shrink-0">
                  <button className="text-amber-300 underline underline-offset-2" onClick={() => void api.updateUser(u.id, { is_active: u.is_active === false }).then(refresh).catch((e: unknown) => onToast('crit', 'Update failed', (e as Error).message))}>{u.is_active === false ? 'enable' : 'disable'}</button>
                  <button className="text-red-300 underline underline-offset-2" onClick={() => void api.revokeUserSessions(u.id).then(() => onToast('ok', 'Sessions revoked', u.username)).catch((e: unknown) => onToast('crit', 'Revoke failed', (e as Error).message))}>revoke sessions</button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export const IamView: React.FC<{ persona: ActivePersona; onToast: ToastFn }> = ({ persona, onToast }) => {
  const [roles, setRoles] = useState<RbacRole[]>([])

  const load = async () => setRoles(await api.getRbac())
  useEffect(() => {
    load()
  }, [])

  const togglePerm = async (role: RbacRole, field: keyof RbacRole) => {
    const next = role[field] ? 0 : 1
    try {
      await api.updateRbac(role.role_id, field, next, persona.name)
      onToast('ok', `RBAC Updated: ${role.role_name}`, `${field} → ${next ? 'ALLOW' : 'DENY'} (sealed in WORM audit)`)
      await load()
    } catch (e: unknown) {
      onToast('crit', 'Immutable Policy Interlock', (e as Error).message)
    }
  }

  return (
    <div className="space-y-4">
      <SecuritySettingsPanel persona={persona} onToast={onToast} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Users, Orgs &amp; RBAC Matrix
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft border border-cst-teal/30">
              10 · OIDC + FIDO2 + RLS
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Server-side RBAC enforced on every endpoint (CISO/Admin only for policy changes) · Click cells to adjust tier policy (EN54 write is immutable)
          </p>
        </div>
        <span className="text-[10.5px] font-mono px-2.5 py-1 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
          V2: local accounts + Argon2id · TOTP/WebAuthn MFA
        </span>
      </div>

      <div className="cst-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-cst-elev text-[10px] font-mono uppercase text-cst-dim border-b border-cst-border">
              <tr>
                <th className="text-left px-3 py-2.5">Role &amp; SSO Group</th>
                <th className="text-center px-2 py-2.5">Users</th>
                <th className="text-center px-2 py-2.5">FIDO2</th>
                <th className="text-center px-2 py-2.5">T0 Read</th>
                <th className="text-center px-2 py-2.5">T1 SOP</th>
                <th className="text-center px-2 py-2.5">T2 Soft</th>
                <th className="text-center px-2 py-2.5">T3 4-Eyes</th>
                <th className="text-center px-2 py-2.5 text-red-400">EN54 Write</th>
                <th className="text-left px-3 py-2.5">ABAC Site / Shift Scope</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cst-border/70">
              {roles.map((r) => (
                <tr key={r.role_id} className="hover:bg-white/[0.02]">
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-cst-ink">{r.role_name}</div>
                    <div className="text-[10px] font-mono text-cst-dim">{r.sso_group}</div>
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono tabular">{r.users_count}</td>
                  <td className="px-2 py-2.5 text-center">
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                      REQ
                    </span>
                  </td>
                  {(['tier0_read', 'tier1_sop', 'tier2_soft_action', 'tier3_physical_4eyes'] as const).map((col) => (
                    <td key={col} className="px-2 py-2.5 text-center">
                      <button
                        onClick={() => togglePerm(r, col)}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border transition ${
                          r[col]
                            ? col === 'tier3_physical_4eyes'
                              ? 'bg-amber-500/20 border-amber-500/45 text-amber-300'
                              : 'bg-cst-teal/20 border-cst-teal/50 text-cst-tealSoft'
                            : 'bg-cst-base border-cst-border text-cst-dim hover:border-cst-borderHi'
                        }`}
                      >
                        {r[col] ? 'ALLOW' : 'DENY'}
                      </button>
                    </td>
                  ))}
                  <td className="px-2 py-2.5 text-center">
                    <button
                      onClick={() => togglePerm(r, 'en54_write')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9.5px] font-mono bg-red-950/60 border border-red-500/40 text-red-300 hover:bg-red-900/50"
                      title="Hardwired prohibited — click to test server rejection"
                    >
                      <Lock className="w-2.5 h-2.5" /> LOCKED
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-cst-muted">{r.scope_sites}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="cst-card p-3.5">
          <div className="font-mono text-[10px] text-cst-tealSoft uppercase font-bold">Tier 0 &amp; Tier 1</div>
          <div className="text-cst-muted mt-1 leading-relaxed">Read-only telemetry, RAG Copilot citations, SOP checkboxes, incident acknowledgement &amp; notifications.</div>
        </div>
        <div className="cst-card p-3.5">
          <div className="font-mono text-[10px] text-sky-300 uppercase font-bold">Tier 2 · Bounded Soft Actions</div>
          <div className="text-cst-muted mt-1 leading-relaxed">Pre-approved HVAC eco setbacks (±1.5 °C max), camera preset tour, CMMS ticket creation — instant one-click revert.</div>
        </div>
        <div className="cst-card p-3.5">
          <div className="font-mono text-[10px] text-amber-300 uppercase font-bold">Tier 3 · Physical 4-Eyes</div>
          <div className="text-cst-muted mt-1 leading-relaxed">Zone lockdowns, badge revocations, barrier overrides. Requires 2 distinct FIDO2 approvers; life-safety egress stays fail-safe.</div>
        </div>
      </div>
    </div>
  )
}

/* ==================== 11 · REPORTS & ANALYTICS ==================== */
export const ReportsView: React.FC<{ incidents: Incident[] }> = ({ incidents }) => {
  const [incId, setIncId] = useState(incidents[0]?.id || 'INC-2026-0891')

  const cards = [
    {
      title: 'KRITIS-DachG / EU CER 24h Early Warning (XML)',
      desc: 'Structured draft aligned with Germany’s KRITIS Umbrella Act (effective March 17, 2026), embedding live Merkle root integrity proof.',
      icon: FileCode2,
      badge: 'BBK / BSI DRAFT',
      kind: 'kritis-xml' as const,
      accent: 'text-amber-300',
    },
    {
      title: 'Correlated Incidents & Noise-Reduction Export (CSV)',
      desc: 'All active & resolved incidents with raw signal counts, noise-reduction percentages, domains, risk scores, and timestamps.',
      icon: FileSpreadsheet,
      badge: 'EXCEL / BI READY',
      kind: 'incidents-csv' as const,
      accent: 'text-emerald-400',
    },
    {
      title: 'Cryptographic WORM Audit Chain Proof (JSON)',
      desc: 'Complete append-only SHA-256 hash-chained ledger with live verification summary, prev_hash links, and head Merkle root.',
      icon: ShieldCheck,
      badge: 'FORENSIC BUNDLE',
      kind: 'audit-proof-json' as const,
      accent: 'text-cst-tealSoft',
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              Compliance Reports &amp; Analytics Exports
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft border border-cst-teal/30">
              11 · SIGNED EXPORTS
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            Real live-generated downloads directly from the FastAPI backend (clearly marked prototype simulation)
          </p>
        </div>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-cst-borderHi text-cst-ink hover:bg-white/5"
        >
          <Printer className="w-3.5 h-3.5" /> Print Current View
        </button>
      </div>

      <div className="cst-card p-3.5 flex flex-wrap items-center gap-3 text-xs">
        <span className="text-cst-muted font-medium">Target Incident for KRITIS XML Draft:</span>
        <select
          value={incId}
          onChange={(e) => setIncId(e.target.value)}
          className="px-3 py-1.5 rounded-md bg-cst-base border border-cst-borderHi font-mono text-xs text-cst-ink"
        >
          {incidents.map((i) => (
            <option key={i.id} value={i.id}>
              {i.id} ({i.severity} · {i.site_id}) — {i.title.slice(0, 48)}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {cards.map((c) => {
          const Icon = c.icon
          return (
            <div key={c.title} className="cst-card p-4 flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <Icon className={`w-6 h-6 ${c.accent}`} />
                  <span className="text-[9.5px] font-mono px-2 py-0.5 rounded bg-cst-elev border border-cst-border text-cst-muted">
                    {c.badge}
                  </span>
                </div>
                <h2 className="text-sm font-bold text-cst-ink mt-3">{c.title}</h2>
                <p className="text-xs text-cst-muted mt-1.5 leading-relaxed">{c.desc}</p>
              </div>
              <button
                onClick={() => downloadExport(c.kind, incId)}
                className="w-full py-2 rounded-lg text-xs font-semibold bg-cst-teal text-[#06131a] hover:bg-cst-tealSoft inline-flex items-center justify-center gap-1.5 transition"
              >
                <Download className="w-3.5 h-3.5" /> Download Live File
              </button>
            </div>
          )
        })}
      </div>

      <div className="cst-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <FileText className="w-5 h-5 text-sky-300" />
          <div>
            <div className="text-xs font-bold text-cst-ink">Interactive OpenAPI 3.1 REST Specification</div>
            <div className="text-[11px] text-cst-muted">
              {isStaticDemoMode()
                ? 'Running in standalone browser simulation mode (static host). Deploy /backend with FastAPI to enable live Swagger UI at /api/docs.'
                : 'Inspect and execute every backend endpoint backing this demo directly inside Swagger UI.'}
            </div>
          </div>
        </div>
        {isStaticDemoMode() ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono border border-cst-border text-cst-dim">
            Requires FastAPI Backend
          </span>
        ) : (
          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20"
          >
            Open /api/docs <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    </div>
  )
}

/* ==================== 12 · SYSTEM HEALTH & ADMIN ==================== */
export const HealthView: React.FC<{
  tick: TelemetryTick | null
  persona: ActivePersona
  onRefresh: () => Promise<void>
  onToast: ToastFn
}> = ({ tick, persona, onRefresh, onToast }) => {
  const [health, setHealth] = useState<Awaited<ReturnType<typeof api.getSystemHealth>> | null>(null)

  const load = async () => setHealth(await api.getSystemHealth())
  useEffect(() => {
    load()
    const id = window.setInterval(load, 4000)
    return () => clearInterval(id)
  }, [])

  const toggleWan = async (siteId: string, currentlyOffline: boolean) => {
    try {
      const res = await api.toggleWan(siteId, !currentlyOffline, persona.name)
      if (!currentlyOffline) {
        onToast(
          'warn',
          `${siteId} WAN Disconnect Simulated`,
          'Edge K3s gateway shifted to autonomous 72h SQLite WAL buffer — watch queued events grow!',
        )
      } else {
        onToast(
          'ok',
          `${siteId} WAN Restored · Zero-Loss Replay`,
          `Replayed ${res.replayed_events} buffered events idempotently into Kafka & logged to WORM audit.`,
        )
      }
      await load()
      await onRefresh()
    } catch (e: unknown) {
      onToast('crit', 'WAN toggle failed', (e as Error).message)
    }
  }

  const handleReset = async () => {
    await api.resetDemo()
    onToast('info', 'Demo Database Reset', 'Restored clean seed sites, incidents, predictive alerts & SHA-256 chain.')
    await load()
    await onRefresh()
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-cst-ink">
              System Health, Edge Resilience &amp; Admin
            </h1>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cst-teal/15 text-cst-tealSoft border border-cst-teal/30">
              12 · SRE / OBSERVABILITY
            </span>
          </div>
          <p className="text-xs text-cst-muted mt-0.5">
            {health?.runtime || 'Loading runtime telemetry…'} · Test live autonomous Edge Gateway WAN failover below
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isStaticDemoMode() && (
            <a
              href="/api/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono border border-cst-borderHi text-cst-tealSoft hover:bg-white/5"
            >
              OpenAPI 3.1 <ExternalLink className="w-3 h-3" />
            </a>
          )}
          <button
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cst-elev border border-cst-borderHi text-cst-muted hover:text-white"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Demo Data
          </button>
        </div>
      </div>

      {health && (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
            <div className="cst-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-cst-dim">Kafka Event Rate (Sim)</div>
              <div className="text-2xl font-mono font-bold tabular text-cst-tealSoft mt-1">
                {(tick?.ingest_mps ?? 2980).toLocaleString()} <span className="text-xs font-normal">msg/s</span>
              </div>
              <div className="text-[10px] font-mono text-cst-dim">Consumer lag: {tick?.kafka_lag ?? 12} msgs</div>
            </div>
            <div className="cst-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-cst-dim">Hot-Path P95 Latency</div>
              <div className="text-2xl font-mono font-bold tabular text-emerald-400 mt-1">
                {tick?.hot_path_p95_ms ?? 172} <span className="text-xs font-normal">ms</span>
              </div>
              <div className="text-[10px] font-mono text-cst-dim">SLA target: ≤ 500 ms</div>
            </div>
            <div className="cst-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-cst-dim">Timescale Compression</div>
              <div className="text-2xl font-mono font-bold tabular text-cst-ink mt-1">
                {health.storage.compression_ratio}
              </div>
              <div className="text-[10px] font-mono text-cst-dim">NVMe Hot: {health.storage.hot_nvme_used_pct}%</div>
            </div>
            <div className="cst-card p-3.5">
              <div className="text-[10px] font-mono uppercase text-cst-dim">Live WS Sessions</div>
              <div className="text-2xl font-mono font-bold tabular text-sky-300 mt-1">
                {health.ws_clients} <span className="text-xs font-normal">active</span>
              </div>
              <div className="text-[10px] font-mono text-cst-dim">Uptime: {health.uptime_sec}s · Real FastAPI</div>
            </div>
          </div>

          {/* Interactive Edge WAN Disconnect Simulator */}
          <div className="cst-card p-4 space-y-3">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-cst-ink flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-cst-tealSoft" /> Autonomous K3s Site Edge Gateways (72-Hour WAL Offline Buffer)
              </h2>
              <p className="text-[11px] text-cst-dim">
                Cut WAN on any site to observe local store-and-forward event buffering, then restore to trigger zero-loss idempotent replay
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {health.edge_gateways.map((gw) => (
                <div
                  key={gw.id}
                  className={`p-3 rounded-lg border text-xs flex flex-col justify-between gap-2 ${
                    gw.wan_offline ? 'bg-amber-950/25 border-amber-500/50' : 'cst-elev'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-cst-ink">{gw.code} · {gw.id}</span>
                    {gw.wan_offline ? (
                      <span className="inline-flex items-center gap-1 text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">
                        <WifiOff className="w-3 h-3" /> AUTONOMOUS WAL
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-bold">
                        <Wifi className="w-3 h-3" /> ONLINE HA
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-cst-muted">{gw.name} ({gw.datapoints.toLocaleString()} DPs)</div>
                  {gw.wan_offline && (
                    <div className="font-mono text-[10.5px] text-amber-200 bg-black/25 px-2 py-1 rounded tabular">
                      WAL Buffered: <strong>{gw.wal_buffered_events}</strong> events ({gw.wal_capacity_pct}% of 72h cap)
                    </div>
                  )}
                  <button
                    onClick={() => toggleWan(gw.id, gw.wan_offline)}
                    className={`w-full py-1.5 rounded-md text-[11px] font-semibold border transition ${
                      gw.wan_offline
                        ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200 hover:bg-emerald-600/35'
                        : 'bg-cst-base border-cst-borderHi text-cst-muted hover:text-amber-300 hover:border-amber-500/40'
                    }`}
                  >
                    {gw.wan_offline ? 'Restore WAN & Replay WAL' : 'Simulate WAN Disconnect'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Architecture Services Table */}
          <div className="cst-card overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-cst-elev text-[10px] font-mono uppercase text-cst-dim border-b border-cst-border">
                <tr>
                  <th className="text-left px-3 py-2.5">Platform Component</th>
                  <th className="text-left px-3 py-2.5">Status</th>
                  <th className="text-left px-3 py-2.5">Replicas</th>
                  <th className="text-left px-3 py-2.5">CPU</th>
                  <th className="text-left px-3 py-2.5">Memory</th>
                  <th className="text-right px-3 py-2.5">P95 Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cst-border/70 font-mono text-[11px]">
                {health.services.map((s) => (
                  <tr key={s.name}>
                    <td className="px-3 py-2 font-sans font-medium text-cst-ink">{s.name}</td>
                    <td className="px-3 py-2 text-emerald-400 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> {s.status}
                    </td>
                    <td className="px-3 py-2 text-cst-muted">{s.replicas}</td>
                    <td className="px-3 py-2 tabular text-cst-ink">{s.cpu_pct}%</td>
                    <td className="px-3 py-2 tabular text-cst-ink">{s.mem_pct}%</td>
                    <td className="px-3 py-2 text-right tabular text-cst-tealSoft">{s.p95_ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="cst-elev px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-cst-dim">
            <span className="inline-flex items-center gap-1.5">
              {health.storage.audit_intact ? (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
              )}
              WORM Chain: {health.storage.audit_records} records · {health.storage.worm_object_lock}
            </span>
            <span className="truncate max-w-md">Merkle: {health.storage.merkle_root}</span>
          </div>
        </>
      )}
    </div>
  )
}
