/**
 * Offline — is the server within reach? (Dec 2026)
 *
 * The phone is not asked whether it has a network (no extra library, and a
 * network is not the same thing as the server anyway). The app's own requests
 * say it:
 *   · a request got no answer   → ask the server directly (GET /sync/ping)
 *   · any answer from the API   → online
 *   · while offline             → ask again, 5 s, 10 s, 20 s … every minute at most,
 *                                 whenever the app is opened again, and whenever a
 *                                 screen reads something
 *
 * Whether the server takes queued changes is learned from the server itself:
 * every API answer carries `X-Sync: 1`, and the ping says `sync: 1`. An older
 * API says neither: then nothing is queued and no operation ids are sent — the
 * app saves exactly as it did before.
 */
import { AppState, Platform } from 'react-native';
import { BASE_URL } from '@/constants/api';
import { metaGet, metaSet } from './store';

export type NetState = { online: boolean; serverSync: boolean; checkedAt: number };

const browserSaysOffline = () => Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false;

const state: NetState = { online: !browserSaysOffline(), serverSync: false, checkedAt: 0 };
const listeners = new Set<(s: NetState) => void>();
let checking: Promise<boolean> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let tries = 0;

function emit() { for (const fn of [...listeners]) { try { fn(state); } catch { /* a listener's mistake */ } } }

function set(next: Partial<NetState>) {
  const was = state.online;
  const wasSync = state.serverSync;
  Object.assign(state, next);
  if (state.serverSync !== wasSync) metaSet('serverSync', state.serverSync).catch(() => {});
  if (state.online) { tries = 0; if (timer) { clearTimeout(timer); timer = null; } }
  else if (!timer) again();
  if (state.online !== was || state.serverSync !== wasSync) emit();
}

function again() {
  const wait = Math.min(60000, 5000 * 2 ** Math.min(tries, 4));
  tries += 1;
  timer = setTimeout(() => { timer = null; check(); }, wait);
}

/** What was learned the last time the app ran — known before the first answer of this run. */
export const netReady: Promise<void> = (async () => {
  const kept = await metaGet('serverSync');
  if (kept === true && !state.serverSync) { state.serverSync = true; emit(); }
})().catch(() => {});

/** Ask the server whether it is there. Resolves true when it answered. */
export function check(): Promise<boolean> {
  if (checking) return checking;
  const run = (async () => {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const stop = setTimeout(() => ctl?.abort(), 6000);
    try {
      const res = await fetch(`${BASE_URL}/sync/ping?t=${Date.now()}`, { signal: ctl?.signal });
      // "It does" and "it does not" are both answers; a busy or broken moment (429, 5xx) is neither,
      // and leaves what is known as it was.
      let sync = state.serverSync;
      if (res.ok) { try { sync = (await res.json())?.sync === 1; } catch { sync = false; } }
      else if (res.status === 404) sync = false;
      set({ online: true, serverSync: sync, checkedAt: Date.now() });
      return true;
    } catch {
      set({ online: false, checkedAt: Date.now() });
      if (!timer) again();
      return false;
    } finally {
      clearTimeout(stop);
    }
  })();
  checking = run;
  run.finally(() => { if (checking === run) checking = null; }).catch(() => {});
  return run;
}

/** A request got no answer: find out whether that was the network. Resolves once it is known. */
export function sawFailure(): Promise<unknown> {
  if (browserSaysOffline()) { set({ online: false }); return Promise.resolve(); }
  if (checking) return checking;
  if (Date.now() - state.checkedAt > 3000) return check();
  return Promise.resolve();
}

/** The API answered something (anything): it is within reach. */
export function sawAnswer() {
  if (!state.online) { set({ online: true }); check(); }
}

/** An API answer said the server takes queued changes (its `X-Sync: 1` header). */
export function sawSync() {
  if (!state.serverSync) set({ serverSync: true });
}

/** A screen read something while offline: worth one more look, at most every few seconds. */
export function nudge() {
  if (!state.online && !checking && Date.now() - state.checkedAt > 4000) check();
}

export function subscribe(fn: (s: NetState) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

export const net = {
  get online() { return state.online; },
  get serverSync() { return state.serverSync; },
  get checkedAt() { return state.checkedAt; },
  check, sawFailure, sawAnswer, sawSync, nudge, subscribe,
};

// The app is looked at again: what was true before it went to the background may not be now.
AppState.addEventListener('change', (st) => {
  if (st === 'active' && (!state.online || Date.now() - state.checkedAt > 120000)) check();
});
if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('offline', () => set({ online: false }));
  window.addEventListener('online', () => { check(); });
}
// Learn what the server supports, once the app has settled.
setTimeout(() => { check(); }, 1500);
