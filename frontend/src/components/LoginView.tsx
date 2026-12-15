import React, { useState } from 'react'
import { Fingerprint, KeyRound, ShieldCheck, Loader2 } from 'lucide-react'
import { api } from '../api'
import { AuthUser } from '../types'
import { assertionToJSON, prepareAuthenticationOptions } from './webauthn'

interface Props {
  onAuthenticated: (user: AuthUser) => void
}

type Mode = 'login' | 'mfa' | 'reset-request' | 'reset-confirm'

/**
 * Enterprise V2 sign-in (live backend mode only; static demo mode never
 * renders this — see App.tsx). Supports password + optional TOTP MFA,
 * passwordless WebAuthn login, and password reset.
 */
export const LoginView: React.FC<Props> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [pendingToken, setPendingToken] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e: unknown) {
      setError((e as Error).message || 'Request failed')
    } finally {
      setBusy(false)
    }
  }

  const handlePasswordLogin = () =>
    run(async () => {
      const res = await api.login(username.trim(), password)
      if (res.mfa_required) {
        setPendingToken(res.pending_token || '')
        setMode('mfa')
        setNotice('Password accepted — complete the second factor to finish signing in.')
        return
      }
      if (res.user) onAuthenticated(res.user)
    })

  const handleTotpLogin = () =>
    run(async () => {
      const res = await api.mfaTotpLogin(pendingToken, totpCode.trim())
      if (res.user) onAuthenticated(res.user)
    })

  const handleWebauthnLogin = () =>
    run(async () => {
      if (!window.PublicKeyCredential) {
        throw new Error('WebAuthn is not available in this browser/context (HTTPS origin required).')
      }
      const options = await api.webauthnLoginOptions(username.trim() || undefined)
      const assertion = (await navigator.credentials.get({
        publicKey: prepareAuthenticationOptions(options as Record<string, unknown>),
      })) as PublicKeyCredential | null
      if (!assertion) throw new Error('No security key assertion was produced.')
      const res = await api.webauthnLoginVerify(assertionToJSON(assertion) as Record<string, unknown>)
      if (res.user) onAuthenticated(res.user)
    })

  const handleResetRequest = () =>
    run(async () => {
      const res = await api.passwordResetRequest(username.trim())
      setNotice(res.message || 'If that account exists, a reset token has been issued.')
      if (res.dev_token) {
        setResetToken(res.dev_token)
        setNotice('DEMO MODE ONLY: the reset token is shown here because email delivery is not configured in this demo deployment.')
      }
      setMode('reset-confirm')
    })

  const handleResetConfirm = () =>
    run(async () => {
      await api.passwordResetConfirm(resetToken.trim(), newPassword)
      setNotice('Password updated. Sign in with your new password.')
      setMode('login')
      setPassword('')
      setNewPassword('')
    })

  const inputCls =
    'w-full px-3 py-2 rounded-md bg-cst-base border border-cst-border text-sm text-cst-ink placeholder:text-cst-dim focus:outline-none focus:border-cst-teal'
  const btnCls =
    'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-semibold bg-cst-teal text-[#04110f] hover:bg-cst-tealSoft disabled:opacity-50 transition'

  return (
    <div className="h-full flex items-center justify-center bg-cst-base p-4">
      <div className="w-full max-w-md cst-card border border-cst-borderHi shadow-2xl overflow-hidden">
        <div className="px-6 py-5 border-b border-cst-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-md bg-gradient-to-br from-[#0D9488] via-[#0EA5A4] to-[#38BDF8] flex items-center justify-center font-extrabold text-[13px] text-[#06131a]">
              CST
            </div>
            <div>
              <div className="text-sm font-bold text-white">CST Platform Enterprise</div>
              <div className="text-[11px] font-mono uppercase tracking-widest text-cst-tealSoft">Sign in · v2.0</div>
            </div>
          </div>
          <p className="text-xs text-cst-muted mt-3 leading-relaxed">
            Authorised users only. Sessions are server-side and revocable; failed attempts are throttled and audit-logged.
            Operational telemetry in this deployment is simulated and labelled as such.
          </p>
        </div>

        <form
          className="p-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (mode === 'login') void handlePasswordLogin()
            else if (mode === 'mfa') void handleTotpLogin()
            else if (mode === 'reset-request') void handleResetRequest()
            else void handleResetConfirm()
          }}
        >
          {mode !== 'reset-confirm' && (
            <label className="block">
              <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Username</span>
              <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
            </label>
          )}

          {mode === 'login' && (
            <>
              <label className="block">
                <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Password</span>
                <input className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
              </label>
              <button type="submit" className={`${btnCls} w-full`} disabled={busy || !username || !password}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Sign in
              </button>
              <button
                type="button"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-semibold bg-cst-elev border border-cst-borderHi text-cst-ink hover:border-cst-teal disabled:opacity-50"
                onClick={handleWebauthnLogin}
                disabled={busy}
              >
                <Fingerprint className="w-4 h-4 text-cst-tealSoft" /> Sign in with security key (WebAuthn)
              </button>
              <button
                type="button"
                className="w-full text-[11px] text-cst-muted hover:text-cst-tealSoft underline underline-offset-2"
                onClick={() => { setMode('reset-request'); setError(null) }}
              >
                Forgot your password?
              </button>
            </>
          )}

          {mode === 'mfa' && (
            <>
              <label className="block">
                <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Authenticator code (TOTP)</span>
                <input
                  className={inputCls}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                  required
                />
              </label>
              <button type="submit" className={`${btnCls} w-full`} disabled={busy || totpCode.length !== 6}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Verify &amp; sign in
              </button>
              <button
                type="button"
                className="w-full text-[11px] text-cst-muted hover:text-cst-tealSoft underline underline-offset-2"
                onClick={() => setMode('login')}
              >
                Back to sign in
              </button>
            </>
          )}

          {mode === 'reset-request' && (
            <>
              <p className="text-xs text-cst-muted leading-relaxed">
                Enter your username; if the account exists a single-use reset token (60 minutes) will be issued via the configured mail delivery.
              </p>
              <button type="submit" className={`${btnCls} w-full`} disabled={busy || !username}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Request reset token
              </button>
              <button type="button" className="w-full text-[11px] text-cst-muted hover:text-cst-tealSoft underline underline-offset-2" onClick={() => setMode('login')}>
                Back to sign in
              </button>
            </>
          )}

          {mode === 'reset-confirm' && (
            <>
              <label className="block">
                <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">Reset token</span>
                <input className={inputCls} value={resetToken} onChange={(e) => setResetToken(e.target.value)} required />
              </label>
              <label className="block">
                <span className="text-[11px] font-mono uppercase tracking-wider text-cst-dim">New password (min. 12 characters)</span>
                <input className={inputCls} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" required />
              </label>
              <button type="submit" className={`${btnCls} w-full`} disabled={busy || !resetToken || newPassword.length < 12}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Set new password
              </button>
              <button type="button" className="w-full text-[11px] text-cst-muted hover:text-cst-tealSoft underline underline-offset-2" onClick={() => setMode('login')}>
                Back to sign in
              </button>
            </>
          )}

          {notice && <div className="text-xs px-3 py-2 rounded bg-cst-teal/10 border border-cst-teal/30 text-cst-tealSoft">{notice}</div>}
          {error && <div className="text-xs px-3 py-2 rounded bg-red-950/60 border border-red-500/40 text-red-200">{error}</div>}
        </form>
      </div>
    </div>
  )
}
