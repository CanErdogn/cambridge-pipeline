// Runs against the Firebase emulators and a stand-in for Claude. See `npm test`.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';

const seen = [];
const claude = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = JSON.parse(Buffer.concat(chunks));
  seen.push(body);
  const text = JSON.stringify(body.messages).includes('This is a flyer')
    ? 'Here it is:\n{"title":"Test Mixer","date":"2099-01-02","start":"19:00","end":"21:00","location":"Walker Memorial"}'
    : 'Get a haircut first.';
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  send('content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
  send('message_stop', {});
  res.end();
});

const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const DOCS = 'http://127.0.0.1:8080/v1/projects/demo-cambridge/databases/(default)/documents';
let site, base, browser;

async function account(email) {
  const r = await fetch(`${AUTH}/accounts:signInWithIdp?key=demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: email, email, email_verified: true }))}&providerId=google.com`,
      requestUri: 'http://localhost', returnSecureToken: true,
    }),
  });
  const { localId, idToken } = await r.json();
  return { uid: localId, token: idToken };
}
const firestore = (path, token, options = {}) => fetch(`${DOCS}/${path}`, {
  ...options,
  headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
});
const askApi = (token, body) => fetch(`${base}/api/ask`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
  body: JSON.stringify(body),
});
const hello = { messages: [{ role: 'user', content: 'What first?' }] };

before(async () => {
  await new Promise((r) => claude.listen(0, '127.0.0.1', r));
  process.env.ANTHROPIC_API_KEY = 'test';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${claude.address().port}`;
  process.env.DAILY_LIMIT = '3';
  ({ server: site } = await import('../scripts/dev.mjs'));
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${site.address().port}`;
  const local = '/opt/pw-browsers/chromium';
  browser = await chromium.launch(existsSync(local) ? { executablePath: local } : {});
});
after(async () => { await browser?.close(); site?.close(); claude.close(); });

test('one account cannot read or write another account', async () => {
  const [ann, bob] = await Promise.all([account('ann@example.com'), account('bob@example.com')]);
  const doc = { method: 'PATCH', body: JSON.stringify({ fields: { name: { stringValue: 'x' } } }) };
  assert.equal((await firestore(`users/${ann.uid}/items/p1`, ann.token, doc)).status, 200);
  assert.equal((await firestore(`users/${ann.uid}/items/p1`, ann.token)).status, 200);
  assert.equal((await firestore(`users/${ann.uid}/items/p1`, bob.token)).status, 403);
  assert.equal((await firestore(`users/${ann.uid}/items`, bob.token)).status, 403);
  assert.equal((await firestore(`users/${ann.uid}/items/p1`, bob.token, doc)).status, 403);
  assert.equal((await firestore(`users/${ann.uid}/items/p1`)).status, 403);
});

test('Claude needs a sign-in, stops at the daily limit, and the count cannot be reset', async () => {
  assert.equal((await askApi(null, hello)).status, 401);
  assert.equal((await askApi('junk', hello)).status, 401);
  const cat = await account('cat@example.com');
  assert.equal((await askApi(cat.token, { messages: [] })).status, 400);
  for (let i = 0; i < 3; i++) {
    const r = await askApi(cat.token, hello);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /haircut[\s\S]*"done":true/);
  }
  assert.equal((await askApi(cat.token, hello)).status, 429);
  const count = `usage/${cat.uid}_${new Date().toISOString().slice(0, 10)}`;
  const reset = { method: 'PATCH', body: JSON.stringify({ fields: { n: { integerValue: '0' } } }) };
  assert.equal((await firestore(count, cat.token, reset)).status, 403);
  assert.equal((await firestore(count, cat.token, { method: 'DELETE' })).status, 403);
});

async function signIn(page, email) {
  await page.goto(base);
  await page.evaluate((e) => { window.testEmail = e; }, email);
  await page.click('#gbtn');
  await page.waitForSelector('#gate', { state: 'hidden' });
}

test('sign in, use the app, come back, switch person, delete the account', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (process.env.SHOTS) { await page.goto(base); await page.waitForSelector('#gbtn'); await page.screenshot({ path: `${process.env.SHOTS}/signin-desktop.png` }); }
  await signIn(page, 'dana@example.com');

  await page.waitForSelector('#ob:not([hidden])');
  for (let i = 0; i < 12; i++) {
    await page.click('#ob [data-sw="1"]');
    await page.waitForFunction((n) => document.querySelector('#obcount').textContent.startsWith(`${n} `) || !document.querySelector('#obdone').hidden, i + 1);
  }
  await page.click('#obGo');
  await page.click('#openPeople');
  await page.click('#addP');
  await page.fill('#f-name', 'Sam from climbing');
  await page.click('#pf button.pri');
  await page.waitForSelector('text=Sam from climbing');
  await page.click('#people [data-close]');
  await page.click('#openCoach');
  await page.fill('#q', 'What should I fix first?');
  await page.click('#send');
  await page.waitForSelector('#log >> text=Get a haircut first.');
  await page.click('#coach [data-close]');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('#flyer', { name: 'f.png', mimeType: 'image/png', buffer: png });
  await page.click('#addFly');
  await page.waitForSelector('text=Added to your events');
  if (process.env.SHOTS) { await page.waitForTimeout(3500); await page.screenshot({ path: `${process.env.SHOTS}/app-desktop.png` }); }

  await page.reload();
  await page.waitForSelector('#gate', { state: 'hidden' });
  await page.click('#openPeople');
  await page.waitForSelector('text=Sam from climbing');
  assert.equal(await page.isVisible('#ob'), false);

  await page.click('#people [data-close]');
  await page.click('#acct');
  await page.click('#acctout');
  await page.waitForSelector('#gbtn');
  await signIn(page, 'eli@example.com');
  await page.waitForSelector('#ob:not([hidden])');
  const text = await page.evaluate(() => document.body.innerHTML + JSON.stringify(localStorage));
  assert.ok(!text.includes('Sam from climbing') && !text.includes('Get a haircut first'));

  const before = await page.evaluate(() => localStorage.getItem('cp_uid'));
  await page.evaluate(() => document.querySelector('#acct').click());
  await page.click('#acctdel');
  await page.click('#acctyes');
  await page.waitForSelector('#gbtn');
  const left = await fetch(`${DOCS}/users/${before}/items`, { headers: { authorization: 'Bearer owner' } });
  assert.equal((await left.json()).documents, undefined);
  assert.deepEqual(errors, []);
  assert.equal(seen.at(-1).model, 'claude-opus-5-6');
  await context.close();
});
