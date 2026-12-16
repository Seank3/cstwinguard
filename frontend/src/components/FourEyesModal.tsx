import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ShieldAlert, ShieldCheck, KeyRound, Lock, X, AlertTriangle, Fingerprint, Loader2, LogOut } from 'lucide-react'
import { api, isStaticDemoMode } from '../api'
import { ActivePersona, CommandApproval } from '../types'
import { assertionToJSON, prepareAuthenticationOptions } from './webauthn'

interface Props {
  open: boolean
  assetId: string
  assetName: string
  command: string
  isLifeSafety?: boolean
  incidentId?: string
  persona: ActivePersona
  onClose: () => void
  onExecuted: (msg: string, isBlocked?: boolean) => void
}

const errText = (err: unknown, fallback: string): string => {
  const e = err as Error & { payload?: { message?: string; detail?: string } }
  return e?.payload?.message || e?.payload?.detail || e?.message || fallback
}

const PENDING_KEY = 'cst.pendingApprovalId'

/* ------------------------------------------------------------------ */
/* Live (authenticated backend) flow — genuine four-eyes + step-up     */
/* ------------------------------------------------------------------ */
const LiveFourEyes: React.FC<Props> = ({ assetId, assetName, command, isLifeSafety, incidentId, persona, onClose, onExecuted }) => {
  const [justification, setJustification] = useState(
    isLifeSafety
      ? 'Testing EN54 hardwired read-only interlock enforcement'
      : 'Verified thermal person near perimeter apron after 4 expired badge retries (SOP-SEC-104)',
  )
  const [approval, setApproval] = useState<CommandApproval | null>(null)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [blockedInfo, setBlockedInfo] = useState<string | null>(null)
  const [successHash, setSuccessHash] = useState<string | null>(null)
  const [stepupMethod, setStepupMethod] = useState<'webauthn' | 'totp' | 'password'>('webauthn')
  const [totpCode, setTotpCode] = useState('')
  const [stepupPassword, setStepupPassword] = useState('')
  const pollRef = useRef(false)

  const loadApprovals = useCallback(async () => {
    try {
      const list = await api.getApprovals()
      const stored = window.localStorage.getItem(PENDING_KEY)
      const match =
        (stored ? list.find((a) => a.id === stored) : undefined) ||
        list.find((a) => a.asset_id === assetId && a.command_text === command && (a.status === 'PENDING' || a.status === 'APPROVED'))
      setApproval((prev) => match || prev)
      if (match) window.localStorage.setItem(PENDING_KEY, match.id)
    } catch {
      // Approvals list is advisory in the modal; errors surface on action.
    }
  }, [assetId, command])

  useEffect(() => {
    void loadApprovals()
  }, [loadApprovals])

  const isInitiator = Boolean(approval && persona.user_id && approval.initiator_id === persona.user_id)
  const stepupDoneByMe = Boolean(approval && persona.user_id && approval.stepup_user_id === persona.user_id)

  useEffect(() => {
    if (!approval || approval.status !== 'PENDING') return
    pollRef.current = true
    const id = window.setInterval(() => { void loadApprovals() }, 3000)
    return () => { pollRef.current = false; window.clearInterval(id) }
  }, [approval?.id, approval?.status, loadApprovals])

  const wrap = async (fn: () => Promise<void>) => {
    setBusy(true)
    setErrorMsg(null)
    try {
      await fn()
    } catch (err: unknown) {
      setErrorMsg(errText(err, 'Request failed'))
    } finally {
      setBusy(false)
    }
  }

  const handleCreate = () =>
    wrap(async () => {
      const created = await api.createApproval({ asset_id: assetId, command, justification, incident_id: incidentId })
      setApproval(created)
      window.localStorage.setItem(PENDING_KEY, created.id)
      onExecuted(`Four-eyes approval ${created.id.slice(0, 8)}… requested — a second authorised user must complete step-up and approve.`, false)
    })

  const handleEn54Attempt = () =>
    wrap(async () => {
      setBlockedInfo(null)
      try {
        await api.executeApprovedCommand({ asset_id: assetId, command, justification, incident_id: incidentId })
        setErrorMsg('Unexpected: the EN54 attempt was not blocked. Contact the CISO administrator immediately.')
      } catch (err: unknown) {
        const e = err as Error & { status?: number; payload?: { error?: string; message?: string } }
        if (e.status === 403 && e.payload?.error === 'EN54_READ_ONLY_INTERLOCK') {
          setBlockedInfo(e.payload.message || e.message)
          onExecuted(`EN54 hardwired read-only interlock blocked write to ${assetId} (logged to WORM audit)`, true)
        } else {
          setErrorMsg(errText(err, 'Authorisation check failed'))
        }
      }
    })

  const handleStepup = () =>
    wrap(async () => {
      if (!approval) return
      let updated: CommandApproval
      if (stepupMethod === 'webauthn') {
        if (!window.PublicKeyCredential) throw new Error('WebAuthn is not available in this browser/context (HTTPS origin required).')
        const options = await api.approvalStepupWebauthnOptions(approval.id)
        const assertion = (await navigator.credentials.get({
          publicKey: prepareAuthenticationOptions(options as Record<string, unknown>),
        })) as PublicKeyCredential | null
        if (!assertion) throw new Error('No security key assertion was produced.')
        updated = await api.approvalStepupWebauthnVerify(approval.id, assertionToJSON(assertion) as Record<string, unknown>)
      } else if (stepupMethod === 'totp') {
        updated = await api.approvalStepupTotp(approval.id, totpCode.trim())
      } else {
        updated = await api.approvalStepupPassword(approval.id, stepupPassword)
      }
      setApproval(updated)
      setStepupPassword('')
      setTotpCode('')
    })

  const handleApproveAndExecute = () =>
    wrap(async () => {
      if (!approval) return
      await api.approveApproval(approval.id)
      const res = await api.executeApprovedCommand({
        asset_id: approval.asset_id,
        command: approval.command_text,
        justification: approval.justification,
        incident_id: approval.incident_id || undefined,
        approval_id: approval.id,
      })
      setSuccessHash(res.audit.row_hash)
      window.localStorage.removeItem(PENDING_KEY)
      onExecuted(`Tier 3 '${approval.command_text}' executed under four-eyes (${res.locked_state}) · Audit #${res.audit.seq_id}`, false)
    })

  const handOver = () => {
    window.dispatchEvent(new CustomEvent('cst:logout-request'))
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg cst-card border border-cst-borderHi shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className={`px-5 py-3.5 flex items-center justify-between border-b ${isLifeSafety ? 'bg-red-950/50 border-red-500/40' : 'bg-amber-950/30 border-amber-500/30'}`}>
          <div className="flex items-center gap-2.5">
            {isLifeSafety ? <ShieldAlert className="w-5 h-5 text-red-400" /> : <Lock className="w-5 h-5 text-amber-400" />}
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-amber-300 font-semibold">
                {isLifeSafety ? 'EN54 Life-Safety Interlock Test' : 'Tier 3 · 4-Eyes Dual Authorization'}
              </div>
              <div className="text-sm font-semibold text-white">{command}</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-white/10 text-cst-muted hover:text-white" aria-label="Close modal"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-4">
          <div className="cst-elev p-3 flex items-center justify-between text-xs">
            <div>
              <div className="text-cst-muted">Target Asset</div>
              <div className="font-semibold text-white">{assetName}</div>
            </div>
            <span className="font-mono px-2 py-0.5 rounded bg-cst-base border border-cst-border text-cst-tealSoft">{assetId}</span>
          </div>

          <div className="text-[11px] text-cst-muted leading-relaxed">
            Initiator: <span className="text-cst-ink font-semibold">{persona.display_name || persona.name}</span> ({persona.username || 'authenticated user'}).
            Execution requires a <span className="text-amber-300 font-semibold">different</span> tier-3 user to complete step-up authentication and approve. Self-approval is rejected by the server.
          </div>

          {!approval && !isLifeSafety && (
            <>
              <label className="block">
                <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Justification (bound to the approval)</span>
                <textarea className="w-full mt-1 px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink focus:outline-none focus:border-cst-teal" rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} />
              </label>
              <button onClick={handleCreate} disabled={busy || justification.trim().length < 4} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-amber-500/90 text-black text-sm font-bold hover:bg-amber-400 disabled:opacity-50">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />} Request four-eyes approval
              </button>
            </>
          )}

          {isLifeSafety && !approval && (
            <>
              <div className="flex gap-2 text-xs px-3 py-2.5 rounded bg-red-950/60 border border-red-500/40 text-red-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Certified life-safety panel: CST software writes are hard-blocked by the server and logged. Use the dedicated local fire panel keyswitch for any real action.</span>
              </div>
              <label className="block">
                <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Test justification</span>
                <input className="w-full mt-1 px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink focus:outline-none focus:border-cst-teal" value={justification} onChange={(e) => setJustification(e.target.value)} />
              </label>
              <button onClick={handleEn54Attempt} disabled={busy} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-red-600 text-white text-sm font-bold hover:bg-red-500 disabled:opacity-50">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldAlert className="w-4 h-4" />} Attempt command (expect hard block + audit log)
              </button>
            </>
          )}

          {approval && (
            <div className="space-y-3">
              <div className="cst-elev p-3 text-xs space-y-1">
                <div className="flex justify-between"><span className="text-cst-muted">Approval</span><span className="font-mono text-cst-tealSoft">{approval.id.slice(0, 13)}…</span></div>
                <div className="flex justify-between"><span className="text-cst-muted">Status</span><span className="font-semibold text-amber-300">{approval.status}</span></div>
                <div className="flex justify-between"><span className="text-cst-muted">Initiator</span><span className="text-cst-ink">{approval.initiator?.display_name} ({approval.initiator?.username})</span></div>
                <div className="flex justify-between"><span className="text-cst-muted">Expires</span><span className="font-mono text-cst-ink">{approval.expires_at}</span></div>
                {approval.stepup_method && <div className="flex justify-between"><span className="text-cst-muted">Step-up</span><span className="text-cst-ink">{approval.stepup_method} · {approval.stepup_at}</span></div>}
              </div>

              {isInitiator && approval.status === 'PENDING' && (
                <>
                  <div className="text-xs text-cst-muted leading-relaxed">
                    Waiting for a second authorised user. Their browser/session must be signed in as a different tier-3 user (e.g. supervisor or CISO) — then reopen this command as that user to step up and approve.
                  </div>
                  <button onClick={handOver} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-cst-elev border border-cst-borderHi text-cst-ink text-sm font-semibold hover:border-cst-teal">
                    <LogOut className="w-4 h-4" /> Sign out to hand over to approver
                  </button>
                  <button onClick={() => void loadApprovals()} className="w-full text-[11px] text-cst-muted hover:text-cst-tealSoft underline underline-offset-2">Refresh status</button>
                </>
              )}

              {!isInitiator && approval.status === 'PENDING' && (
                <>
                  <div className="text-xs font-mono uppercase tracking-wider text-cst-dim">Approver step-up authentication</div>
                  <div className="flex gap-2">
                    {(['webauthn', 'totp', 'password'] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setStepupMethod(m)}
                        className={`flex-1 px-2 py-1.5 rounded text-[11px] font-mono border ${stepupMethod === m ? 'bg-cst-teal/20 border-cst-teal text-cst-tealSoft' : 'bg-cst-base border-cst-border text-cst-muted hover:border-cst-borderHi'}`}
                      >
                        {m === 'webauthn' ? 'Security key' : m === 'totp' ? 'TOTP code' : 'Password'}
                      </button>
                    ))}
                  </div>
                  {stepupMethod === 'totp' && (
                    <input className="w-full px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink focus:outline-none focus:border-cst-teal" inputMode="numeric" maxLength={6} placeholder="6-digit authenticator code" value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))} />
                  )}
                  {stepupMethod === 'password' && (
                    <input className="w-full px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink focus:outline-none focus:border-cst-teal" type="password" placeholder="Re-enter your password" value={stepupPassword} onChange={(e) => setStepupPassword(e.target.value)} />
                  )}
                  {stepupMethod === 'webauthn' && (
                    <div className="text-[11px] text-cst-muted flex items-start gap-1.5"><Fingerprint className="w-3.5 h-3.5 mt-0.5 shrink-0 text-cst-tealSoft" /> A WebAuthn assertion (user verification required) will be bound to this approval challenge.</div>
                  )}
                  {!stepupDoneByMe ? (
                    <button onClick={handleStepup} disabled={busy} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-cst-elev border border-cst-borderHi text-cst-ink text-sm font-semibold hover:border-cst-teal disabled:opacity-50">
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Verify step-up as approver
                    </button>
                  ) : (
                    <button onClick={handleApproveAndExecute} disabled={busy} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-emerald-500/90 text-black text-sm font-bold hover:bg-emerald-400 disabled:opacity-50">
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Approve &amp; execute command
                    </button>
                  )}
                </>
              )}

              {approval.status === 'APPROVED' && !stepupDoneByMe && (
                <div className="text-xs px-3 py-2 rounded bg-cst-teal/10 border border-cst-teal/30 text-cst-tealSoft">
                  Approved. The initiator or approver may execute within 5 minutes of approval.
                </div>
              )}
              {approval.status === 'EXECUTED' && (
                <div className="text-xs px-3 py-2 rounded bg-emerald-950/60 border border-emerald-500/40 text-emerald-200">Executed under four-eyes and sealed in the audit vault.</div>
              )}
            </div>
          )}

          {blockedInfo && (
            <div className="flex gap-2 text-xs px-3 py-2.5 rounded bg-red-950/70 border border-red-500/50 text-red-200">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" /><span>{blockedInfo}</span>
            </div>
          )}
          {errorMsg && (
            <div className="flex gap-2 text-xs px-3 py-2.5 rounded bg-red-950/70 border border-red-500/50 text-red-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span><span className="font-semibold">Authorisation rejected:</span> {errorMsg}</span>
            </div>
          )}
          {successHash && (
            <div className="text-xs px-3 py-2.5 rounded bg-emerald-950/70 border border-emerald-500/50 text-emerald-200 break-all">
              Sealed in SHA-256 WORM audit · row_hash <span className="font-mono">{successHash}</span>
              <div className="mt-1 opacity-80">Simulated execution — no live physical relay was energised.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Static demo mode — legacy simulation, clearly labelled              */
/* ------------------------------------------------------------------ */
const SUPERVISORS = [
  'S. Hartmann (Shift Supervisor L2)',
  'Dr. E. Vogel (CISO / Duty Officer)',
  'R. Keller (Site Security Director)',
  'K. Weber (SOC Operator)',
]

const StaticFourEyes: React.FC<Props> = ({ assetId, assetName, command, isLifeSafety, incidentId, persona, onClose, onExecuted }) => {
  const [approver2, setApprover2] = useState(SUPERVISORS[0])
  const [fidoPin, setFidoPin] = useState('482910')
  const [justification, setJustification] = useState('Static demo: testing simulated four-eyes flow')
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [blockedInfo, setBlockedInfo] = useState<string | null>(null)
  const [successHash, setSuccessHash] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErrorMsg(null); setBlockedInfo(null); setSuccessHash(null)
    try {
      const res = await api.executeCommand({
        asset_id: assetId, command, actor_1: persona.name, actor_1_role: persona.role,
        actor_2: approver2, fido2_pin: fidoPin, justification, incident_id: incidentId,
      })
      setSuccessHash(res.audit.row_hash)
      onExecuted(`[STATIC DEMO] Tier 3 '${command}' simulated (${res.locked_state}) · Audit #${res.audit.seq_id}`, false)
    } catch (err: unknown) {
      const eObj = err as Error & { status?: number; payload?: { error?: string; message?: string } }
      if (eObj.status === 403 && eObj.payload?.error === 'EN54_READ_ONLY_INTERLOCK') {
        setBlockedInfo(eObj.payload.message || eObj.message)
        onExecuted(`EN54 hardwired read-only interlock blocked write to ${assetId} (logged to WORM audit)`, true)
      } else {
        setErrorMsg(eObj.message || 'Authorisation check failed')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg cst-card border border-cst-borderHi shadow-2xl overflow-hidden">
        <div className={`px-5 py-3.5 flex items-center justify-between border-b ${isLifeSafety ? 'bg-red-950/50 border-red-500/40' : 'bg-amber-950/30 border-amber-500/30'}`}>
          <div className="flex items-center gap-2.5">
            {isLifeSafety ? <ShieldAlert className="w-5 h-5 text-red-400" /> : <Lock className="w-5 h-5 text-amber-400" />}
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-amber-300 font-semibold">
                {isLifeSafety ? 'EN54 Life-Safety Interlock Test' : 'Tier 3 · 4-Eyes (Simulated)'} · Static Demo
              </div>
              <div className="text-sm font-semibold text-white">{command}</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-white/10 text-cst-muted hover:text-white" aria-label="Close modal"><X className="w-4 h-4" /></button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="text-[11px] px-3 py-2 rounded bg-amber-950/50 border border-amber-500/40 text-amber-200">
            STATIC DEMO MODE: this approval is simulated in your browser (localStorage). It provides <strong>no</strong> real authentication — connect the live backend for genuine four-eyes.
          </div>
          <div className="cst-elev p-3 flex items-center justify-between text-xs">
            <div><div className="text-cst-muted">Target Asset</div><div className="font-semibold text-white">{assetName}</div></div>
            <span className="font-mono px-2 py-0.5 rounded bg-cst-base border border-cst-border text-cst-tealSoft">{assetId}</span>
          </div>
          <label className="block">
            <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Approver 2 (simulated)</span>
            <select className="w-full mt-1 px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink focus:outline-none focus:border-cst-teal" value={approver2} onChange={(e) => setApprover2(e.target.value)}>
              {SUPERVISORS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Demo PIN (simulated — any 4+ characters in static mode)</span>
            <input type="password" className="w-full mt-1 px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink focus:outline-none focus:border-cst-teal" value={fidoPin} onChange={(e) => setFidoPin(e.target.value)} />
          </label>
          <label className="block">
            <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Justification</span>
            <textarea className="w-full mt-1 px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink focus:outline-none focus:border-cst-teal" rows={2} value={justification} onChange={(e) => setJustification(e.target.value)} />
          </label>
          <button type="submit" disabled={busy} className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-amber-500/90 text-black text-sm font-bold hover:bg-amber-400 disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />} Execute (simulated)
          </button>
          {blockedInfo && <div className="text-xs px-3 py-2.5 rounded bg-red-950/70 border border-red-500/50 text-red-200">{blockedInfo}</div>}
          {errorMsg && <div className="text-xs px-3 py-2.5 rounded bg-red-950/70 border border-red-500/50 text-red-200">{errorMsg}</div>}
          {successHash && <div className="text-xs px-3 py-2.5 rounded bg-emerald-950/70 border border-emerald-500/50 text-emerald-200 break-all">Sealed in SHA-256 WORM audit · row_hash <span className="font-mono">{successHash}</span></div>}
        </form>
      </div>
    </div>
  )
}

export const FourEyesModal: React.FC<Props> = (props) => {
  if (!props.open) return null
  return isStaticDemoMode() ? <StaticFourEyes {...props} /> : <LiveFourEyes {...props} />
}
