import React, { useState } from 'react'
import { ShieldAlert, ShieldCheck, KeyRound, Lock, X, AlertTriangle, Fingerprint } from 'lucide-react'
import { api } from '../api'
import { ActivePersona } from '../types'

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

const SUPERVISORS = [
  'S. Hartmann (Shift Supervisor L2)',
  'Dr. E. Vogel (CISO / Duty Officer)',
  'R. Keller (Site Security Director)',
  'K. Weber (SOC Operator)', // intentionally included so user can test SoD rejection!
]

export const FourEyesModal: React.FC<Props> = ({
  open,
  assetId,
  assetName,
  command,
  isLifeSafety,
  incidentId,
  persona,
  onClose,
  onExecuted,
}) => {
  const [approver2, setApprover2] = useState(
    persona.name.startsWith('S. Hartmann') ? SUPERVISORS[1] : SUPERVISORS[0],
  )
  const [fidoPin, setFidoPin] = useState('482910')
  const [justification, setJustification] = useState(
    isLifeSafety
      ? 'Testing EN54 hardwired read-only interlock enforcement'
      : 'Verified thermal person near perimeter apron after 4 expired badge retries (SOP-SEC-104)',
  )
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [blockedInfo, setBlockedInfo] = useState<string | null>(null)
  const [successHash, setSuccessHash] = useState<string | null>(null)

  if (!open) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErrorMsg(null)
    setBlockedInfo(null)
    setSuccessHash(null)
    try {
      const res = await api.executeCommand({
        asset_id: assetId,
        command,
        actor_1: persona.name,
        actor_1_role: persona.role,
        actor_2: approver2,
        fido2_pin: fidoPin,
        justification,
        incident_id: incidentId,
      })
      setSuccessHash(res.audit.row_hash)
      onExecuted(`Tier 3 '${command}' logged (${res.locked_state}) · Audit #${res.audit.seq_id}`, false)
    } catch (err: unknown) {
      const eObj = err as Error & { status?: number; payload?: { error?: string; message?: string } }
      if (eObj.status === 403 && eObj.payload?.error === 'EN54_READ_ONLY_INTERLOCK') {
        setBlockedInfo(eObj.payload.message || eObj.message)
        onExecuted(`EN54 hardwired read-only interlock blocked write to ${assetId} (logged to WORM audit)`, true)
      } else {
        setErrorMsg(eObj.message || 'Authorization check failed')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg cst-card border border-cst-borderHi shadow-2xl overflow-hidden">
        <div
          className={`px-5 py-3.5 flex items-center justify-between border-b ${
            isLifeSafety ? 'bg-red-950/50 border-red-500/40' : 'bg-amber-950/30 border-amber-500/30'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {isLifeSafety ? (
              <ShieldAlert className="w-5 h-5 text-red-400" />
            ) : (
              <Lock className="w-5 h-5 text-amber-400" />
            )}
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-amber-300 font-semibold">
                {isLifeSafety ? 'EN54 Life-Safety Interlock Test' : 'Tier 3 · 4-Eyes Dual Authorization'}
              </div>
              <div className="text-sm font-semibold text-white">{command}</div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-white/10 text-cst-muted hover:text-white"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="cst-elev p-3 flex items-center justify-between text-xs">
            <div>
              <div className="text-cst-muted">Target Asset</div>
              <div className="font-semibold text-white">{assetName}</div>
            </div>
            <span className="font-mono px-2 py-0.5 rounded bg-cst-base border border-cst-border text-cst-tealSoft">
              {assetId}
            </span>
          </div>

          {!blockedInfo && !successHash && (
            <>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-cst-muted mb-1 font-medium">Approver 1 (Initiator)</label>
                  <input
                    type="text"
                    readOnly
                    value={persona.name}
                    className="w-full px-2.5 py-2 rounded bg-cst-base/80 border border-cst-border text-cst-ink font-mono text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-cst-muted mb-1 font-medium">
                    Approver 2 (Independent Counter-Sign)
                  </label>
                  <select
                    value={approver2}
                    onChange={(e) => setApprover2(e.target.value)}
                    className="w-full px-2.5 py-2 rounded bg-cst-base border border-cst-borderHi text-cst-ink text-[11px] focus:outline-none focus:border-cst-teal"
                  >
                    {SUPERVISORS.map((s) => (
                      <option key={s} value={s}>
                        {s} {s === persona.name ? '(Same User — Will Fail SoD)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs text-cst-muted mb-1 font-medium">
                  <Fingerprint className="w-3.5 h-3.5 text-cst-tealSoft" />
                  Step-Up FIDO2 WebAuthn / Hardware Token PIN (Demo)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={fidoPin}
                    onChange={(e) => setFidoPin(e.target.value)}
                    placeholder="Enter 6-digit demo PIN"
                    className="flex-1 px-3 py-2 rounded bg-cst-base border border-cst-borderHi font-mono text-xs text-cst-ink focus:outline-none focus:border-cst-teal"
                  />
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2.5 py-2 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                    <KeyRound className="w-3 h-3" /> YubiKey Sim Ready
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs text-cst-muted mb-1 font-medium">
                  Mandatory Audit Justification (Sealed in WORM Log)
                </label>
                <textarea
                  rows={2}
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-cst-base border border-cst-borderHi text-xs text-cst-ink focus:outline-none focus:border-cst-teal"
                />
              </div>

              <div className="text-[11px] rounded-md px-3 py-2 bg-cst-base border border-cst-border text-cst-muted flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-cst-ink">Fail-Safe Guarantee:</strong> Demo simulation only (no live physical relay).
                  Emergency power-loss egress unlock remains mechanically preserved; AI engines cannot bypass this modal.
                </span>
              </div>
            </>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs text-red-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-red-300">Authorization Rejected</div>
                <div>{errorMsg}</div>
              </div>
            </div>
          )}

          {blockedInfo && (
            <div className="p-4 rounded-lg bg-red-950/60 border border-red-500/60 text-xs text-red-100 space-y-2">
              <div className="flex items-center gap-2 font-mono font-bold text-red-300 uppercase">
                <ShieldAlert className="w-4 h-4" /> HTTP 403 · EN54_READ_ONLY_INTERLOCK
              </div>
              <p className="leading-relaxed">{blockedInfo}</p>
              <div className="text-[10px] font-mono text-red-300/80 pt-1 border-t border-red-500/30">
                Action recorded as P1 security event: EN54_WRITE_BLOCKED in SHA-256 WORM Vault.
              </div>
            </div>
          )}

          {successHash && (
            <div className="p-4 rounded-lg bg-emerald-950/50 border border-emerald-500/50 text-xs text-emerald-100 space-y-2">
              <div className="flex items-center gap-2 font-mono font-bold text-emerald-300 uppercase">
                <ShieldCheck className="w-4 h-4" /> Simulated Tier 3 Command Authorized &amp; Sealed
              </div>
              <p className="leading-relaxed">
                Dual signatures verified (<strong>{persona.name}</strong> + <strong>{approver2}</strong>). Fail-safe emergency
                egress remains intact.
              </p>
              <div className="text-[10px] font-mono bg-black/30 px-2.5 py-1.5 rounded text-emerald-300 break-all">
                SHA-256 WORM: {successHash}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-cst-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-md text-xs font-medium border border-cst-border text-cst-muted hover:text-white hover:bg-white/5"
            >
              {blockedInfo || successHash ? 'Close' : 'Cancel'}
            </button>
            {!blockedInfo && !successHash && (
              <button
                type="submit"
                disabled={busy}
                className={`px-4 py-1.5 rounded-md text-xs font-semibold keep-white transition ${
                  isLifeSafety
                    ? 'bg-red-600 hover:bg-red-500'
                    : 'bg-amber-600 hover:bg-amber-500'
                } disabled:opacity-50`}
              >
                {busy
                  ? 'Verifying Signatures…'
                  : isLifeSafety
                    ? 'Attempt Write (Expect Hard-Block)'
                    : 'Counter-Sign & Execute (Demo)'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}
