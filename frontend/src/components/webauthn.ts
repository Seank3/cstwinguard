// Browser WebAuthn helpers (CST Enterprise V2.0).
// Converts between the server's base64url JSON options/credentials (pywebauthn)
// and the Uint8Array shapes the browser Credential Management API expects.
// No credential material is generated or stored here — authenticators hold
// private keys; this module only transports public assertions.

export function b64urlToBytes(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/')
  const bytes = Uint8Array.from(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)), (c) => c.charCodeAt(0))
  return bytes
}

export function bytesToB64url(bytes: ArrayBuffer | Uint8Array | null | undefined): string {
  if (!bytes) return ''
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  view.forEach((b) => { binary += String.fromCharCode(b) })
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

type JsonRecord = Record<string, unknown>

/** Prepare server authentication options JSON for navigator.credentials.get(). */
export function prepareAuthenticationOptions(options: JsonRecord): PublicKeyCredentialRequestOptions {
  const prepared: JsonRecord = { ...options }
  if (typeof prepared.challenge === 'string') {
    prepared.challenge = b64urlToBytes(prepared.challenge)
  }
  const allow = prepared.allowCredentials as Array<JsonRecord> | undefined
  if (Array.isArray(allow)) {
    prepared.allowCredentials = allow.map((c) => ({
      ...c,
      id: typeof c.id === 'string' ? b64urlToBytes(c.id) : c.id,
    }))
  }
  return prepared as unknown as PublicKeyCredentialRequestOptions
}

/** Prepare server registration options JSON for navigator.credentials.create(). */
export function prepareRegistrationOptions(options: JsonRecord): PublicKeyCredentialCreationOptions {
  const prepared: JsonRecord = { ...options }
  if (typeof prepared.challenge === 'string') {
    prepared.challenge = b64urlToBytes(prepared.challenge)
  }
  const user = prepared.user as JsonRecord | undefined
  if (user && typeof user.id === 'string') {
    prepared.user = { ...user, id: b64urlToBytes(user.id) }
  }
  const exclude = prepared.excludeCredentials as Array<JsonRecord> | undefined
  if (Array.isArray(exclude)) {
    prepared.excludeCredentials = exclude.map((c) => ({
      ...c,
      id: typeof c.id === 'string' ? b64urlToBytes(c.id) : c.id,
    }))
  }
  return prepared as unknown as PublicKeyCredentialCreationOptions
}

function responseField(cred: PublicKeyCredential, field: string): string {
  const response = cred.response as unknown as Record<string, ArrayBuffer | null>
  return bytesToB64url(response?.[field] ?? null)
}

/** Serialize an authentication assertion for the server. */
export function assertionToJSON(cred: PublicKeyCredential): JsonRecord {
  const withToJSON = cred as PublicKeyCredential & { toJSON?: () => JsonRecord }
  if (typeof withToJSON.toJSON === 'function') {
    return withToJSON.toJSON()
  }
  return {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      authenticatorData: responseField(cred, 'authenticatorData'),
      clientDataJSON: responseField(cred, 'clientDataJSON'),
      signature: responseField(cred, 'signature'),
      userHandle: responseField(cred, 'userHandle'),
    },
  }
}

/** Serialize a registration attestation for the server. */
export function attestationToJSON(cred: PublicKeyCredential): JsonRecord {
  // Modern browsers expose PublicKeyCredential.toJSON() which correctly
  // base64url-encodes the attestationObject. Fall back to manual fields.
  const withToJSON = cred as PublicKeyCredential & { toJSON?: () => JsonRecord }
  if (typeof withToJSON.toJSON === 'function') {
    return withToJSON.toJSON()
  }
  const authenticator = cred.response as AuthenticatorAttestationResponse
  let transports: string[] | undefined
  try {
    transports = authenticator.getTransports?.()
  } catch {
    transports = undefined
  }
  return {
    id: cred.id,
    rawId: bytesToB64url(cred.rawId),
    type: cred.type,
    response: {
      attestationObject: bytesToB64url(authenticator.getAuthenticatorData()),
      clientDataJSON: bytesToB64url(cred.response.clientDataJSON),
      transports,
    },
  }
}
