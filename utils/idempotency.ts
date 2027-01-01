/**
 * Every change carries an operation id (Dec 2026) — the phone's copy of
 * school-frontend/src/utils/idempotency.js; keep the two in step.
 *
 * A save whose answer never arrived (the line dropped, the request timed out)
 * may or may not have been applied, and the person's only move is to press
 * Save again. Without an id the server cannot tell that second press from a
 * new change. So each POST / PUT / PATCH / DELETE carries an `Idempotency-Key`
 * (the server's side is services/syncGuard.js: the same id is applied once,
 * and a repeat gets the first answer back):
 *
 *   · a new change gets a new id;
 *   · a change that got NO ANSWER is remembered for ten minutes by what it was
 *     (method, address, body) — sent again, it goes with the SAME id;
 *   · once answered — accepted or refused — it is forgotten: doing the same
 *     thing again later is a new change.
 *
 * The offline queue gives its own operations their ids (offline/index.ts);
 * those are left as they are. Only sent to a server that has said it takes
 * operation ids (its `X-Sync: 1` header).
 */

const KEEP_MS = 10 * 60 * 1000;
const MUTATING = new Set(['post', 'put', 'patch', 'delete']);
const unanswered = new Map<string, { key: string; at: number }>();

function newId(): string {
  try {
    const c = (globalThis as any).crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  } catch { /* not available on this engine */ }
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

/** A short, stable number for a long text (cyrb53). */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function bodyText(data: any): string {
  if (data === undefined || data === null) return '';
  if (typeof data === 'string') return data;
  if (typeof FormData !== 'undefined' && data instanceof FormData) {
    // React Native's FormData lists its parts; a file is told apart by its name and address.
    const parts: any[] = typeof (data as any).getParts === 'function' ? (data as any).getParts() : ((data as any)._parts || []);
    try {
      return parts.map((p: any) => (Array.isArray(p)
        ? `${p[0]}=${typeof p[1] === 'string' ? p[1] : `file:${p[1]?.name || ''}:${p[1]?.uri || ''}`}`
        : `${p.fieldName}=${p.string ?? `file:${p.name || ''}:${p.uri || ''}`}`)).join('&');
    } catch { return ''; }
  }
  try { return JSON.stringify(data); } catch { return String(data); }
}

export function fingerprint(config: any): string {
  const method = String(config.method || 'get').toLowerCase();
  let params = '';
  try { params = config.params ? JSON.stringify(config.params) : ''; } catch { params = ''; }
  return `${method} ${config.url || ''} ${hash(`${params}\n${bodyText(config.data)}`)}`;
}

/** Before a request leaves: give a change its operation id. Sign-in itself is not a change to guard. */
export function stamp(config: any, serverTakesIds: boolean): any {
  const method = String(config.method || 'get').toLowerCase();
  if (!MUTATING.has(method) || !serverTakesIds || config.fromQueue) return config;
  if (/^\/?auth\//.test(String(config.url || ''))) return config;
  // A request that asks for a FILE back (a PDF made on the spot) is not replayed: the server keeps
  // answers as JSON, and a repeat would get "already done" in place of the file.
  if (['blob', 'arraybuffer', 'stream'].includes(String(config.responseType || ''))) return config;
  if (config._idem) { config.headers['Idempotency-Key'] = config._idem.key; return config; }
  const has = typeof config.headers?.get === 'function' ? config.headers.get('Idempotency-Key') : config.headers?.['Idempotency-Key'];
  if (has) return config;                                 // the offline queue's own id
  const fp = fingerprint(config);
  const kept = unanswered.get(fp);
  const key = kept && Date.now() - kept.at < KEEP_MS ? kept.key : newId();
  config.headers['Idempotency-Key'] = key;
  config._idem = { fp, key };
  return config;
}

/** The server answered (whatever it said): the change is settled. */
export function answered(config: any): void {
  if (config?._idem) unanswered.delete(config._idem.fp);
}

/** No answer came: the same change, sent again, must carry the same id. */
export function lost(config: any): void {
  if (!config?._idem) return;
  const now = Date.now();
  unanswered.set(config._idem.fp, { key: config._idem.key, at: now });
  if (unanswered.size > 200) for (const [fp, v] of unanswered) if (now - v.at > KEEP_MS) unanswered.delete(fp);
}
