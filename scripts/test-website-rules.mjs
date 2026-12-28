import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addWebsite, detectWebsite } from '../src/app/device-control/website-rules.ts';
import { websiteReport } from '../src/app/device-control/website-report.ts';

test('paste a complete page, mobile address or supported short link', () => {
  for (const [domain, urls] of Object.entries({
    'youtube.com': ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'https://youtube.com',
      'https://www.youtube.com/', 'https://m.youtube.com/', 'https://www.youtube.com/watch?v=example',
      'https://m.youtube.com/watch?v=example', 'https://www.youtube.com/shorts/example',
      'https://youtu.be/example', 'https://www.youtube-nocookie.com/embed/example',
      'http://music.youtube.com/', 'https://kids.youtube.com/', '  HTTPS://M.YouTuBe.Com.:443/watch?a=b#c  '],
    'chatgpt.com': ['chatgpt.com', 'www.chatgpt.com', 'https://chatgpt.com/', 'https://chatgpt.com/c/example',
      'app.chatgpt.com/ask'],
    'example.com': ['https://www.example.com/products/item?id=123', 'https://example.com/path/page?query=value#section',
      'www.example.com:8080/path?q=chatgpt.com', 'example.com/path with spaces', 'example.com/#hi'],
    'example.co.uk': ['www.example.co.uk.', 'https://mobile.example.co.uk/page'],
    'xn--bcher-kva.de': ['https://www.bücher.de/path', 'XN--BCHER-KVA.DE'],
    'xn--90w.xn--fiqs8s': ['https://海.中国/'],
  })) {
    for (const url of urls) assert.deepEqual(detectWebsite(url), { domain }, url);
  }
});

test('tenant, service and lookalike boundaries', () => {
  for (const domain of ['tenant.github.io', 'm.github.io', 'tenant.blogspot.com', 'tenant.wordpress.com',
    'tenant.s3.amazonaws.com', 'docs.google.com', 'chat.openai.com', 'notyoutube.com',
    'youtube.com.example.org', 'youtu.be.example.org', 'chatgpt.com.example.org']) {
    assert.deepEqual(detectWebsite('https://www.' + domain + '/path'), {domain});
  }
  assert.equal(addWebsite(['youtube.com'], 'notyoutube.com', true).domain, 'notyoutube.com');
  assert.equal(addWebsite(['tenant.github.io'], 'other.github.io', true).domain, 'other.github.io');
});

test('reject credentials, bad hostnames, unsupported inputs, shared suffixes and generic short links', () => {
  for (const value of ['', '  ', '.', '*.example.com', 'example', 'https:///example.com', 'ftp://example.com/path',
    'javascript:example.com', 'localhost:80', 'https://127.0.0.1/', 'https://[::1]/', '2130706433',
    'https://example.com@bad.org', 'https://@bad.org/', 'bad.org\\@example.com', 'example.com:0oops',
    'exa mple.com', 'exa\tmple.com', 'example.com\nbad.org', 'a'.repeat(64) + '.com', 'example..org',
    'example.org..', '_foo.com', 'a-.com', '-foo.com', 'example.com:65536', 'example.unknowntld',
    'co.uk', 'wordpress.com', 'github.io', 's3.amazonaws.com', 'https://bit.ly/example', 't.co/link']) {
    assert.ok(detectWebsite(value).error, value);
  }
});

test('deduplicate, explicitly expand a legacy rule and honor the 250-rule limit', () => {
  const legacy = ['m.youtube.com', 'music.youtube.com', 'youtu.be', 'chatgpt.com'];
  const changed = addWebsite(legacy, 'https://m.youtube.com/watch?v=private', true);
  assert.deepEqual(changed.domains, ['chatgpt.com', 'youtube.com']);
  assert.deepEqual(changed.replaced, legacy.slice(0, 3));
  assert.deepEqual(legacy, ['m.youtube.com', 'music.youtube.com', 'youtu.be', 'chatgpt.com']);
  assert.ok(addWebsite(changed.domains, 'youtu.be/private', true).error);
  assert.ok(addWebsite(['google.com'], 'docs.google.com', true).error);
  assert.ok(addWebsite(['xn--bcher-kva.de'], 'BÜCHER.de', true).error);
  assert.deepEqual(addWebsite(['youtu.be'], 'youtube.com', false).domains, ['youtu.be', 'youtube.com']);
  assert.ok(addWebsite(Array.from({length: 250}, (_, i) => i + '.com'), 'example.com', true).error);
});

const now = Date.now();
const iso = age => new Date(now - age * 60_000).toISOString();
const current = {
  state: 'active', management_mode: 'standard', last_seen: iso(0), capabilities: { notifications: true },
  version: 3, website_version: 3, website_observed_at: iso(1), website_state: 'active',
};
function report(changes, status = 'applied', disconnected = false, refreshing = false) {
  return websiteReport({
    device: { ...current, ...changes }, commands: [{version: 3, status}],
    policy: {web: {mode: 'blocklist', domains: ['youtube.com']}},
  }, now, disconnected, refreshing);
}

test('only a fresh matching website report confirms enforcement', () => {
  assert.equal(report({}).title, 'Protection active');
  assert.match(report({}).detail, /Restrictions applied/);
  assert.match(report({}).detail, /Chrome.*open connections.*cached IP addresses/);
  assert.equal(report({ website_state: null }).title, 'No device-wide report');
  assert.equal(report({ website_version: 2 }).title, 'Synchronization pending');
  assert.equal(report({ website_version: 2 }, 'failed').title, 'Synchronization failed');
  assert.equal(report({ website_observed_at: iso(11) }).title, 'Waiting for a fresh report');
  assert.equal(report({ capabilities: { notifications: false } }).title, 'Permission required');
  assert.equal(report({ needs_sign_in: true }).title, 'Sign-in required');
  assert.equal(report({ last_seen: iso(35) }).title, 'Device may be offline');
  assert.equal(report({}, 'applied', true).title, 'Status unavailable');
  assert.equal(report({}, 'applied', false, true).title, 'Synchronization pending');
  for (const state of ['starting', 'inactive', 'interrupted', 'failed', 'offline', 'private_dns', 'vpn_conflict', 'permission_required']) {
    assert.notEqual(report({ website_state: state }).tone, 'ok', state);
  }
  for (const bad of ['invalid', null, iso(-10)]) {
    assert.notEqual(report({ website_observed_at: bad }).tone, 'ok');
    assert.notEqual(report({ last_seen: bad }).tone, 'ok');
  }
});
