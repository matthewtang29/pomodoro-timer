// Pomegranate chat: a Cloudflare Worker (a small program Cloudflare runs when its address is opened).
// The app's chat (../chat.js) sends the conversation here; this adds the secret AI key, passes it to
// Claude and streams the reply back. The key never reaches the browser. It keeps no messages and logs none:
// the only thing it stores is how much this month has cost.
//
//   POST /   { system, tools, messages }  ->  Claude's reply as a stream of events
//   GET  /                                ->  { used, limit, resets, model }  in US dollars
//
// Who gets in: only a request with a Google sign-in token from this app's Firebase project whose
// account id is OWNER_UID. The allowed addresses (ORIGINS) are a second, weaker check.
//
// The spending limit: before each question the most it could possibly cost is added to the month's
// total in one database step, and refused if that would pass the limit. When the reply ends, that is
// swapped for the real cost from Claude's own usage figures. Overlapping requests each hold their own
// worst case, so together they can't pass the limit. If anything goes wrong in between, the worst case
// stays counted: it can stop early, never late.
//
// Set in the Cloudflare dashboard, never in this file (steps: CHAT-SETUP.md):
//   ANTHROPIC_API_KEY  secret    OWNER_UID  secret    MONTHLY_LIMIT_USD  text, optional    DB  D1 database
//
// Plain fetch, not Anthropic's SDK: the file is pasted into the dashboard as it is (no build step), and
// passing the stream on untouched keeps it inside the free plan's 10 ms of processor time.
// Tests: node chat.test.mjs

// To change the model, change this line. It must have a price below, or the chat refuses to run.
const MODEL = 'claude-haiku-5-5';
const EFFORT = 'medium';
const MAX_TOKENS = 4096;          // longest reply, its thinking included

// Billionths of a US dollar per token ($1 per million tokens = 1000). Checked 2026-12-31 at
// https://platform.claude.com/docs/en/about-claude/pricing . write/read: prompt cache (5 minutes).
const PRICES = {
  'claude-haiku-5-5': { in: 100, write: 125, read: 10, out: 500, over: 100000, long: { in: 500, write: 625, read: 50, out: 2500 } },
  'claude-sonnet-5-6': { in: 2000, write: 2500, read: 100, out: 10000 },
  'claude-opus-5-6': { in: 4000, write: 5000, read: 200, out: 20000 },
};
const DOLLAR = 1e9;
const DEFAULT_LIMIT_USD = 2;

const PROJECT = 'pomodoro-timer-8d10f';
const ORIGINS = ['https://matthewtang29.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765'];
const PER_MINUTE = 20;            // one question can take a few requests
const MAX_BYTES = 90000;          // the whole request. A token is never less than one byte, so this caps tokens too
const EXTRA_TOKENS = 2000;        // what Claude adds around a request (tool instructions, message markers)

const JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CLAUDE = 'https://api.anthropic.com/v1/messages';

class Refuse extends Error {
  constructor(status, code, headers) { super(code); this.status = status; this.code = code; this.headers = headers; }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const cors = ORIGINS.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Retry-After', Vary: 'Origin' } : { Vary: 'Origin' };
    const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors, ...headers } });
    try {
      if (!ORIGINS.includes(origin)) throw new Refuse(403, 'origin');
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
      }
      if (request.method !== 'GET' && request.method !== 'POST') throw new Refuse(405, 'method', { Allow: 'GET, POST, OPTIONS' });

      const limit = Math.round(Number(env.MONTHLY_LIMIT_USD || DEFAULT_LIMIT_USD) * DOLLAR);
      if (!env.OWNER_UID || !env.ANTHROPIC_API_KEY || !env.DB || !PRICES[MODEL] || !(limit > 0)) throw new Refuse(500, 'setup');
      await checkOwner(request, env.OWNER_UID);

      const month = new Date().toISOString().slice(0, 7);   // UTC, like the limit in the Anthropic Console
      if (request.method === 'GET') {
        return json(200, { used: await usedIn(env.DB, month) / DOLLAR, limit: limit / DOLLAR, resets: nextMonth(month), model: MODEL });
      }
      const body = buildRequest(await readCapped(request));
      const hold = worstCost(body.length);
      await reserve(env.DB, month, hold, limit);
      return await ask(body, env, ctx, month, hold, cors);
    } catch (e) {
      if (e instanceof Refuse) return json(e.status, { error: e.code, ...(e.code === 'limit' ? { resets: nextMonth(new Date().toISOString().slice(0, 7)) } : {}) }, e.headers);
      console.error('chat: ' + (e && e.name));   // the kind of error only: a message could hold part of the chat
      return json(500, { error: 'server' });
    }
  },
};

function nextMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- who is asking
let keys = new Map(), keysUntil = 0, keysAt = 0;   // Google's public keys, kept between requests

async function publicKey(kid) {
  const now = Date.now();
  // out of date, or a key we haven't seen (Google changes them): fetch, but at most once a minute for unknown ones
  if (now > keysUntil || (!keys.has(kid) && now - keysAt > 60000)) {
    let r, list;
    try { r = await fetch(JWKS); list = r.ok && (await r.json()).keys; } catch (e) { list = null; }
    if (!Array.isArray(list)) throw new Refuse(503, 'busy');
    const age = /max-age=(\d+)/.exec(r.headers.get('Cache-Control') || '');
    const next = new Map();
    for (const k of list) {
      if (k.kty !== 'RSA' || !k.kid) continue;
      next.set(k.kid, await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
    }
    keys = next; keysAt = now; keysUntil = now + (age ? Number(age[1]) : 3600) * 1000;
  }
  return keys.get(kid);
}

const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
function readPart(s) { try { const v = JSON.parse(new TextDecoder().decode(unb64(s))); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; } }

// Firebase's rules for an ID token: https://firebase.google.com/docs/auth/admin/verify-id-tokens
async function checkOwner(request, owner) {
  const token = (/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get('Authorization') || '') || [])[1];
  if (!token || token.length > 5000) throw new Refuse(401, 'signin');
  const [h, p, s] = token.split('.');
  const head = readPart(h), claims = readPart(p), now = Date.now() / 1000;
  const fine = head.alg === 'RS256' && typeof head.kid === 'string'
    && claims.aud === PROJECT && claims.iss === `https://securetoken.google.com/${PROJECT}`
    && typeof claims.sub === 'string' && claims.sub !== ''
    && claims.exp > now && claims.iat <= now + 60 && claims.auth_time <= now + 60;   // a minute of clock difference
  if (!fine) throw new Refuse(401, 'signin');
  const key = await publicKey(head.kid);
  let real = false;
  try { real = !!key && await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(s), new TextEncoder().encode(h + '.' + p)); } catch (e) {}
  if (!real) throw new Refuse(401, 'signin');
  if (claims.sub !== owner) throw new Refuse(403, 'not_you');
}

// ---------------------------------------------------------------- what is being asked
async function readCapped(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) throw new Refuse(413, 'too_big');
  const parts = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) { reader.cancel().catch(() => {}); throw new Refuse(413, 'too_big'); }
      parts.push(value);
    }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  try { return JSON.parse(new TextDecoder().decode(all)); } catch (e) { throw new Refuse(400, 'bad_request'); }
}

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (o, names) => isObj(o) && Object.keys(o).every(k => names.includes(k));
// Text and the app's own tools only. Pictures, files, web search and longer caching cost extra in ways the
// size of the request doesn't show, so they would get around the spending limit.
const BLOCKS = {
  text: b => typeof b.text === 'string',
  tool_use: b => typeof b.id === 'string' && typeof b.name === 'string' && isObj(b.input),
  tool_result: b => typeof b.tool_use_id === 'string' && typeof b.content === 'string',
  thinking: b => typeof b.thinking === 'string' && typeof b.signature === 'string',
  redacted_thinking: b => typeof b.data === 'string',
};
const blockOk = b => isObj(b) && Object.hasOwn(BLOCKS, b.type) && !('cache_control' in b) && BLOCKS[b.type](b);

function buildRequest(b) {
  const ok = only(b, ['system', 'tools', 'messages']) && typeof b.system === 'string'
    && Array.isArray(b.tools) && b.tools.length <= 30
    && b.tools.every(t => only(t, ['name', 'description', 'input_schema']) && typeof t.name === 'string' && isObj(t.input_schema))
    && Array.isArray(b.messages) && b.messages.length > 0 && b.messages.length <= 400
    && b.messages.every(m => only(m, ['role', 'content']) && (m.role === 'user' || m.role === 'assistant')
      && (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.length > 0 && m.content.every(blockOk))))
    && b.messages[0].role === 'user' && b.messages.at(-1).role === 'user';
  if (!ok) throw new Refuse(400, 'bad_request');
  const out = new TextEncoder().encode(JSON.stringify({
    model: MODEL, max_tokens: MAX_TOKENS, stream: true,
    thinking: { type: 'adaptive' }, output_config: { effort: EFFORT },
    cache_control: { type: 'ephemeral' },   // the start of the chat is reused at a tenth of the price
    system: b.system, tools: b.tools, messages: b.messages,
  }));
  if (out.length > MAX_BYTES + 1000) throw new Refuse(413, 'too_big');
  return out;
}

// ---------------------------------------------------------------- the spending limit
const ratesFor = tokens => { const p = PRICES[MODEL]; return p.long && tokens > p.over ? p.long : p; };
function worstCost(bytes) {
  const tokens = bytes + EXTRA_TOKENS, r = ratesFor(tokens);
  return tokens * r.write + MAX_TOKENS * r.out;
}
function realCost(u) {
  const n = k => (Number.isFinite(u[k]) ? u[k] : 0);
  const fresh = n('input_tokens'), write = n('cache_creation_input_tokens'), read = n('cache_read_input_tokens');
  const r = ratesFor(fresh + write + read);
  return fresh * r.in + write * r.write + read * r.read + n('output_tokens') * r.out;
}

const TABLE = 'CREATE TABLE IF NOT EXISTS chat_budget (month TEXT PRIMARY KEY, used INTEGER NOT NULL DEFAULT 0, minute INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 0)';

async function usedIn(db, month) {
  const [, r] = await db.batch([db.prepare(TABLE), db.prepare('SELECT used FROM chat_budget WHERE month = ?1').bind(month)]);
  return r.results.length ? r.results[0].used : 0;
}

// The check and the adding are one UPDATE, so two requests can't both see the same room and take it
async function reserve(db, month, hold, limit) {
  const minute = Math.floor(Date.now() / 60000);
  const [, , took, row] = await db.batch([
    db.prepare(TABLE),
    db.prepare('INSERT OR IGNORE INTO chat_budget (month) VALUES (?1)').bind(month),
    db.prepare(`UPDATE chat_budget SET used = used + ?2, n = CASE WHEN minute = ?3 THEN n + 1 ELSE 1 END, minute = ?3
      WHERE month = ?1 AND used + ?2 <= ?4 AND (minute <> ?3 OR n < ?5) RETURNING used`).bind(month, hold, minute, limit, PER_MINUTE),
    db.prepare('SELECT used FROM chat_budget WHERE month = ?1').bind(month),
  ]);
  if (took.results.length) return;
  if (row.results[0].used + hold > limit) throw new Refuse(402, 'limit');
  throw new Refuse(429, 'slow_down', { 'Retry-After': String(60 - Math.floor(Date.now() / 1000) % 60) });
}

async function settle(db, month, hold, real) {
  for (let i = 0; i < 3; i++) {
    try { await db.prepare('UPDATE chat_budget SET used = MAX(0, used - ?2 + ?3) WHERE month = ?1').bind(month, hold, real).run(); return; } catch (e) {}
  }
  console.error('chat: cost not updated, the worst case stays counted');
}

// ---------------------------------------------------------------- asking Claude
async function ask(body, env, ctx, month, hold, cors) {
  let r;
  try {
    r = await fetch(CLAUDE, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21' } });
  } catch (e) { throw new Refuse(502, 'busy'); }   // it may have arrived and be charged: the worst case stays counted
  if (!r.ok) {   // refused before any work, so nothing was charged
    const err = await r.json().then(b => b.error || {}, () => ({}));
    ctx.waitUntil(settle(env.DB, month, hold, 0));
    console.error(`chat: Claude said ${r.status} ${err.type || ''}`);
    const said = String(err.message || ''), code = err.details && err.details.error_code;
    if (code === 'enforced_spend_limit_reached' || /specified (workspace )?API usage limits/i.test(said)) throw new Refuse(402, 'console_limit');
    if (/credit balance/i.test(said)) throw new Refuse(402, 'no_credit');
    if (r.status === 401 || r.status === 403) throw new Refuse(500, 'key');
    if (r.status === 429 || r.status >= 500) throw new Refuse(503, 'busy');
    throw new Refuse(502, 'rejected');
  }
  // Two copies: one goes straight to the browser, the other is only read for its usage figures. The second
  // keeps going if the chat is closed halfway, so a stopped reply is still counted at its real cost.
  const [out, meter] = r.body.tee();
  ctx.waitUntil(readUsage(meter).then(u => (u ? settle(env.DB, month, hold, realCost(u)) : undefined), () => {}));
  return new Response(out, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
}

// The usage figures in a reply, or null if it was cut off before the final ones
async function readUsage(stream) {
  const reader = stream.getReader(), text = new TextDecoder();
  let rest = '', usage = null, final = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest += text.decode(value, { stream: true });
    const end = rest.lastIndexOf('\n');
    if (end < 0) continue;
    const part = rest.slice(0, end);
    rest = rest.slice(end + 1);
    if (!part.includes('"usage"')) continue;   // most of the stream is words: skip it without parsing
    for (const line of part.split('\n')) {
      if (!line.startsWith('data:') || !line.includes('"usage"')) continue;
      const e = JSON.parse(line.slice(5));
      const u = e.type === 'message_start' ? e.message.usage : e.type === 'message_delta' ? e.usage : null;
      if (!u) continue;
      usage = usage || {};
      for (const k in u) if (Number.isFinite(u[k])) usage[k] = u[k];   // the later figures are running totals
      if (e.type === 'message_delta') final = true;
    }
  }
  return final ? usage : null;
}
