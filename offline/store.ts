/**
 * Offline — what the phone keeps (Dec 2026). The web app's side of this is
 * school-frontend/src/offline/db.js; the rules are the same.
 *
 *   http     a screen's last answer from the server, per person — a CACHE: in
 *            the app's cache folder, which the system may empty when the phone
 *            is short of room, and which is never part of a backup
 *   outbox   changes made offline, waiting to be sent — in the app's documents
 *            folder: the system does not clear it
 *   state    the list of what is kept, the sync log, this device's id
 *
 * All of it is inside the app's own sandbox (no other app can read it; the
 * system encrypts it with the phone's lock). Sign-in tokens are not here — they
 * stay in the Keychain / Keystore (utils/storage.ts). Never kept: files, and
 * the modules listed in core/policy.js NEVER_KEPT (Medical, Payroll, Chat…).
 * A person's kept answers are removed when they sign out or switch account;
 * their unsent changes are not — those are theirs to send or discard.
 *
 * In a browser (Expo web) the same buckets are an IndexedDB database.
 *
 * Every read fails softly: nothing kept is simply nothing found. Only the
 * outbox lets a failed write through — a change that could not be written
 * must never be reported as saved.
 */
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { evictions, KEEP } from './core/policy.js';

type Bucket = 'http' | 'outbox' | 'state';

interface KV {
  get(bucket: Bucket, name: string): Promise<string | null>;
  set(bucket: Bucket, name: string, text: string): Promise<void>;
  del(bucket: Bucket, name: string): Promise<void>;
  names(bucket: Bucket): Promise<string[]>;
}

const safe = (name: string) => String(name).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96);

/* ── The phone: files ────────────────────────────────────────────────────── */

const ROOT = 'aksharum-offline';

function nativeKV(): KV {
  const dirs: Partial<Record<Bucket, Directory>> = {};
  const dir = (bucket: Bucket) => {
    let d = dirs[bucket];
    if (!d) {
      d = new Directory(bucket === 'http' ? Paths.cache : Paths.document, ROOT, bucket);
      dirs[bucket] = d;
    }
    // The system can empty the cache folder at any time: make sure it is there before each use.
    if (!d.exists) d.create({ intermediates: true, idempotent: true });
    return d;
  };
  const file = (bucket: Bucket, name: string, ext = 'json') => new File(dir(bucket), `${safe(name)}.${ext}`);
  return {
    async get(bucket, name) {
      const f = file(bucket, name);
      if (f.exists) return f.text();
      // A write that was cut short after the old copy went (see `set`): the new
      // copy is whole — it is only swapped in once it has been written.
      const next = file(bucket, name, 'new');
      if (!next.exists) return null;
      const text = await next.text();
      try { next.move(f); } catch { /* read from where it is, next time too */ }
      return text;
    },
    async set(bucket, name, text) {
      const f = file(bucket, name);
      // A kept screen is only a cache: written in place.
      if (bucket === 'http') {
        if (!f.exists) f.create({ intermediates: true, overwrite: true });
        f.write(text);
        return;
      }
      // A change someone made, the log, the list of what is kept: written
      // beside the old copy and swapped in, so the app being closed in the
      // middle of a write leaves the old copy or the new one — never half of one.
      const next = file(bucket, name, 'new');
      if (next.exists) next.delete();
      next.create({ intermediates: true, overwrite: true });
      next.write(text);
      if (f.exists) f.delete();
      next.move(f);
    },
    async del(bucket, name) {
      for (const ext of ['json', 'new']) {
        const f = file(bucket, name, ext);
        if (f.exists) f.delete();
      }
    },
    async names(bucket) {
      const out = new Set<string>();
      for (const x of dir(bucket).list()) {
        if (!(x instanceof File)) continue;
        const m = /^(.*)\.(json|new)$/.exec(x.name);
        if (m) out.add(m[1]);
      }
      return [...out];
    },
  };
}

/* ── A browser: IndexedDB ────────────────────────────────────────────────── */

function webKV(): KV {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (!opening) {
      opening = new Promise<IDBDatabase>((resolve, reject) => {
        const idb = (globalThis as any).indexedDB as IDBFactory | undefined;
        if (!idb) { reject(new Error('This browser keeps nothing for offline use')); return; }
        const req = idb.open('aksharum-app-offline', 1);
        req.onupgradeneeded = () => { for (const b of ['http', 'outbox', 'state']) if (!req.result.objectStoreNames.contains(b)) req.result.createObjectStore(b); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('The offline store could not be opened'));
      });
      opening.catch(() => { opening = null; });
    }
    return opening;
  };
  const run = async <T>(bucket: Bucket, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const db = await open();
    return new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(bucket, mode);
      let req: IDBRequest<T> | void;
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onabort = () => reject(t.error || new Error('The offline store refused the change'));
      try { req = work(t.objectStore(bucket)); } catch (e) { try { t.abort(); } catch { /* over */ } reject(e); }
    });
  };
  return {
    get: async (bucket, name) => ((await run<string>(bucket, 'readonly', (s) => s.get(safe(name)))) ?? null),
    set: async (bucket, name, text) => { await run(bucket, 'readwrite', (s) => { s.put(text, safe(name)); }); },
    del: async (bucket, name) => { await run(bucket, 'readwrite', (s) => { s.delete(safe(name)); }); },
    names: async (bucket) => ((await run<IDBValidKey[]>(bucket, 'readonly', (s) => s.getAllKeys())) || []).map(String),
  };
}

const kv: KV = Platform.OS === 'web' ? webKV() : nativeKV();

/* ── Kept answers ────────────────────────────────────────────────────────── */

type Meta = { key: string; file: string; userId: string; url: string; params: Record<string, any> | null; size: number; savedAt: number; usedAt: number };

/** A short, stable file name for a key (two 32-bit FNV-1a hashes). The key itself is written inside the file and checked on reading. */
function fileFor(key: string) {
  let a = 0x811c9dc5; let b = 0x01000193;
  for (let i = 0; i < key.length; i += 1) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x85ebca6b) >>> 0;
  }
  return `h${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

let index: Map<string, Meta> | null = null;
let loading: Promise<Map<string, Meta>> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function loadIndex(): Promise<Map<string, Meta>> {
  if (index) return Promise.resolve(index);
  if (!loading) {
    loading = (async () => {
      const map = new Map<string, Meta>();
      try {
        const raw = await kv.get('state', 'http-index');
        const list: Meta[] = raw ? JSON.parse(raw) : [];
        for (const m of Array.isArray(list) ? list : []) if (m && m.key && m.file) map.set(m.key, m);
      } catch { /* a list that cannot be read is an empty list */ }
      index = map;
      return map;
    })();
  }
  return loading;
}

async function saveIndex() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!index) return;
  try { await kv.set('state', 'http-index', JSON.stringify([...index.values()])); } catch { /* next time */ }
}
const saveIndexSoon = () => { if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; saveIndex(); }, 800); };

/** The kept answer for a key: { text, savedAt, url, params } — or null. */
export async function httpGet(key: string) {
  try {
    const map = await loadIndex();
    const meta = map.get(key);
    if (!meta) return null;
    const raw = await kv.get('http', meta.file);
    const cut = raw ? raw.indexOf('\n') : -1;
    // Gone (the system emptied the cache), or another key's file: it is not kept any more.
    if (!raw || cut < 0 || raw.slice(0, cut) !== key) { map.delete(key); saveIndexSoon(); return null; }
    meta.usedAt = Date.now();
    saveIndexSoon();
    return { text: raw.slice(cut + 1), savedAt: meta.savedAt, url: meta.url, params: meta.params };
  } catch { return null; }
}

let puts = 0;
const writing = new Set<string>();     // files being written right now (the sweep leaves them alone)

/** Keep an answer. Out of room: the least used go first, then one more try; still none → not kept. */
export async function httpPut({ key, userId, url, params, text }: { key: string; userId: string; url: string; params?: Record<string, any> | null; text: string }) {
  const now = Date.now();
  const map = await loadIndex();
  const file = fileFor(key);
  const write = () => kv.set('http', file, `${key}\n${text}`);
  writing.add(file);
  try {
    try {
      await write();
    } catch {
      try { await httpTrim({ maxEntries: Math.floor(KEEP.maxEntries / 4), maxBytes: Math.floor(KEEP.maxBytes / 4) }); await write(); } catch { return false; }
    }
    map.set(key, { key, file, userId, url, params: params || null, size: text.length, savedAt: now, usedAt: now });
  } finally {
    writing.delete(file);
  }
  saveIndexSoon();
  puts += 1;
  if (puts % 25 === 1) httpTrim().catch(() => {});
  return true;
}

/** Every kept answer whose key starts with `prefix` — for building a read that was never saved. */
export async function httpList(prefix: string) {
  try {
    const map = await loadIndex();
    const out: { key: string; text: string; savedAt: number; url: string; params: Record<string, any> | null }[] = [];
    for (const meta of [...map.values()]) {
      if (!meta.key.startsWith(prefix)) continue;
      const raw = await kv.get('http', meta.file);
      const cut = raw ? raw.indexOf('\n') : -1;
      if (!raw || cut < 0 || raw.slice(0, cut) !== meta.key) { map.delete(meta.key); continue; }
      out.push({ key: meta.key, text: raw.slice(cut + 1), savedAt: meta.savedAt, url: meta.url, params: meta.params });
    }
    return out;
  } catch { return []; }
}

async function drop(keys: string[]) {
  const map = await loadIndex();
  for (const key of keys) {
    const meta = map.get(key);
    if (!meta) continue;
    map.delete(key);
    try { await kv.del('http', meta.file); } catch { /* already gone */ }
  }
  if (keys.length) await saveIndex();
  return keys.length;
}

/** Make room: drop what is too old, then the least recently used, until the limits hold. Returns how many went. */
export async function httpTrim(limits?: { maxEntries?: number; maxBytes?: number; maxAgeMs?: number }) {
  const map = await loadIndex();
  const gone = await drop(evictions([...map.values()], limits));
  await sweep(map).catch(() => {});
  return gone;
}

/**
 * Files the list no longer names — the app was closed before the list was
 * written, or the list itself was lost: nothing would ever read them, so they go.
 */
async function sweep(map: Map<string, Meta>) {
  for (const name of await kv.names('http')) {
    // Looked up at the moment of deciding, not before: a screen kept meanwhile is named by now.
    if (writing.has(name)) continue;
    let named = false;
    for (const m of map.values()) if (m.file === name) { named = true; break; }
    if (!named) await kv.del('http', name);
  }
}

/** A person signed out, switched account, or their session ended: nothing of what they read stays. */
export async function httpWipe(userId: string) {
  if (!userId) return 0;
  try {
    const map = await loadIndex();
    return await drop([...map.values()].filter((m) => String(m.userId) === String(userId)).map((m) => m.key));
  } catch { return 0; }
}

/** Everything kept for anyone but `userId` ('' = for anyone at all). */
export async function httpWipeOthers(userId: string) {
  try {
    const map = await loadIndex();
    return await drop([...map.values()].filter((m) => !userId || String(m.userId) !== String(userId)).map((m) => m.key));
  } catch { return 0; }
}

/** Everything kept for anyone not in `userIds`. */
export async function httpWipeExcept(userIds: Set<string>) {
  try {
    const map = await loadIndex();
    return await drop([...map.values()].filter((m) => !userIds.has(String(m.userId))).map((m) => m.key));
  } catch { return 0; }
}

/** How much is kept for one person: { entries, bytes }. */
export async function httpUsage(userId: string) {
  try {
    const map = await loadIndex();
    const mine = [...map.values()].filter((m) => String(m.userId) === String(userId));
    return { entries: mine.length, bytes: mine.reduce((n, m) => n + (m.size || 0), 0) };
  } catch { return { entries: 0, bytes: 0 }; }
}

/* ── The sync log ────────────────────────────────────────────────────────── */

const LOG_KEEP = 300;
let log: any[] | null = null;
let logNo = 0;

async function loadLog() {
  if (log) return log;
  try { const raw = await kv.get('state', 'log'); const list = raw ? JSON.parse(raw) : []; log = Array.isArray(list) ? list : []; } catch { log = []; }
  logNo = log!.reduce((n, e) => Math.max(n, Number(e?.n) || 0), 0);
  return log!;
}

/** One person's sync log, newest first. */
export async function logList(userId: string, limit = 100) {
  const list = await loadLog();
  return list.filter((r) => String(r.userId) === String(userId)).reverse().slice(0, limit);
}

/* ── The queue (core/outbox.js keeps its changes here) ────────────────────── */

export const outboxStorage = {
  async list() {
    const out: any[] = [];
    for (const name of await kv.names('outbox')) {
      try { const raw = await kv.get('outbox', name); const op = raw ? JSON.parse(raw) : null; if (op && op.id) out.push(op); } catch { /* a file that cannot be read is not a change */ }
    }
    return out;
  },
  /**
   * A change someone made matters more than a screen kept for convenience:
   * when the phone is out of room, kept screens make way for it, and it is
   * written again. Still no room → the failure is the caller's to report: the
   * change was NOT kept.
   */
  async put(op: any) {
    const text = JSON.stringify(op);
    try {
      await kv.set('outbox', op.id, text);
    } catch {
      await httpTrim({ maxEntries: Math.floor(KEEP.maxEntries / 10), maxBytes: Math.floor(KEEP.maxBytes / 10) }).catch(() => {});
      await kv.set('outbox', op.id, text);
    }
  },
  async remove(id: string) { await kv.del('outbox', id); },
  async log(entry: any) {
    const list = await loadLog();
    logNo += 1;
    list.push({ ...entry, n: logNo });
    if (list.length > LOG_KEEP) list.splice(0, list.length - LOG_KEEP);
    await kv.set('state', 'log', JSON.stringify(list));
  },
};

/* ── This device ─────────────────────────────────────────────────────────── */

let meta: Record<string, any> | null = null;
async function loadMeta() {
  if (meta) return meta;
  try { const raw = await kv.get('state', 'meta'); meta = raw ? JSON.parse(raw) : {}; } catch { meta = {}; }
  return meta!;
}
export async function metaGet(key: string) { return (await loadMeta())[key] ?? null; }
export async function metaSet(key: string, value: any) {
  const m = await loadMeta();
  m[key] = value;
  try { await kv.set('state', 'meta', JSON.stringify(m)); return true; } catch { return false; }
}

/** Room left on the phone, in bytes — or null where the system does not say (a browser). */
export function freeSpace(): number | null {
  try { return Platform.OS === 'web' ? null : Paths.availableDiskSpace; } catch { return null; }
}
