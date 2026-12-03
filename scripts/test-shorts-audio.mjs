// Run against a local production build with CHROME_PATH and optional BASE_URL.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await puppeteer.launch({ executablePath, headless: true });
const nav = 'nav[aria-label="Mobile navigation"]';

async function makeClip() {
  const page = await browser.newPage();
  try {
    // Record our own clip with a real audio track. Only the fixture tab is activated.
    const bytes = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 90;
      canvas.height = 160;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const audio = new AudioContext();
      await audio.resume();
      const dest = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.connect(dest);
      tone.start();
      stream.addTrack(dest.stream.getAudioTracks()[0]);
      const chunks = [];
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus' });
      recorder.ondataavailable = event => chunks.push(event.data);
      const done = new Promise(resolve => { recorder.onstop = resolve; });
      recorder.start();
      const paint = setInterval(() => { ctx.fillStyle = Date.now() % 2 ? 'red' : 'blue'; ctx.fillRect(0, 0, 90, 160); }, 80);
      await new Promise(resolve => setTimeout(resolve, 1800));
      clearInterval(paint);
      recorder.stop();
      await done;
      tone.stop();
      stream.getTracks().forEach(track => track.stop());
      await audio.close();
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    });
    return Buffer.from(bytes);
  } finally { await page.close(); }
}

async function fixturePage(clip) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  const videos = Array.from({ length: 7 }, (_, index) => ({
    id: 'fixture-' + index, youtube_video_id: 'testvideo0' + index, is_short: true,
    title: 'Original ' + index, channel_id: 'channel', duration_seconds: 2,
    storage_url: '/fixture/' + index + '.webm', media_status: 'ready',
  }));
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/shorts/feed') return request.respond({
      status: 200, contentType: 'application/json', body: JSON.stringify({ videos, next_cursor: null }),
    });
    if (url.pathname.startsWith('/fixture/')) return request.respond({ status: 200, contentType: 'video/webm', body: clip });
    if (/record_short_progress|\/api\/shorts\/unplayable/.test(url.pathname)) return request.respond({ status: 200, body: '{}' });
    return request.continue();
  });
  return page;
}

const activeVideo = 'article:not([inert]) video';
async function expectPlayback(page, index, muted) {
  await page.waitForFunction((selector, index, muted) => {
    const video = document.querySelector(selector);
    return video?.src.endsWith('/' + index + '.webm') && !video.paused && video.muted === muted &&
      video.currentTime > 0 && video.webkitAudioDecodedByteCount > 0 &&
      document.querySelector('[aria-label="Sound"]').getAttribute('aria-pressed') === String(!muted);
  }, { timeout: 12000 }, activeVideo, index, muted).catch(async error => {
    console.error('Expected', { index, muted }, await page.evaluate(() => ({
      active: document.querySelector('article:not([inert])')?.textContent,
      sound: document.querySelector('[aria-label="Sound"]')?.textContent,
      media: [...document.querySelectorAll('video')].map(v => ({
        src: v.currentSrc, time: v.currentTime, muted: v.muted, paused: v.paused,
        audio: v.webkitAudioDecodedByteCount, error: v.error?.code,
      })),
    })));
    throw error;
  });
  assert.equal(await page.$$eval('video', videos => videos.filter(video => !video.paused).length), 1);
  assert.equal(await page.$$eval('iframe', frames => frames.length), 0);
}

try {
  const clip = await makeClip();
  const page = await fixturePage(clip);
  await page.goto(base, { waitUntil: 'networkidle2' });
  await page.tap(nav + ' a[href="/shorts"]');
  await expectPlayback(page, 0, false);
  await page.tap('[aria-label="Sound"]');
  await expectPlayback(page, 0, true);
  await page.$eval('#shorts-track', el => el.scrollTo({ top: el.clientHeight, behavior: 'instant' }));
  await expectPlayback(page, 1, true);
  await page.tap('[aria-label="Sound"]');
  await expectPlayback(page, 1, false);
  await page.$eval('#shorts-track', el => el.scrollTo({ top: el.clientHeight * 2, behavior: 'instant' }));
  await expectPlayback(page, 2, false);
  await page.tap('article:not([inert]) footer button');
  await page.waitForFunction(selector => document.querySelector(selector)?.paused, {}, activeVideo);
  await page.tap('[aria-label="Sound"]');
  assert.equal(await page.$eval(activeVideo, video => video.paused), true);
  await page.tap(nav + ' a[href="/"]');
  await page.waitForSelector('#shorts-track', { hidden: true });
  await page.tap(nav + ' a[href="/shorts"]');
  await expectPlayback(page, 0, true);
  console.log('PASS native Home entry, mute, scroll, pause, re-entry and exclusive playback');

  const cold = await fixturePage(clip);
  await cold.goto(base + '/shorts', { waitUntil: 'networkidle2' });
  await expectPlayback(cold, 0, true);
  await cold.tap('[aria-label="Sound"]');
  await expectPlayback(cold, 0, false);
  console.log('PASS cold unactivated entry falls back to muted video and the sound button restores audio');
} finally { await browser.close(); }
