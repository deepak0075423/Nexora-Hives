/**
 * What a screen needs to know about being offline:
 *
 *   const { online, waiting, sending, failed, conflicts, total, paused, ops } = useOffline();
 *
 * `online` — the server is within reach. `waiting` — changes saved on this
 * device and not sent yet; `failed` / `conflicts` — the ones that need the
 * person. One shared snapshot, so every screen that reads it re-renders
 * together and only when something changed.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { net, onServed, onSync, outbox } from './index';
import type { OutboxEvent, OutboxSnapshot } from './core/outbox.js';

export type OfflineState = OutboxSnapshot & { serverSync: boolean };

let snap: OfflineState = { ...outbox.snapshot(), online: net.online, serverSync: net.serverSync };
const listeners = new Set<() => void>();

function update() {
  snap = { ...outbox.snapshot(), online: net.online, serverSync: net.serverSync };
  for (const fn of [...listeners]) fn();
}
outbox.subscribe(update);
net.subscribe(update);

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const get = () => snap;

export default function useOffline(): OfflineState {
  return useSyncExternalStore(subscribe, get, get);
}

/**
 * Whether what the current screen shows came from this device, and from when:
 * { savedAt, built } — or null while everything on it is fresh. Starts again
 * on every screen (pass its route).
 */
export function useSavedCopy(route: string) {
  const [saved, setSaved] = useState<{ savedAt: number; built: boolean } | null>(null);
  useEffect(() => {
    setSaved(null);
    return onServed((d) => {
      setSaved((was) => ({
        savedAt: was?.savedAt && d.savedAt ? Math.min(was.savedAt, d.savedAt) : (d.savedAt || was?.savedAt || 0),
        built: !!(was?.built || d.built),
      }));
    });
  }, [route]);
  // Back online: the next read is fresh, and the screen is told so by its own reload.
  useEffect(() => net.subscribe((s) => { if (s.online) setSaved(null); }), []);
  return saved;
}

/** Run `fn(event)` when a queued change is sent, refused, overtaken or discarded. */
export function useSyncEvents(fn: (e: OutboxEvent) => void, deps: unknown[] = []) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onSync(fn), deps);
}
