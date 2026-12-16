type Fetcher = typeof fetch
export type PushResult = 'sent' | 'retry' | 'invalid_token'
export type FirebaseAccount = { project_id: string; client_email: string; private_key: string }

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

// Keep the signing key in the Edge secrets store. Only short-lived OAuth tokens leave this process.
export async function mintAccessToken(account: FirebaseAccount, send: Fetcher = fetch) {
  const oauth = 'https://oauth2.googleapis.com/token'
  const issued = Math.floor(Date.now() / 1000)
  const encode = (value: object) => base64url(new TextEncoder().encode(JSON.stringify(value)))
  const assertion = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: oauth, iat: issued, exp: issued + 3600,
  })
  const pem = account.private_key.replace(/-----[^-]+-----|\s/g, '')
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(assertion))
  const response = await send(oauth, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: assertion + '.' + base64url(new Uint8Array(signature)) }),
  })
  if (!response.ok) throw new Error('Firebase authorization failed')
  const value = await response.json()
  if (!value.access_token || value.token_type?.toLowerCase() !== 'bearer') throw new Error('Invalid OAuth response')
  return String(value.access_token)
}

export async function signalDevice(project: string, access: string, token: string, send: Fetcher = fetch): Promise<PushResult> {
  const response = await send('https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(project) + '/messages:send', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, data: { kind: 'policy_available' },
      android: { priority: 'NORMAL', ttl: '3600s', collapse_key: 'device-policy' } } }),
  })
  if (response.ok) return 'sent'
  const body = await response.json().catch(() => null)
  return body?.error?.details?.some((detail: { errorCode?: string }) => detail.errorCode === 'UNREGISTERED')
    ? 'invalid_token' : 'retry'
}

// Subscription endpoints are user-supplied. Limit the dispatcher's outbound HTTP destinations.
export function browserPushEndpoint(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
    return url.hostname === 'fcm.googleapis.com' || url.hostname === 'web.push.apple.com' ||
      url.hostname === 'push.services.mozilla.com' || url.hostname.endsWith('.push.services.mozilla.com') ||
      url.hostname.endsWith('.notify.windows.com') || url.hostname.endsWith('.push.apple.com')
  } catch { return false }
}

const notices: Record<string, string> = {
  paired: 'A new device was linked to your family.',
  protection_changed: 'Device protection settings have changed.',
  permission_lost: 'A family device lost a protection permission. Open Device Control to review.',
  new_app: 'New apps are available to review.',
  limit_reached: 'A device reported a screen-time limit.',
  access_requested: 'Your child requested access to an app.',
  unlinked: 'A device confirmed that its family restrictions were removed.',
  offline: 'A linked device has not checked in for 24 hours.',
}

export function parentNotice(event: { kind: string; event_id: string; occurred_at: string }) {
  return JSON.stringify({ title: 'JruJu TV', body: notices[event.kind] || 'Device Control has an update.',
    icon: '/icons/icon-192x192.png', badge: '/icons/notification-badge-v1.png',
    data: { url: '/device-control', event_id: event.event_id, occurred_at: event.occurred_at } })
}
