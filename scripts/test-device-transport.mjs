import assert from 'node:assert/strict';
import test from 'node:test';
import { browserPushEndpoint, mintAccessToken, parentNotice, signalDevice } from '../supabase/functions/device-dispatch/transport.ts';

test('FCM receives only a collapsible normal-priority wake-up signal', async () => {
  const result = await signalDevice('project', 'oauth', 'installation', async (url, init) => {
    assert.equal(url, 'https://fcm.googleapis.com/v1/projects/project/messages:send');
    assert.equal(init.headers.Authorization, 'Bearer oauth');
    assert.equal(init.redirect, 'error');
    const { message } = JSON.parse(init.body);
    assert.deepEqual(message.data, { kind: 'policy_available' });
    assert.equal(message.android.priority, 'NORMAL');
    assert.equal(message.token, 'installation');
    return Response.json({ name: 'accepted' });
  });
  assert.equal(result, 'sent');
  const sendError = (status, detail) => async () => Response.json({ error: { details: [detail] } }, { status });
  assert.equal(await signalDevice('p', 'a', 't', sendError(404, { errorCode: 'UNREGISTERED' })), 'invalid_token');
  assert.equal(await signalDevice('p', 'a', 't', sendError(503, {})), 'retry');
});

test('Google OAuth assertion verifies with the public key and requests only FCM scope', async () => {
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const keys = await crypto.subtle.generateKey({ ...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  const key = Buffer.from(await crypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64');
  const token = await mintAccessToken({ project_id: 'test', client_email: 'worker@example.invalid', private_key: key }, async (url, init) => {
    const [header, claims, sig] = init.body.get('assertion').split('.');
    assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'RS256');
    assert.equal(await crypto.subtle.verify(algorithm, keys.publicKey, Buffer.from(sig, 'base64url'), Buffer.from(header + '.' + claims)), true);
    const data = JSON.parse(Buffer.from(claims, 'base64url'));
    assert.equal(data.aud, url);
    assert.equal(data.iss, 'worker@example.invalid');
    assert.equal(data.exp - data.iat, 3600);
    assert.equal(data.scope, 'https://www.googleapis.com/auth/firebase.messaging');
    return Response.json({ access_token: 'short-lived', token_type: 'Bearer' });
  });
  assert.equal(token, 'short-lived');
});

test('Web Push is confined to recognized browser providers and uses the existing notification receipt', () => {
  assert.equal(browserPushEndpoint('https://fcm.googleapis.com/fcm/send/test'), true);
  for (const endpoint of ['http://fcm.googleapis.com', 'https://fcm.googleapis.com.invalid', 'https://127.0.0.1', 'https://name@fcm.googleapis.com', 'https://fcm.googleapis.com:123']) {
    assert.equal(browserPushEndpoint(endpoint), false);
  }
  const payload = JSON.parse(parentNotice({ kind: 'access_requested', event_id: 'test', occurred_at: '2026-12-06' }));
  assert.equal(payload.data.url, '/device-control');
  assert.equal(payload.data.event_id, 'test');
  assert.equal(payload.title, 'JruJu TV');
  const permission = JSON.parse(parentNotice({ kind: 'permission_lost', event_id: 'test', occurred_at: '2026-12-06' }));
  assert.match(permission.body, /lost a protection permission/);
  assert.equal(permission.data.url, '/device-control');
});
