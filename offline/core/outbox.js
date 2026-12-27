/**
 * Offline sync — the queue of changes waiting to reach the server (Dec 2026).
 *
 * A change made without a connection is written here FIRST (so it survives a
 * refresh, a closed tab or a restarted phone) and sent when the server can be
 * reached. Everything the queue touches is handed in — where it is kept, how a
 * change is sent, the clock, the timer — so the web app and the phone app run
 * the same file (Nexora-Hives/offline/core is a copy, kept in step by
 * tests/offline/copies.test.js), and the tests can play out a bad network.
 *
 * The rules:
 *   · one change at a time, oldest first; while the oldest is waiting for its
 *     next try, the ones behind it wait too — order is kept
 *   · every change carries one operation id for its whole life: the server
 *     applies an id once (services/syncGuard.js), so sending it again after a
 *     lost answer or a crash never doubles it
 *   · no answer, a busy server, a 5xx → tried again, 2 s, 4 s, 8 s … 5 minutes
 *   · the server refused it → kept, marked failed, shown to the person with
 *     the reason; nothing is thrown away unless they discard it
 *   · someone else changed the same thing → kept, marked conflict; the person
 *     chooses "keep mine" (sent again as "mine, over what I was shown") or
 *     "keep theirs" (given up — or, where only part clashed, sent without it)
 *   · the session ended → the queue pauses until the same person signs in
 *   · a change belongs to the person who made it and is never sent under
 *     another account
 *   · saving the same thing again while the first is still waiting does not
 *     queue twice: the two become one change (a new id — it is a different
 *     change now). Where the operation says how (`merge`), the waiting part is
 *     carried into it; otherwise the newer one stands in for the older
 *   · changes to the same thing go in the order they were made: one is never
 *     sent past an earlier one that is waiting for the person's decision
 */
import { backoffMs, classify, uuid } from './policy.js';

/** Tries the server answered with "not now" before a change is parked as failed, so the ones behind it can go. */
export const MAX_SERVER_TRIES = 8;

const bySeq = (a, b) => (a.seq - b.seq) || (a.createdAt - b.createdAt);
const copy = (o) => JSON.parse(JSON.stringify(o));

export function createOutbox({
  storage,                                   // { list(), put(op), remove(id), log(entry) } — all async
  send,                                      // (op) => Promise<{ status, data, retryAfter }>; status 0 = no answer
  now = () => Date.now(),
  random = Math.random,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
  lock = (run) => run(),                     // one sender at a time (web: across tabs)
  onEvent = () => {},                        // ({ type, op, answer }) — queued | replaced | sent | retry | conflict | failed | discarded | paused
} = {}) {
  let ops = [];
  let userId = '';
  let online = true;
  let paused = '';                           // '' | 'auth'
  let flushing = null;
  let inFlight = null;                       // the change being sent right now
  let timer = null;
  let started = null;
  const listeners = new Set();

  /* ── What the screens read ─────────────────────────────────────────────── */

  function snapshot() {
    const mine = ops.filter((o) => o.userId === userId).sort(bySeq);
    const count = (s) => mine.filter((o) => o.status === s).length;
    return {
      // `held`: it waits behind an earlier change to the same thing that needs the person.
      ops: mine.map((o) => ({ ...copy(o), held: o.status === 'pending' && held(o) })),
      waiting: count('pending') + count('sending'),
      sending: count('sending') > 0,
      failed: count('failed'),
      conflicts: count('conflict'),
      total: mine.length,
      // Changes made under another account on this device: kept, never shown, never sent as this person.
      others: ops.length - mine.length,
      paused,
      online,
    };
  }

  function changed() {
    const snap = snapshot();
    for (const fn of [...listeners]) { try { fn(snap); } catch { /* a screen's mistake is not the queue's */ } }
  }

  function tell(type, op, extra) {
    try { onEvent({ type, op: op ? copy(op) : null, ...extra }); } catch { /* same */ }
  }

  async function note(event, op, detail) {
    try {
      await storage.log({
        at: now(), event, opId: op.id, type: op.type, label: op.label || '', userId: op.userId,
        ...(detail ? { detail: String(detail).slice(0, 300) } : {}),
      });
    } catch { /* the log is a record, not a dependency */ }
  }

  /* ── Keeping ───────────────────────────────────────────────────────────── */

  async function load() {
    const list = await storage.list();
    const kept = Array.isArray(list) ? list.filter((o) => o && o.id) : [];
    // What is being sent right now is the truth about that change, whatever the copy on disk says.
    ops = inFlight ? kept.map((o) => (o.id === inFlight.id ? inFlight : o)) : kept;
  }

  /**
   * Read what is kept. A change left "sending" was cut off mid-flight (the tab
   * closed, the phone died): whether it arrived is unknown, so it goes again —
   * with the same id, which is what makes that safe.
   */
  function start() {
    if (!started) {
      started = (async () => {
        await load();
        for (const op of ops) {
          if (op.status === 'sending') { op.status = 'pending'; op.nextAt = 0; await storage.put(op); }
        }
        changed();
        schedule();                          // what was waiting when the app last closed goes now
      })();
    }
    return started;
  }

  /** Another tab changed the queue: read it again. */
  async function reload() {
    await start();
    await load();
    changed();
    schedule();
  }

  /* ── Adding ────────────────────────────────────────────────────────────── */

  /**
   * Keep a change to send later. Resolves with the kept operation once it is
   * written — and rejects if it could not be written, so a page never says
   * "saved on this device" about something that was not.
   *
   *   input = { type, method, url, data, params, headers, label, coalesceKey, base, id, merge, relabel }
   *
   * `id` is given when the change was already tried once under that id and the
   * answer never came: it may have arrived, so it must go again as the SAME
   * operation — the server then answers with what it did the first time.
   *
   * `merge(olderData, newerData)` joins this change with one to the same thing
   * (`coalesceKey`) that is still waiting — a page that sends only what changed
   * since its last save must not lose the first save's part. `relabel(data)`
   * names the joined change. Without `merge` the newer change replaces the older.
   */
  async function enqueue(input) {
    await start();
    if (!userId) throw new Error('Nobody is signed in');
    const t = now();
    let base = input.base;
    let data = input.data === undefined ? null : copy(input.data);
    let label = String(input.label || '');
    let id = input.id ? String(input.id) : '';
    const key = input.coalesceKey || '';
    // The newest change to the same thing still on this device. One already on its way is left alone: this one follows it.
    const same = key ? ops.filter((o) => o.userId === userId && o.coalesceKey === key).sort(bySeq) : [];
    let older = same.length && same[same.length - 1].status !== 'sending' ? same[same.length - 1] : null;
    if (older && typeof input.merge === 'function') {
      try {
        const both = input.merge(copy(older.data), copy(data));
        if (both === undefined || both === null) throw new Error('nothing to join');
        data = copy(both);
        if (typeof input.relabel === 'function') label = String(input.relabel(copy(data)) || label);
        id = '';                             // no longer the request that went out under the given id
      } catch { older = null; }              // they cannot be joined: both are kept, in order
    }
    if (older) {
      // The same thing saved again before the first went: this one stands in
      // for it. What the device last had from the SERVER is still what the
      // first one recorded — nothing newer has been read since.
      if (older.base !== undefined && older.base !== null) base = older.base;
    }
    const op = {
      id: id || uuid(),
      // It takes the waiting one's place in the queue.
      seq: older ? older.seq : ops.reduce((m, o) => Math.max(m, Number(o.seq) || 0), 0) + 1,
      userId,
      type: String(input.type || ''),
      method: String(input.method || 'post').toLowerCase(),
      url: String(input.url || ''),
      data,
      params: input.params ? copy(input.params) : null,
      headers: input.headers ? copy(input.headers) : {},
      label,
      coalesceKey: key,
      ...(base !== undefined && base !== null ? { base: String(base) } : {}),
      status: 'pending',
      attempts: 0,
      serverTries: 0,
      nextAt: 0,
      createdAt: t,
      updatedAt: t,
      lastError: '',
      lastStatus: 0,
    };
    await storage.put(op);                   // written before anyone is told
    if (older && older.id === op.id) {
      // The very same operation kept again (its answer was lost twice): it stays one.
      ops = ops.map((o) => (o.id === op.id ? op : o));
      older = null;
    } else if (!ops.some((o) => o.id === op.id)) ops.push(op);
    if (older) {
      ops = ops.filter((o) => o.id !== older.id);
      await storage.remove(older.id).catch(() => {});
      await note('replaced', older, 'saved again before it was sent');
      tell('replaced', older, { by: op.id });
    }
    await note('queued', op);
    tell('queued', op);
    changed();
    kick(0);
    return copy(op);
  }

  /* ── Sending ───────────────────────────────────────────────────────────── */

  /**
   * Changes to the same thing are applied in the order they were made. So a
   * change waits while an earlier one to the same thing is parked (refused, or
   * overtaken by someone else) — sent past it, the earlier one would later
   * land on top of newer work.
   */
  function held(op) {
    if (!op.coalesceKey) return false;
    return ops.some((o) => o.userId === op.userId && o.coalesceKey === op.coalesceKey && o.id !== op.id
      && (o.status === 'conflict' || o.status === 'failed') && bySeq(o, op) < 0);
  }

  const head = () => ops.filter((o) => o.userId === userId && o.status === 'pending' && !held(o)).sort(bySeq)[0] || null;

  function schedule() {
    if (timer) { clearTimer(timer); timer = null; }
    if (!online || paused || !userId || flushing) return;
    const next = head();
    if (!next) return;
    timer = setTimer(() => { timer = null; flush(); }, Math.max(0, (next.nextAt || 0) - now()));
  }

  /** Send soon (after `ms`), e.g. right after the connection is back. */
  function kick(ms = 0) {
    if (timer) { clearTimer(timer); timer = null; }
    if (!online || paused || !userId) return;
    if (!head()) return;
    timer = setTimer(() => { timer = null; flush(); }, Math.max(0, ms));
  }

  async function sendOne(op) {
    op.status = 'sending';
    op.attempts += 1;
    op.updatedAt = now();
    await storage.put(op);
    changed();

    let answer;
    inFlight = op;
    try { answer = await send(copy(op)); } catch (e) { answer = { status: 0, data: null, error: e && e.message }; }
    inFlight = null;
    const verdict = classify(answer);
    const said = (answer && answer.data && typeof answer.data === 'object' && answer.data.message) || '';
    op.lastStatus = Number(answer && answer.status) || 0;
    op.updatedAt = now();

    // Discarded while it was in flight: the person's word stands whatever the answer was.
    if (!ops.some((o) => o.id === op.id)) return verdict.outcome === 'done' ? 'next' : 'stop';

    if (verdict.outcome === 'done') {
      ops = ops.filter((o) => o.id !== op.id);
      await storage.remove(op.id);
      await note('sent', op, op.attempts > 1 ? `after ${op.attempts} tries` : '');
      tell('sent', op, { answer: answer.data });
      changed();
      return 'next';
    }

    if (verdict.outcome === 'auth') {
      // Not the change's fault and not a try: it waits for the person to sign in again.
      op.status = 'pending'; op.attempts -= 1; op.nextAt = 0;
      await storage.put(op);
      paused = 'auth';
      tell('paused', op, { reason: 'auth' });
      changed();
      return 'stop';
    }

    if (verdict.outcome === 'conflict') {
      op.status = 'conflict';
      op.conflicts = Array.isArray(answer.data && answer.data.conflicts) ? answer.data.conflicts : [];
      // How far the server's version went when it said so (see resolve).
      op.asOf = answer.data && typeof answer.data.asOf === 'string' ? answer.data.asOf : '';
      op.lastError = said || 'Someone else changed this while you were offline';
      await storage.put(op);
      await note('conflict', op, op.lastError);
      tell('conflict', op, { answer: answer.data });
      changed();
      return 'next';
    }

    if (verdict.outcome === 'failed') {
      op.status = 'failed';
      op.lastError = said || `The server refused this change (${op.lastStatus})`;
      await storage.put(op);
      await note('failed', op, op.lastError);
      tell('failed', op, { answer: answer.data });
      changed();
      return 'next';
    }

    // retry
    if (verdict.offline) {
      op.lastError = 'No connection';
    } else {
      op.serverTries = (op.serverTries || 0) + 1;
      op.lastError = said || (op.lastStatus === 429 ? 'The server is busy' : op.lastStatus === 409 ? 'Still being processed' : `The server did not answer properly (${op.lastStatus})`);
      if (op.serverTries >= MAX_SERVER_TRIES) {
        // The server answers but cannot take this one: it steps aside so the rest can go.
        op.status = 'failed';
        await storage.put(op);
        await note('failed', op, `${op.lastError} — after ${op.serverTries} tries`);
        tell('failed', op, { answer: answer && answer.data });
        changed();
        return 'next';
      }
    }
    op.status = 'pending';
    op.nextAt = now() + Math.max(backoffMs(Math.max(1, verdict.offline ? op.attempts : op.serverTries), { random }), verdict.wait || 0);
    await storage.put(op);
    await note('retry', op, `${op.lastError}; next try in ${Math.round((op.nextAt - now()) / 1000)} s`);
    tell('retry', op, { offline: !!verdict.offline, nextAt: op.nextAt });
    changed();
    return 'stop';
  }

  /** Send what is waiting, in order. One run at a time; a second call joins the first. */
  function flush() {
    if (flushing) return flushing;
    if (timer) { clearTimer(timer); timer = null; }
    flushing = (async () => {
      await start();
      try {
        await lock(async () => {
          await load().catch(() => {});      // what another tab queued meanwhile
          for (;;) {
            if (!online || paused || !userId) break;
            const op = head();
            if (!op || (op.nextAt || 0) > now()) break;
            const then = await sendOne(op);
            if (then === 'stop') break;
          }
        });
      } finally {
        flushing = null;
        changed();
        schedule();
      }
    })();
    return flushing;
  }

  /* ── The person's choices ──────────────────────────────────────────────── */

  const find = (id) => ops.find((o) => o.id === id && o.userId === userId) || null;

  /** Try a failed (or waiting) change again now. */
  async function retry(id) {
    await start();
    const op = find(id);
    if (!op || op.status === 'sending') return false;
    op.status = 'pending'; op.nextAt = 0; op.serverTries = 0; op.updatedAt = now();
    await storage.put(op);
    changed();
    kick(0);
    return true;
  }

  async function retryAll() {
    await start();
    for (const op of ops) {
      if (op.userId !== userId) continue;
      if (op.status === 'failed') { op.status = 'pending'; op.serverTries = 0; }
      if (op.status === 'pending') { op.nextAt = 0; await storage.put(op); }
    }
    changed();
    kick(0);
  }

  /** Give a change up. It is removed from the device and never sent. */
  async function discard(id, why) {
    await start();
    const op = find(id);
    if (!op) return false;
    ops = ops.filter((o) => o.id !== op.id);
    await storage.remove(op.id);
    await note('discarded', op, why || '');
    tell('discarded', op, {});
    changed();
    schedule();
    return true;
  }

  /**
   * A conflict settled: 'theirs' gives the change up; 'mine' sends it again.
   *
   * "Mine" means mine over what I was SHOWN. Where the server said how far its
   * version went (`asOf`), that becomes what this device has seen: the change
   * goes again as an ordinary one, and something changed after that moment is
   * still caught. A server that did not say gets it forced.
   */
  async function resolve(id, choice) {
    await start();
    const op = find(id);
    if (!op) return false;
    if (choice === 'theirs') return discard(id, 'kept the other change');
    if (op.asOf) { op.base = op.asOf; delete op.force; } else op.force = true;
    op.status = 'pending'; op.nextAt = 0; op.serverTries = 0; op.conflicts = []; op.asOf = ''; op.updatedAt = now();
    await storage.put(op);
    await note('resolved', op, 'kept this change');
    changed();
    kick(0);
    return true;
  }

  /**
   * A waiting change rewritten by the person's choice — a conflict settled as
   * "keep theirs" for the part that clashed, with the rest still to go. It is
   * a different change now (a new id), in the same place in the queue.
   */
  async function amend(id, { data, label } = {}) {
    await start();
    const op = find(id);
    if (!op || op.status === 'sending') return false;
    const next = {
      ...copy(op), id: uuid(), data: data === undefined ? null : copy(data),
      label: label === undefined ? op.label : String(label),
      status: 'pending', attempts: 0, serverTries: 0, nextAt: 0, lastError: '', lastStatus: 0, conflicts: [], asOf: '', updatedAt: now(),
    };
    delete next.force;
    await storage.put(next);                 // the new one is written before the old one goes
    ops = ops.map((o) => (o.id === op.id ? next : o));
    await storage.remove(op.id).catch(() => {});
    await note('amended', next, 'kept the other change where the two differed');
    tell('amended', next, { was: op.id });
    changed();
    kick(0);
    return copy(next);
  }

  /* ── Who and whether ───────────────────────────────────────────────────── */

  /** The person signed in ('' when nobody is). Signing in lifts a pause. */
  function setUser(id) {
    const next = id ? String(id) : '';
    const was = userId;
    userId = next;
    if (next) paused = '';
    if (next !== was) changed();
    if (next) kick(0);
    else if (timer) { clearTimer(timer); timer = null; }
  }

  /** The session was renewed without a new sign-in. */
  function resume() {
    if (!paused) return;
    paused = '';
    changed();
    kick(0);
  }

  /**
   * Whether the server can be reached. Coming back online sends what waited
   * for the network at once (after `settle` ms, so a whole school's devices do
   * not all send in the same instant); what the server itself put off keeps
   * its wait.
   */
  function setOnline(value, { settle = 0 } = {}) {
    const next = !!value;
    if (next === online) { if (next) schedule(); return; }
    online = next;
    if (online) {
      for (const op of ops) if (op.status === 'pending' && op.lastStatus === 0) op.nextAt = 0;
      changed();
      kick(settle);
    } else {
      if (timer) { clearTimer(timer); timer = null; }
      changed();
    }
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  /** Waiting changes of the signed-in person (optionally of one kind) — for showing them over a saved read. */
  function waitingOps(type) {
    return ops.filter((o) => o.userId === userId && (!type || o.type === type)).sort(bySeq).map(copy);
  }

  return {
    start, reload, enqueue, flush, kick, retry, retryAll, discard, resolve, amend,
    setUser, setOnline, resume, subscribe, snapshot, waitingOps,
    get userId() { return userId; },
    get online() { return online; },
    get paused() { return paused; },
    get busy() { return !!flushing; },
  };
}
