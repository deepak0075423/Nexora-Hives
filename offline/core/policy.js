/**
 * Offline sync — the rules (Dec 2026). No storage, no network, no clock of
 * its own: everything here is a plain function, so the web app and the phone
 * app (Nexora-Hives/offline/core — the SAME files, kept in step by
 * tests/offline/copies.test.js) decide the same way, and the tests can drive
 * every case.
 *
 *   uuid()            an operation id
 *   backoffMs(n)      how long to wait before try n+1 (2 s, 4 s, 8 s … 5 min, ±25 %)
 *   classify(answer)  what a sent change's answer means: done | retry | conflict | failed | auth
 *   cacheKey(...)     where a read is kept on the device
 *   cacheable(...)    whether a read may be kept at all
 *   keepable(text)    whether its answer may (not oversized, no credential in it)
 */

/* ── Ids ─────────────────────────────────────────────────────────────────── */

export function uuid() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0'));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10).join('')}`;
}

/* ── Waiting between tries ───────────────────────────────────────────────── */

export const BACKOFF = { base: 2000, max: 5 * 60 * 1000 };

/**
 * The wait before the next try, after `attempts` tries have failed: doubling
 * from 2 seconds to 5 minutes, spread ±25 % so a school's phones coming back
 * online together do not all knock at the same second.
 */
export function backoffMs(attempts, { base = BACKOFF.base, max = BACKOFF.max, random = Math.random } = {}) {
  const n = Math.max(1, Number(attempts) || 1);
  const raw = Math.min(max, base * 2 ** Math.min(n - 1, 20));
  return Math.round(raw * (0.75 + random() * 0.5));
}

/* ── What an answer means ────────────────────────────────────────────────── */

/**
 * answer = { status, data, retryAfter }  (status 0: no answer at all — no network, a timeout)
 *
 *   done      it is on the server
 *   retry     not this time — the network, the server or a busy moment: try again later
 *   auth      the session has ended: wait for the person to sign in again
 *   conflict  someone else changed the same thing: the person decides
 *   failed    the server refused it: the person reads why, then edits, retries or discards
 */
export function classify(answer) {
  const status = Number(answer && answer.status) || 0;
  const code = answer && answer.data && typeof answer.data === 'object' ? answer.data.code : undefined;
  const wait = answer && Number(answer.retryAfter) > 0 ? Number(answer.retryAfter) * 1000 : 0;
  if (status === 0) return { outcome: 'retry', offline: true };
  if (status >= 200 && status < 300) return { outcome: 'done' };
  if (status === 401) return { outcome: 'auth' };
  if (status === 409 && code === 'SYNC_CONFLICT') return { outcome: 'conflict' };
  if (status === 409 && code === 'SYNC_IN_PROGRESS') return { outcome: 'retry', wait: wait || 2000 };
  if (status === 408 || status === 425 || status === 429 || status >= 500) return { outcome: 'retry', wait };
  return { outcome: 'failed' };
}

/* ── Reads kept on the device ────────────────────────────────────────────── */

/** `{ b: 1, a: [2, 1] }` → "a=2&a=1&b=1" — the same read always has the same key. */
export function paramString(params) {
  if (!params || typeof params !== 'object') return '';
  const out = [];
  for (const k of Object.keys(params).sort()) {
    const v = params[k];
    if (v === undefined || v === null || v === '') continue;
    for (const one of Array.isArray(v) ? v : [v]) out.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(one))}`);
  }
  return out.join('&');
}

/** "/teacher/attendance?date=…" → { path: '/teacher/attendance', query: 'date=…' } with the query in order. */
export function splitUrl(url, params) {
  const raw = String(url || '');
  const at = raw.indexOf('?');
  const path = (at < 0 ? raw : raw.slice(0, at)).replace(/\/+$/, '') || '/';
  const inUrl = {};
  if (at >= 0) {
    for (const part of raw.slice(at + 1).split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const k = decodeURIComponent(eq < 0 ? part : part.slice(0, eq));
      const v = eq < 0 ? '' : decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' '));
      inUrl[k] = k in inUrl ? [].concat(inUrl[k], v) : v;
    }
  }
  return { path, query: paramString({ ...inUrl, ...(params || {}) }), params: { ...inUrl, ...(params || {}) } };
}

export function cacheKey({ userId, year, url, params }) {
  const { path, query } = splitUrl(url, params);
  return `${userId}|${year || ''}|${path}${query ? `?${query}` : ''}`;
}

/**
 * Reads that are never kept on a device. Sign-in and tokens (a credential is
 * not page data); private modules (health, pay, messages, privacy requests,
 * the platform's own admin); and anything that is a file or a one-time answer.
 */
export const NEVER_KEPT = [
  /^\/auth\/(?!me$)/, /^\/sync\//, /^\/files?\//, /\/push\//, /\/token(\/|$)/, /\/otp(\/|$)/, /step-?up/i, /password/i,
  /^\/medical\//, /^\/payroll\//, /^\/chat\//, /^\/privacy\//, /^\/super-admin\//, /\/storage(\/|$)/,
  /\/(export|download|pdf|receipt|payslip|print)(\/|$)/i, /\/(pay|checkout|razorpay|stripe|webhooks?)(\/|$)/i,
];

/** The largest answer kept (characters of JSON). A bigger one is a report or a dump, not a page. */
export const MAX_KEPT = 1500000;

/**
 * A credential inside an answer: an account's password hash, one-time code or
 * tokens, a payment gateway's secret key, a mail server's password. Matched on
 * the answer's JSON text — the field, holding a value.
 */
const CREDENTIAL = /"(?:password|passwordHash|otp|resetToken|loginToken|refreshToken|accessToken|razorpayKeySecret|stripeSecretKey)"\s*:\s*"[^"]|"smtp"\s*:\s*\{[^{}]*"pass"\s*:\s*"[^"]/;

/**
 * Does this answer carry a credential? Such an answer is never kept, whatever
 * its address. The server takes the account ones out of every answer itself —
 * but an app can be newer than the server it talks to, and a device must never
 * be where a password hash comes to rest.
 */
export function carriesCredential(text) {
  return typeof text === 'string' && CREDENTIAL.test(text);
}

/** May this answer (its JSON text) be kept on the device? Not an empty one, an oversized one, or one with a credential in it. */
export function keepable(text) {
  return typeof text === 'string' && text.length > 0 && text.length <= MAX_KEPT && !carriesCredential(text);
}

/**
 * May this read be kept for offline use?
 *   req = { method, url, responseType, noCache }  (url relative to the API, e.g. "/teacher/attendance")
 */
export function cacheable(req) {
  if (!req || String(req.method || 'get').toLowerCase() !== 'get') return false;
  if (req.noCache) return false;
  if (req.responseType && req.responseType !== 'json' && req.responseType !== 'text') return false;
  const { path } = splitUrl(req.url);
  return !NEVER_KEPT.some((re) => re.test(path));
}

/* ── Room on the device ──────────────────────────────────────────────────── */

/** How much is kept: this many reads, this many characters of them, none older than this. */
export const KEEP = { maxEntries: 500, maxBytes: 24 * 1024 * 1024, maxAgeMs: 30 * 24 * 3600 * 1000 };

/**
 * Which kept reads to drop: the ones past their age, then the least recently
 * used until the count and the size are both inside their limits.
 *   entries = [{ key, size, usedAt, savedAt }]  →  [key, …]
 */
export function evictions(entries, { now = Date.now(), maxEntries = KEEP.maxEntries, maxBytes = KEEP.maxBytes, maxAgeMs = KEEP.maxAgeMs } = {}) {
  const drop = [];
  const live = [];
  for (const e of entries || []) {
    if (!e || !e.key) continue;
    if (now - (Number(e.savedAt) || 0) > maxAgeMs) drop.push(e.key); else live.push(e);
  }
  live.sort((a, b) => (Number(a.usedAt) || Number(a.savedAt) || 0) - (Number(b.usedAt) || Number(b.savedAt) || 0));
  let bytes = live.reduce((n, e) => n + (Number(e.size) || 0), 0);
  let count = live.length;
  for (const e of live) {
    if (count <= maxEntries && bytes <= maxBytes) break;
    drop.push(e.key);
    count -= 1;
    bytes -= Number(e.size) || 0;
  }
  return drop;
}

/** A token's parts come without their trailing "=": not every decoder (a phone's) takes them that way. */
const padded = (b64) => b64 + '==='.slice((b64.length + 3) % 4);

/** When a session token stops being good (ms since 1970), or 0 when it does not say. */
export function tokenExpiry(token) {
  try {
    const part = String(token || '').replace(/^Bearer\s+/i, '').split('.')[1];
    if (!part) return 0;
    const b64 = padded(part.replace(/-/g, '+').replace(/_/g, '/'));
    const text = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const p = JSON.parse(text);
    return p && Number(p.exp) > 0 ? Number(p.exp) * 1000 : 0;
  } catch { return 0; }
}

/** The person a session token names — read from the token itself, never asked of the server. */
export function userIdOfToken(token) {
  try {
    const part = String(token || '').replace(/^Bearer\s+/i, '').split('.')[1];
    if (!part) return '';
    const b64 = padded(part.replace(/-/g, '+').replace(/_/g, '/'));
    const text = typeof atob === 'function'
      ? decodeURIComponent(Array.from(atob(b64), (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''))
      : Buffer.from(b64, 'base64').toString('utf8');
    const p = JSON.parse(text);
    return p && p.userId && !p.purpose ? String(p.userId) : '';
  } catch { return ''; }
}

/* ── Words ───────────────────────────────────────────────────────────────── */

export const OFFLINE_SAVED = 'Saved on this device — it will be sent when you are back online';
export const OFFLINE_NEEDS_CONNECTION = 'You are offline — this needs a connection, so it was not sent. Try again when you are back online.';
export const OFFLINE_NOT_SAVED_HERE = 'You are offline, and this has not been saved on this device yet';
export const OFFLINE_NO_ROOM = 'This could not be saved on this device — its storage is full or switched off. Nothing was saved; try again when you are back online.';
