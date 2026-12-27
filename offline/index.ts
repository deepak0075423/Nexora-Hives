/**
 * Offline-first, the phone's side (Dec 2026) — the same rules as the web app
 * (school-frontend/src/offline, docs/offline-first.md in the backend repo has
 * the whole picture). In one breath:
 *
 *   READS    every screen's read goes to the server first. Its answer is also
 *            kept on this device (the app's own files, per person and academic
 *            year); when the server cannot be reached, the kept answer is shown
 *            instead, and says so. Never kept: sign-in, files, the private
 *            modules (core/policy.js NEVER_KEPT).
 *   CHANGES  only the operations listed in core/registry.js may be made
 *            offline. Such a change is written to the device first, the screen
 *            is told `queued: true` (never "saved"), and core/outbox.js sends it
 *            when the server is back — once (an operation id the server
 *            remembers), in order, with growing waits between tries. Anything
 *            else attempted offline is refused at once: "this needs a
 *            connection".
 *
 * api/axios.ts calls three things here: beforeRequest, afterResponse and
 * afterFailure. Screens read `useOffline()` (useOffline.ts) and `onSync`.
 */
import axios from 'axios';
import { Platform } from 'react-native';
import { BASE_URL } from '@/constants/api';
import { createOutbox } from './core/outbox.js';
import type { OutboxEvent, SyncOp } from './core/outbox.js';
import {
  cacheable, cacheKey, splitUrl, uuid, userIdOfToken, keepable,
  OFFLINE_SAVED, OFFLINE_NEEDS_CONNECTION, OFFLINE_NOT_SAVED_HERE, OFFLINE_NO_ROOM,
} from './core/policy.js';
import { applyWaiting, operationFor, operationOfType, readFor } from './core/registry.js';
import type { Operation } from './core/registry.js';
import * as store from './store';
import { net, netReady } from './net';
import { currentUserId, renewSession, sessionToken } from './session';

const raw = axios.create({ baseURL: BASE_URL, timeout: 30000 });

/* ── This device ─────────────────────────────────────────────────────────── */

let deviceId = '';
const deviceReady = (async () => {
  deviceId = (await store.metaGet('deviceId')) || '';
  if (!deviceId) { deviceId = `${Platform.OS}-${uuid().slice(0, 13)}`; await store.metaSet('deviceId', deviceId); }
})().catch(() => { deviceId = deviceId || Platform.OS; });

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* ── Listeners (the phone has no window events) ──────────────────────────── */

export type ServedInfo = { url: string; savedAt: number; built: boolean };
const syncListeners = new Set<(e: OutboxEvent) => void>();
const servedListeners = new Set<(info: ServedInfo) => void>();
const endedListeners = new Set<(userId: string) => void>();
const tell = <T,>(set: Set<(v: T) => void>, v: T) => { for (const fn of [...set]) { try { fn(v); } catch { /* a listener's mistake */ } } };

/** Something happened to a waiting change: queued, sent, refused, a conflict… */
export const onSync = (fn: (e: OutboxEvent) => void) => { syncListeners.add(fn); return () => { syncListeners.delete(fn); }; };
/** A screen was just shown from what this device kept. */
export const onServed = (fn: (info: ServedInfo) => void) => { servedListeners.add(fn); return () => { servedListeners.delete(fn); }; };
/** The server said the session is over (contexts/AuthContext listens and goes to sign-in). */
export const onSessionEnded = (fn: (userId: string) => void) => { endedListeners.add(fn); return () => { endedListeners.delete(fn); }; };
export const sessionEnded = (userId = '') => tell(endedListeners, userId);

/** In a browser, one sender across tabs: the same change is not sent from two of them. */
const lock = (run: () => Promise<void>): Promise<void> => {
  const locks = Platform.OS === 'web' && typeof navigator !== 'undefined' ? (navigator as any).locks : null;
  return locks?.request ? locks.request('aksharum-app-offline-send', run) : run();
};

/* ── Sending a queued change ─────────────────────────────────────────────── */

async function send(op: SyncOp, second = false): Promise<{ status: number; data: any; retryAfter?: number }> {
  await deviceReady;
  const token = await sessionToken();
  // Signed out, or signed in as someone else: this change is not theirs to send.
  if (!token || userIdOfToken(token) !== op.userId) return { status: 401, data: { message: 'Sign in again to send this' } };
  const headers: Record<string, string> = {
    ...(op.headers || {}),
    Authorization: `Bearer ${token}`,
    'Idempotency-Key': op.id,
    'X-Queued-At': new Date(op.createdAt).toISOString(),
    'X-Device-Id': deviceId,
  };
  if (op.base !== undefined) headers['X-Base-Version'] = op.base || '0';
  if (op.force) headers['X-Sync-Force'] = '1';
  let res;
  try {
    res = await raw.request({ method: op.method, url: op.url, data: op.data ?? undefined, params: op.params || undefined, headers, validateStatus: () => true });
  } catch {
    net.sawFailure();
    return { status: 0, data: null };
  }
  net.sawAnswer();
  if (res.status === 401 && !second) {
    const renewed = await renewSession();
    if (renewed === 'ok') return send(op, true);
    if (renewed === 'offline') return { status: 0, data: null };
    // The queue pauses with the change kept; the app goes to its sign-in.
    setTimeout(() => sessionEnded(op.userId), 0);
  }
  return { status: res.status, data: res.data, retryAfter: Number(res.headers?.['retry-after']) || 0 };
}

/* ── The queue ───────────────────────────────────────────────────────────── */

type Refetch = (url: string, params?: Record<string, any>, headers?: Record<string, string>) => Promise<any>;
let refetch: Refetch | null = null;          // api/axios.ts hands this in: the app's own GET

export const outbox = createOutbox({
  storage: store.outboxStorage,
  send,
  lock,
  onEvent(e) {
    tell(syncListeners, e);
    if (e.type === 'sent' && e.op) refreshKept(e.op).catch(() => {});
  },
});

export const ready: Promise<void> = outbox.start().catch(() => {});

outbox.setOnline(net.online);
// A short, uneven settle first: a school's phones coming back together do not all send in the same second.
net.subscribe((s) => outbox.setOnline(s.online, { settle: 400 + Math.floor(Math.random() * 1200) }));

/**
 * A queued change reached the server: the answers kept on this device that
 * showed it are now behind (they showed it as "not sent"). Read them again.
 */
async function refreshKept(op: SyncOp) {
  const def = operationOfType(op.type);
  const paths = def?.reads || [];
  if (!def || !refetch || !paths.length || !net.online) return;
  const year = op.headers?.['X-Academic-Year'] || '';
  for (const path of paths) {
    const kept = await store.httpList(`${op.userId}|${year}|${path}`);
    for (const row of kept.slice(0, 6)) {
      if (splitUrl(row.url).path !== path) continue;
      let body = null;
      try { body = JSON.parse(row.text); } catch { continue; }
      if (!def.shows || !def.shows(body, op)) continue;
      try { await refetch(path, row.params || undefined, year ? { 'X-Academic-Year': year } : {}); } catch { /* next time it is opened */ }
    }
  }
}

/**
 * Whose changes the queue holds and sends: the person the session token names.
 * Screens on the phone start reading before the app has finished loading the
 * signed-in user, so the queue is told here, by the token, not only by
 * contexts/AuthContext — otherwise a screen opened at start would be shown
 * without the changes still waiting on this device.
 */
function asUser(userId: string) {
  if (userId && outbox.userId !== userId) outbox.setUser(userId);
}

/* ── Reads ───────────────────────────────────────────────────────────────── */

const yearOf = (config: any) => {
  const h = config.headers;
  return String((h && typeof h.get === 'function' ? h.get('X-Academic-Year') : h?.['X-Academic-Year']) || '');
};
const methodOf = (config: any) => String(config.method || 'get').toLowerCase();
const reqOf = (config: any) => ({ method: methodOf(config), url: config.url, responseType: config.responseType, noCache: config.offline === false });
const keyOf = (config: any, userId: string) => cacheKey({ userId, year: yearOf(config), url: config.url, params: config.params });

/** Tell the screen (and the offline bar) that what it shows came from this device. */
function stamp(body: any, info: ServedInfo) {
  if (body && typeof body === 'object') {
    try { Object.defineProperty(body, '$saved', { value: info, enumerable: false, configurable: true }); } catch { /* frozen */ }
  }
  tell(servedListeners, info);
  return body;
}

/**
 * What this device has for a read: the kept answer, or — for the reads that
 * know how (core/registry.js READS) — one built from what is kept. Waiting
 * changes are laid over it. Null when there is nothing.
 */
async function readKept(config: any, userId: string) {
  const { path, params } = splitUrl(config.url, config.params);
  const how = readFor(path);
  const today = todayKey();
  let body: any = null;
  let savedAt = 0;
  let built = false;
  const row = await store.httpGet(keyOf(config, userId));
  if (row) {
    try { body = JSON.parse(row.text); savedAt = row.savedAt; } catch { body = null; }
    if (body && how?.adjust) body = how.adjust(body, { today });
  }
  if (!body && how?.build) {
    const kept = (await store.httpList(`${userId}|${yearOf(config)}|${path}`))
      .filter((r) => splitUrl(r.url).path === path)
      .map((r) => { try { return { body: JSON.parse(r.text), savedAt: r.savedAt }; } catch { return null; } })
      .filter(Boolean) as { body: any; savedAt: number }[];
    body = how.build({ params, saved: kept, today });
    if (body) { built = true; savedAt = body?.data?.offlineBuilt?.savedAt || 0; }
  }
  if (!body) return null;
  await ready;
  asUser(userId);
  body = applyWaiting(body, outbox.waitingOps());
  return stamp(body, { url: path, savedAt, built });
}

/** Keep a read's answer for later (not waited for by the screen). */
function keep(config: any, userId: string, res: any) {
  try {
    const text = typeof res.request?.responseText === 'string' && res.request.responseText
      ? res.request.responseText : JSON.stringify(res.data);
    if (!keepable(text)) return;          // empty, a dump, or an answer with a credential in it
    store.httpPut({ key: keyOf(config, userId), userId, url: config.url, params: config.params || null, text }).catch(() => {});
  } catch { /* an answer that cannot be written as JSON is not kept */ }
}

const warmed = new Set<string>();

/** After a read online: the few other reads worth having on the device before they are needed offline. */
function warm(config: any, body: any) {
  const how = readFor(config.url);
  if (!how?.warm || !refetch) return;
  let list: { url: string; params?: Record<string, any>; have?: boolean }[] = [];
  try { list = how.warm(body, { today: todayKey() }) || []; } catch { list = []; }
  const year = yearOf(config);
  const todo = list.filter((r) => {
    const k = `${todayKey()}|${year}|${r.url}|${JSON.stringify(r.params || {})}`;
    if (warmed.has(k)) return false;
    warmed.add(k);
    return !r.have;          // the read in hand is remembered, not fetched again
  });
  if (!todo.length) return;
  const get = refetch;
  const run = async () => {
    for (const r of todo) {
      if (!net.online) return;
      try { await get(r.url, r.params, { ...(year ? { 'X-Academic-Year': year } : {}) }); } catch { /* it will be read when it is opened */ }
    }
  };
  setTimeout(() => { run(); }, 1200);
}

/* ── What api/axios.ts calls ─────────────────────────────────────────────── */

/** A response header, however the answer carries its headers. */
const says = (res: any, name: string) => {
  const h = res && res.headers;
  if (!h) return '';
  return String((typeof h.get === 'function' ? h.get(name) : h[name]) || '');
};

const answerWith = (body: any, config: any) => () => Promise.resolve({
  data: body, status: 200, statusText: 'OK', headers: {}, config, request: null, fromDevice: true,
});
const refuseWith = (message: string, config: any) => () => Promise.reject(Object.assign(new Error(message), { config, offlineSaid: message }));

const queuedBody = (op: SyncOp) => ({ success: true, queued: true, operationId: op.id, message: OFFLINE_SAVED, data: null });

const plain = (data: any) => {
  if (data === undefined || data === null) return null;
  if (typeof data === 'string') { try { return JSON.parse(data); } catch { return data; } }
  return data;
};
const isFile = (data: any) => (typeof FormData !== 'undefined' && data instanceof FormData) || (typeof Blob !== 'undefined' && data instanceof Blob);

async function queue(config: any, def: Operation, id: string) {
  const data = plain(config.data);
  const year = yearOf(config);
  // The change belongs to whoever's session is sending it (the token says who).
  asUser(await currentUserId());
  return outbox.enqueue({
    id,
    type: def.type,
    method: methodOf(config),
    url: config.url,
    data,
    params: config.params || null,
    headers: year ? { 'X-Academic-Year': year } : {},
    label: def.label(data, config.offline?.label),
    coalesceKey: def.coalesceKey(data),
    base: config.offline?.base,
    // Saved again while the first save still waits: the two become one (core/outbox.js enqueue).
    merge: def.merge,
    relabel: (joined: any) => def.label(joined, config.offline?.label),
  });
}

/**
 * Before a request leaves. Offline, a read is answered from the device and a
 * listed change is queued; online, a listed change is given its operation id.
 * Everything else passes through untouched.
 */
export async function beforeRequest(config: any) {
  if (config.offline === false || config.fromQueue) return config;
  const userId = await currentUserId();
  if (!userId) return config;
  const method = methodOf(config);

  if (method === 'get') {
    if (net.online || !cacheable(reqOf(config))) return config;
    net.nudge();
    const body = await readKept(config, userId);
    config.adapter = body ? answerWith(body, config) : refuseWith(OFFLINE_NOT_SAVED_HERE, config);
    return config;
  }

  const def = operationFor({ method, url: config.url });
  await netReady;
  // Not a listed operation, a file, or a server that does not take queued changes: as it always was.
  if (!def || !net.serverSync || isFile(config.data)) return config;

  const id = uuid();
  config.headers['Idempotency-Key'] = id;
  if (config.offline?.base !== undefined) config.headers['X-Base-Version'] = config.offline.base || '0';
  if (config.offline?.force) config.headers['X-Sync-Force'] = '1';
  config.syncOp = { id, type: def.type };

  await ready;
  asUser(userId);
  const key = def.coalesceKey(plain(config.data));
  // The same thing is already waiting on this device: this save replaces it there, so the two cannot cross.
  const waiting = outbox.waitingOps(def.type).some((o) => o.coalesceKey === key);
  if (!net.online || (waiting && !config.offline?.force)) {
    try {
      const op = await queue(config, def, id);
      config.adapter = answerWith(queuedBody(op), config);
    } catch {
      config.adapter = refuseWith(OFFLINE_NO_ROOM, config);
    }
  } else if (waiting) {
    // "Keep mine" said on the screen while the older copy still waits: the older one goes, this one is sent now.
    for (const o of outbox.waitingOps(def.type)) if (o.coalesceKey === key) await outbox.discard(o.id, 'saved again online');
  }
  return config;
}

/** After an answer. A read's answer is kept, and shown with what is still waiting laid over it. */
export async function afterResponse(res: any) {
  const config = res.config || {};
  if (res.fromDevice) return res.data;
  net.sawAnswer();
  if (says(res, 'x-sync') === '1') net.sawSync();
  if (config.offline === false) return res.data;
  if (methodOf(config) !== 'get' || res.status !== 200 || !cacheable(reqOf(config))) return res.data;
  if (!res.data || typeof res.data !== 'object') return res.data;
  const userId = await currentUserId();
  if (!userId) return res.data;
  keep(config, userId, res);
  await ready;
  asUser(userId);
  const waiting = outbox.waitingOps();
  const how = readFor(config.url);
  if (how?.warm) warm(config, res.data);
  return waiting.length ? applyWaiting(res.data, waiting) : res.data;
}

/** An answer that was a refusal (4xx/5xx) still says the server is there, and what it supports. */
export function afterRefusal(res: any) {
  net.sawAnswer();
  if (says(res, 'x-sync') === '1') net.sawSync();
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * After a request that got no answer. Resolves with `{ body }` when the device
 * could stand in (a kept read, a change now queued), or `{ message }` for the
 * screen to show.
 */
export async function afterFailure(err: any): Promise<{ body?: any; message?: string; offline?: boolean }> {
  const config = err.config || {};
  if (err.offlineSaid) return { message: err.offlineSaid, offline: true };
  if (err.code === 'ERR_CANCELED' || config.offline === false) return {};
  const asked = net.sawFailure();
  const userId = await currentUserId();
  const method = methodOf(config);
  // Whether that was the network is known a moment later: wait for it, but not for long.
  const gone = async () => { await Promise.race([asked, wait(2500)]); return !net.online; };
  if (!userId) return (await gone()) ? { message: OFFLINE_NEEDS_CONNECTION, offline: true } : {};

  if (method === 'get') {
    if (!cacheable(reqOf(config))) return (await gone()) ? { message: OFFLINE_NEEDS_CONNECTION, offline: true } : {};
    const body = await readKept(config, userId);
    if (body) return { body };
    return (await gone()) ? { message: OFFLINE_NOT_SAVED_HERE, offline: true } : {};
  }

  // A listed change that went out with its id and was never answered: it may
  // have arrived. It is queued under the SAME id, so the server answers the
  // next try with whatever it did the first time.
  if (config.syncOp) {
    const def = operationOfType(config.syncOp.type);
    try {
      if (!def) throw new Error('unknown operation');
      const op = await queue(config, def, config.syncOp.id);
      return { body: queuedBody(op) };
    } catch {
      return { message: OFFLINE_NO_ROOM, offline: true };
    }
  }
  return (await gone()) ? { message: OFFLINE_NEEDS_CONNECTION, offline: true } : {};
}

/**
 * What this device kept for a read, without asking the server — or null. For
 * the first paint of someone coming back (the account they are signed in as):
 * what is shown is replaced by the server's answer as soon as it arrives.
 */
export async function peek(url: string, { params, year = '' }: { params?: Record<string, any>; year?: string } = {}) {
  const userId = await currentUserId();
  if (!userId || !cacheable({ method: 'get', url })) return null;
  try {
    const row = await store.httpGet(cacheKey({ userId, year, url, params }));
    return row ? JSON.parse(row.text) : null;
  } catch { return null; }
}

/* ── The session ─────────────────────────────────────────────────────────── */

/** api/axios.ts: how the app reads again (for refreshing kept answers). */
export function connect({ get }: { get: Refetch }) { refetch = get || null; }

/** The person signed in ('' when nobody is). */
export function setUser(userId: string) { outbox.setUser(userId || ''); }

/** A person signed out, or their session ended: what they read is removed from the device; what they have not sent stays. */
export function forget(userId: string) { return store.httpWipe(userId); }

/**
 * Kept screens belong to the accounts saved on this device (the signed-in one
 * and the ones on its "Switch Account" list): whatever was kept for anyone
 * else goes — a sign-out that was cut short, an account that was removed.
 */
export async function keepOnlyFor(userIds: string[]) {
  const ok = new Set(userIds.filter(Boolean).map(String));
  if (!ok.size) return store.httpWipeOthers('');
  return store.httpWipeExcept(ok);
}

/** How many of this person's changes have not reached the server yet. */
export async function unsentCount(userId: string) {
  await ready;
  if (!userId) return 0;
  if (outbox.userId === userId) return outbox.snapshot().total;
  try { return (await store.outboxStorage.list()).filter((o) => String(o.userId) === String(userId)).length; } catch { return 0; }
}

export { net, store };
