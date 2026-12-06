// @deno-types="npm:@types/web-push@3.6.4"
import webpush from 'web-push'
import { browserPushEndpoint, mintAccessToken, parentNotice, signalDevice } from './transport.ts'
import type { FirebaseAccount, PushResult } from './transport.ts'

const env = (key: string) => Deno.env.get(key)

function rpc(name: 'dc_claim_push', parameters: { p_limit: number }): Promise<Command[]>
function rpc(name: 'dc_claim_notices'): Promise<Notice[]>
function rpc(name: 'dc_finish_push' | 'dc_finish_notice' | 'dc_maintenance', parameters?: Record<string, unknown>): Promise<void>
async function rpc(name: string, parameters: Record<string, unknown> = {}): Promise<unknown> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!key) throw new Error('Service credentials missing')
  const response = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + name, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(parameters),
  })
  if (!response.ok) throw new Error('Device dispatcher database request failed')
  const body = await response.text()
  return body ? JSON.parse(body) : null
}

type Command = { id: string; lease_id: string; token: string }
let access: { token: string; until: number } | undefined

async function deliverCommands() {
  const secret = env('DEVICE_FCM_SERVICE_ACCOUNT_JSON')
  if (!secret) return 'unconfigured'
  const jobs = await rpc('dc_claim_push', { p_limit: 20 })
  if (jobs.length === 0) return 0
  const account: FirebaseAccount = JSON.parse(secret)
  if (!access || access.until <= Date.now()) {
    access = { token: await mintAccessToken(account), until: Date.now() + 50 * 60_000 }
  }
  const oauthToken = access.token
  await Promise.all(jobs.map(async job => {
    let result: PushResult = 'retry'
    try { result = await signalDevice(account.project_id, oauthToken, job.token) }
    finally { await rpc('dc_finish_push', { p_id: job.id, p_lease: job.lease_id, p_result: result }) }
  }))
  return jobs.length
}

type Notice = { event_id: string; subscription_id: string; lease_id: string; kind: string;
  occurred_at: string; endpoint: string; p256dh: string; auth: string }

async function deliverNotices() {
  const pub = env('VAPID_PUBLIC_KEY'), privateKey = env('VAPID_PRIVATE_KEY'), subject = env('VAPID_SUBJECT')
  if (!pub || !privateKey || !subject) return 'unconfigured'
  const jobs = await rpc('dc_claim_notices')
  await Promise.all(jobs.map(async job => {
    let retry = false
    try {
      if (browserPushEndpoint(job.endpoint)) {
        await webpush.sendNotification({ endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
          parentNotice(job), { TTL: 3600, urgency: 'normal', timeout: 8000,
            vapidDetails: { subject, publicKey: pub, privateKey } })
      }
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode
      retry = !status || status >= 500 || [401, 403, 408, 429].includes(status)
    }
    await rpc('dc_finish_notice', { p_event: job.event_id, p_subscription: job.subscription_id,
      p_lease: job.lease_id, p_retry: retry })
  }))
  return jobs.length
}

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const secret = env('DEVICE_DISPATCH_SECRET')
  if (!secret || secret.length < 32) return new Response(null, { status: 503 })
  const provided = req.headers.get('x-device-dispatch-secret') || ''
  const digest = async (v: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))
  const [a, b] = await Promise.all([digest(secret), digest(provided)])
  if (a.reduce((diff, v, i) => diff | (v ^ b[i]), 0)) return new Response(null, { status: 403 })
  const results = await Promise.allSettled([deliverCommands(), deliverNotices(), rpc('dc_maintenance')])
  if (results.some(r => r.status === 'rejected')) return Response.json({ error: 'Dispatcher needs attention' }, { status: 503 })
  const [commands, notices] = results as PromiseFulfilledResult<unknown>[]
  return Response.json({ commands: commands.value, notices: notices.value })
})
