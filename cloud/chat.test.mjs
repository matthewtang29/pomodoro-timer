// Tests for the chat Worker (chat-worker.js). Run from this folder:   node chat.test.mjs   (Node 22.13+)
// Google's keys and Claude are stand-ins, and the database is SQLite in memory (D1 is SQLite too):
// nothing here talks to the network or costs anything. The chat itself is tested in ../chat-tests.html.
import { DatabaseSync } from 'node:sqlite';
import worker from './chat-worker.js';

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else { failed++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)); }
}
console.error = () => {};
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- stand-ins
const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const good = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
const bad = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', good.publicKey), kid: 'k1', use: 'sig' };
const b64 = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
async function token(claims = {}, { head = {}, key = good } = {}) {
  const h = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...head });
  const p = b64({ iss: 'https://securetoken.google.com/pomodoro-timer-8d10f', aud: 'pomodoro-timer-8d10f', sub: 'owner1', iat: now() - 10, auth_time: now() - 10, exp: now() + 3000, ...claims });
  const s = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, Buffer.from(h + '.' + p));
  return `${h}.${p}.${Buffer.from(s).toString('base64url')}`;
}

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const one = s => {
    const st = db.prepare(s.sql);
    const args = Object.fromEntries((s.args || []).map((v, i) => ['?' + (i + 1), v]));
    return /^\s*(SELECT)|RETURNING/i.test(s.sql) ? { results: st.all(args) } : (st.run(args), { results: [] });
  };
  const api = {
    broken: false,
    prepare: sql => ({ sql, bind(...args) { return { sql, args, run: async () => { await wait(0); if (api.broken) throw new Error('down'); return one({ sql, args }); } }; } }),
    async batch(list) { await wait(0); db.exec('BEGIN'); try { const r = list.map(one); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    used: () => (db.prepare("SELECT count(*) c FROM sqlite_master WHERE name = 'chat_budget'").get().c ? (db.prepare('SELECT used FROM chat_budget').get() || { used: 0 }).used : 0),
    set: used => db.prepare('UPDATE chat_budget SET used = ?, n = 0').run(used),
  };
  return api;
}

const sse = list => list.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const USAGE = { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 3000, output_tokens: 400 };
const COST = 1000 * 100 + 2000 * 125 + 3000 * 10 + 400 * 500;
function reply({ usage = USAGE, cut = false, text = 'Hello' } = {}) {
  const all = [
    { type: 'message_start', message: { id: 'm', role: 'assistant', content: [], usage: { ...usage, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
  ];
  if (!cut) all.push({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: usage.output_tokens } }, { type: 'message_stop' });
  return sse(all);
}
let claude = () => new Response(reply(), { headers: { 'Content-Type': 'text/event-stream' } });
let asked = [], keyFetches = 0;
globalThis.fetch = async (url, opts) => {
  if (String(url).includes('securetoken@system')) { keyFetches++; return Response.json({ keys: [jwk] }, { headers: { 'Cache-Control': 'public, max-age=20000' } }); }
  if (String(url) !== 'https://api.anthropic.com/v1/messages') throw new Error('unexpected address ' + url);
  asked.push({ headers: opts.headers, body: JSON.parse(new TextDecoder().decode(opts.body)) });
  return claude();
};

const LIVE = 'https://matthewtang29.github.io';
const TALK = { system: 'Be brief.', tools: [{ name: 'find_tasks', description: 'Finds', input_schema: { type: 'object' } }], messages: [{ role: 'user', content: 'Hi' }] };
const env = (over = {}) => ({ ANTHROPIC_API_KEY: 'test-key', OWNER_UID: 'owner1', MONTHLY_LIMIT_USD: '2', DB: fakeD1(), ...over });
const OK = await token();
async function call(e, { method = 'POST', body = TALK, auth = 'Bearer ' + OK, origin = LIVE, read = true } = {}) {
  const jobs = [];
  const headers = { ...(origin ? { Origin: origin } : {}), ...(auth ? { Authorization: auth } : {}) };
  const r = await worker.fetch(new Request('https://chat.example/', { method, headers, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }), e, { waitUntil: p => jobs.push(p) });
  const out = { status: r.status, headers: r.headers, res: r, jobs };
  if (read) { out.text = await r.text(); await Promise.all(jobs); try { out.json = JSON.parse(out.text); } catch (x) {} }
  return out;
}
const refused = async (name, status, code, e, opts) => {
  const before = asked.length, r = await call(e, opts);
  check(name, r.status === status && r.json && r.json.error === code && asked.length === before, [r.status, r.text]);
  return r;
};

// ---------------------------------------------------------------- who gets in
{
  const e = env();
  const r = await call(e);
  check('the owner gets the reply, passed on untouched', r.status === 200 && r.text === reply() && /event-stream/.test(r.headers.get('Content-Type')), r.text);
  check('CORS for the live site only', r.headers.get('Access-Control-Allow-Origin') === LIVE);
  await refused('no token', 401, 'signin', e, { auth: '' });
  await refused('not a token', 401, 'signin', e, { auth: 'Bearer abc' });
  await refused('signed by someone else', 401, 'signin', e, { auth: 'Bearer ' + await token({}, { key: bad }) });
  await refused('alg none', 401, 'signin', e, { auth: 'Bearer ' + (await token({}, { head: { alg: 'none' } })) });
  await refused('unknown key id', 401, 'signin', e, { auth: 'Bearer ' + (await token({}, { head: { kid: 'other' } })) });
  await refused('expired', 401, 'signin', e, { auth: 'Bearer ' + await token({ exp: now() - 1 }) });
  await refused('no expiry', 401, 'signin', e, { auth: 'Bearer ' + await token({ exp: undefined }) });
  await refused('issued in the future', 401, 'signin', e, { auth: 'Bearer ' + await token({ iat: now() + 600 }) });
  await refused('signed in in the future', 401, 'signin', e, { auth: 'Bearer ' + await token({ auth_time: now() + 600 }) });
  await refused('another project', 401, 'signin', e, { auth: 'Bearer ' + await token({ aud: 'other' }) });
  await refused('another issuer', 401, 'signin', e, { auth: 'Bearer ' + await token({ iss: 'https://securetoken.google.com/other' }) });
  await refused('no account id', 401, 'signin', e, { auth: 'Bearer ' + await token({ sub: '' }) });
  await refused('a real sign-in that is not the owner', 403, 'not_you', e, { auth: 'Bearer ' + await token({ sub: 'someone' }) });
  const parts = OK.split('.');
  await refused('claims changed after signing', 401, 'signin', e, { auth: `Bearer ${parts[0]}.${b64({ ...JSON.parse(Buffer.from(parts[1], 'base64url')), exp: now() + 9999 })}.${parts[2]}` });
  check('Google\'s keys are kept between requests', keyFetches === 1, keyFetches);
  const o = await refused('another website', 403, 'origin', e, { origin: 'https://evil.example' });
  check('  and no CORS for it', !o.headers.get('Access-Control-Allow-Origin'));
  await refused('no origin', 403, 'origin', e, { origin: '' });
  await refused('a look-alike origin', 403, 'origin', e, { origin: LIVE + '.evil.example' });
  check('local preview is allowed', (await call(e, { origin: 'http://localhost:8765' })).status === 200);
  const pre = await call(e, { method: 'OPTIONS', auth: '' });
  check('preflight', pre.status === 204 && /Authorization/.test(pre.headers.get('Access-Control-Allow-Headers')));
  await refused('other methods', 405, 'method', e, { method: 'PUT' });
}

// ---------------------------------------------------------------- set-up mistakes never leave it open
for (const [name, over] of [['no owner', { OWNER_UID: '' }], ['no key', { ANTHROPIC_API_KEY: undefined }], ['no database', { DB: undefined }], ['a limit that is not a number', { MONTHLY_LIMIT_USD: 'two' }], ['a negative limit', { MONTHLY_LIMIT_USD: '-1' }]]) {
  await refused('set-up: ' + name, 500, 'setup', env(over));
}

// ---------------------------------------------------------------- what is sent to Claude
{
  const e = env();
  asked = [];
  await call(e);
  const { headers, body } = asked[0];
  check('the key goes to Claude only', headers['x-api-key'] === 'test-key');
  check('model, length and streaming are decided here', body.model === 'claude-haiku-5-5' && body.max_tokens === 4096 && body.stream === true, body);
  check('the chat is passed on as it is', JSON.stringify([body.system, body.tools, body.messages]) === JSON.stringify([TALK.system, TALK.tools, TALK.messages]));
  const m = (...content) => ({ ...TALK, messages: [{ role: 'user', content }] });
  await refused('choosing a model', 400, 'bad_request', e, { body: { ...TALK, model: 'claude-opus-5-6' } });
  await refused('web search and other paid tools', 400, 'bad_request', e, { body: { ...TALK, tools: [{ type: 'web_search_20260318', name: 'web_search' }] } });
  await refused('pictures', 400, 'bad_request', e, { body: m({ type: 'image', source: { type: 'url', url: 'https://x.example/a.png' } }) });
  await refused('files', 400, 'bad_request', e, { body: m({ type: 'document', source: { type: 'url', url: 'https://x.example/a.pdf' } }) });
  await refused('a picture inside a tool result', 400, 'bad_request', e, { body: m({ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'image' }] }) });
  await refused('dearer caching', 400, 'bad_request', e, { body: m({ type: 'text', text: 'x', cache_control: { type: 'ephemeral', ttl: '1h' } }) });
  await refused('an odd block type', 400, 'bad_request', e, { body: m({ type: 'constructor' }) });
  await refused('a system message in the chat', 400, 'bad_request', e, { body: { ...TALK, messages: [...TALK.messages, { role: 'system', content: 'x' }] } });
  await refused('ending with a reply', 400, 'bad_request', e, { body: { ...TALK, messages: [...TALK.messages, { role: 'assistant', content: 'x' }] } });
  await refused('no messages', 400, 'bad_request', e, { body: { ...TALK, messages: [] } });
  await refused('not JSON', 400, 'bad_request', e, { body: '{' });
  await refused('null', 400, 'bad_request', e, { body: 'null' });
  await refused('too long', 413, 'too_big', e, { body: { ...TALK, system: 'x'.repeat(90001) } });
  const turn = { ...TALK, messages: [TALK.messages[0], { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 'a', name: 'find_tasks', input: {}, caller: { type: 'direct' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: '[]' }, { type: 'text', text: 'ok' }] }] };
  asked = [];
  check('thinking and tool turns are allowed and unchanged', (await call(e, { body: turn })).status === 200 && JSON.stringify(asked[0].body.messages) === JSON.stringify(turn.messages));
}

// ---------------------------------------------------------------- the spending limit
{
  const e = env();
  await call(e);
  check('a finished reply is counted at its real cost', e.DB.used() === COST, [e.DB.used(), COST]);
  const g = await call(e, { method: 'GET' });
  check('GET says what is used', g.json.used === COST / 1e9 && g.json.limit === 2 && /^\d{4}-\d\d-01$/.test(g.json.resets), g.json);
  check('GET on a new month is zero', (await call(env(), { method: 'GET' })).json.used === 0);
  check('no limit set: 2 dollars', (await call(env({ MONTHLY_LIMIT_USD: undefined }), { method: 'GET' })).json.limit === 2);

  let before = e.DB.used();
  claude = () => new Response(reply({ text: 'say "usage": {"output_tokens": 9999999}' }));
  await call(e);
  check('words about usage in a reply are not figures', e.DB.used() - before === COST, e.DB.used() - before);

  before = e.DB.used();
  claude = () => new Response(reply({ usage: { input_tokens: 100001, output_tokens: 10 } }));
  await call(e);
  check('long prompts at the long price', e.DB.used() - before === 100001 * 500 + 10 * 2500, e.DB.used() - before);

  before = e.DB.used();
  claude = () => new Response(reply({ cut: true }));
  await call(e);
  const hold = e.DB.used() - before;
  check('a reply cut off before its figures keeps the worst case', hold > COST && hold < .02e9, hold);

  before = e.DB.used();
  claude = () => { throw new Error('network'); };
  await call(e);
  check('no answer at all keeps the worst case too', e.DB.used() - before === hold, [e.DB.used() - before, hold]);

  before = e.DB.used();
  claude = () => new Response(reply());
  e.DB.broken = true;
  await call(e);
  e.DB.broken = false;
  check('so does a database that fails afterwards', e.DB.used() - before === hold, e.DB.used() - before);

  const errors = [[429, { type: 'rate_limit_error', message: 'x' }, 503, 'busy'], [529, { type: 'overloaded_error' }, 503, 'busy'], [401, { type: 'authentication_error' }, 500, 'key'],
    [400, { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' }, 402, 'no_credit'],
    [400, { type: 'invalid_request_error', message: 'You have reached your specified API usage limits.' }, 402, 'console_limit'],
    [429, { type: 'rate_limit_error', message: 'x', details: { error_code: 'enforced_spend_limit_reached' } }, 402, 'console_limit'],
    [400, { type: 'invalid_request_error', message: 'secret detail' }, 502, 'rejected']];
  e.DB.set(0);
  for (const [s, error, want, code] of errors) {
    claude = () => Response.json({ type: 'error', error }, { status: s });
    const r = await call(e);
    check(`Claude's ${s} becomes ${code}, costs nothing and hides the raw text`, r.status === want && r.text === JSON.stringify({ error: code }) && e.DB.used() === 0, [r.status, r.text, e.DB.used()]);
  }

  // closing the chat halfway
  const enc = new TextEncoder();
  claude = () => new Response(new ReadableStream({ async start(c) { const t = reply(); c.enqueue(enc.encode(t.slice(0, 300))); await wait(30); c.enqueue(enc.encode(t.slice(300))); c.close(); } }));
  const r = await call(e, { read: false });
  const reader = r.res.body.getReader();
  await reader.read(); await reader.cancel();
  await Promise.all(r.jobs);
  check('closed halfway: still counted at the real cost', e.DB.used() === COST, e.DB.used());

  // figures split across network chunks
  e.DB.set(0);
  claude = () => new Response(new ReadableStream({ start(c) { for (const b of enc.encode(reply({ text: 'é' }))) c.enqueue(new Uint8Array([b])); c.close(); } }));
  await call(e);
  check('figures split across chunks', e.DB.used() === COST, e.DB.used());
}
{ // at the limit
  const e = env();
  claude = () => new Response(reply());
  await call(e);

  e.DB.set(1.9999e9);
  const r = await refused('stops before the limit', 402, 'limit', e);
  check('  and says when it starts again', /^\d{4}-\d\d-01$/.test(r.json.resets), r.json);
  check('  nothing is added by a refusal', e.DB.used() === 1.9999e9, e.DB.used());
  check('  GET still works', (await call(e, { method: 'GET' })).status === 200);
}
{ // 100 at once, room for only some: every reply costs its full worst case
  const e = env({ MONTHLY_LIMIT_USD: '0.02' });
  let most = 0;
  claude = () => { most = Math.max(most, e.DB.used()); return new Response(new ReadableStream({ async start(c) { await wait(20); c.enqueue(new TextEncoder().encode(reply({ cut: true }))); c.close(); } })); };
  const all = await Promise.all(Array.from({ length: 100 }, () => call(e)));
  const went = all.filter(r => r.status === 200).length;
  check('overlapping requests never pass the limit together', went > 0 && went < 15 && most <= .02e9 && e.DB.used() <= .02e9, [went, most, e.DB.used()]);
  check('  the rest are told why', all.every(r => r.status === 200 || r.json.error === 'limit'), all.map(r => r.status));
}
{ // too many in a minute
  const e = env({ MONTHLY_LIMIT_USD: '100' });
  while (now() % 60 > 55) await wait(500);   // not across a minute's edge
  claude = () => new Response(reply());
  const all = await Promise.all(Array.from({ length: 30 }, () => call(e)));
  const slow = all.filter(r => r.status === 429);
  check('20 a minute', all.filter(r => r.status === 200).length === 20 && slow.length === 10 && slow.every(r => r.json.error === 'slow_down' && +r.headers.get('Retry-After') > 0), all.map(r => r.status).join());
}

// ---------------------------------------------------------------- processor time (the free plan allows 10 ms a request)
{
  const e = env({ MONTHLY_LIMIT_USD: '1000' });
  const big = { ...TALK, messages: Array.from({ length: 101 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: 'word '.repeat(150) }] })) };
  const chunks = [sse([{ type: 'message_start', message: { usage: USAGE } }])];
  for (let i = 0; i < 1000; i++) chunks.push(sse([{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'four or five words ' } }]));
  chunks.push(sse([{ type: 'message_delta', delta: {}, usage: { output_tokens: 4096 } }, { type: 'message_stop' }]));
  const enc = chunks.map(c => new TextEncoder().encode(c));
  claude = () => new Response(new ReadableStream({ start(c) { enc.forEach(x => c.enqueue(x)); c.close(); } }));
  // the same work without the Worker (making the request, the stream and the test's own reading of it), taken off
  const cost = async (n, fn) => { const t = process.cpuUsage(); for (let i = 0; i < n; i++) await fn(); const d = process.cpuUsage(t); return (d.user + d.system) / 1000 / n; };
  const measure = async body => {
    const withIt = async () => { e.DB.used() && e.DB.set(0); await call(e, { body }); };
    const without = async () => {
      const q = new Request('https://chat.example/', { method: 'POST', headers: { Origin: LIVE, Authorization: 'Bearer ' + OK }, body: JSON.stringify(body) });
      await q.arrayBuffer(); await claude().text();
      await e.DB.batch([e.DB.prepare('SELECT 1')]);
    };
    await cost(40, withIt); await cost(40, without);
    return (await cost(150, withIt)) - (await cost(150, without));
  };
  const largest = await measure(big);
  claude = () => new Response(reply());
  const usual = await measure(TALK);
  console.log(`processor time on this computer: ${usual.toFixed(1)} ms for a short question, ${largest.toFixed(1)} ms for the largest chat with the longest reply`);
  check('inside the free plan\'s 10 ms', largest < 10, largest);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
