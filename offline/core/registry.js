/**
 * Offline sync — what may be done without a connection (Dec 2026).
 *
 * Not everything: a change is queued offline only when it is listed here, so
 * a page that was never taught about "saved on this device" can never report
 * a save the server has not seen. Anything else attempted offline is refused
 * at once with "this needs a connection — nothing was saved".
 *
 * A listed operation says
 *   type         its name in the queue and the sync log
 *   method/path  the request it is (path relative to the API)
 *   label(data, hint)     what the person reads in the sync list
 *   coalesceKey(data)     saving the same thing again replaces the waiting one
 *   reads                 the paths whose answers show it
 *   shows(body, op)       whether a read's answer is about what this change touches
 *   overlay(body, op)     that answer with the waiting change laid over it, marked as not sent
 *
 * To add one: list it here (both copies — the web's src/offline/core and the
 * phone's offline/core are the same file), teach its page to read `res.queued`
 * and say "saved on this device", and — when two people can change the same
 * thing — give its endpoint a base-version check (syncGuard.baseOf / conflict).
 * school-backend/docs/offline-first.md has the checklist.
 */

const text = (v) => (v === undefined || v === null ? '' : String(v));
const idOf = (v) => text(v && typeof v === 'object' ? v._id || v.id : v);

/** "2026-12-23" → "23 Dec 2026" (no time zone arithmetic: the day is a calendar day). */
export function dayLabel(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(ymd));
  if (!m) return text(ymd);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1] || m[2];
  return `${Number(m[3])} ${month} ${m[1]}`;
}


/* ── A section's attendance register, taken by its teacher ───────────────── */

const attendanceMark = {
  type: 'attendance.mark',
  method: 'post',
  path: '/teacher/attendance/mark',
  /** The reads that show it: read again once it has been sent, so the copies kept on the device are not left behind. */
  reads: ['/teacher/attendance'],
  label(data, hint) {
    const n = Array.isArray(data && data.records) ? data.records.length : 0;
    const what = text(hint) || 'Attendance';
    return `${what} · ${dayLabel(data && data.date)} · ${n} ${n === 1 ? 'mark' : 'marks'}`;
  },
  coalesceKey: (data) => `attendance:${idOf(data && data.section)}:${idOf(data && data.subject)}:${text(data && data.date).slice(0, 10)}`,
  /** A register read (GET /teacher/attendance) for the same section, subject and day. */
  shows(body, op) {
    const reg = body && body.data;
    const d = op && op.data;
    if (!reg || !d || !Array.isArray(reg.students) || !Array.isArray(reg.records)) return false;
    return idOf(reg.section) === idOf(d.section)
      && idOf(reg.subject) === idOf(d.subject)
      && text(reg.date).slice(0, 10) === text(d.date).slice(0, 10);
  },
  /**
   * The same register saved again before the first save went. The page sends
   * only the marks that changed since its last save, so the two add up: the
   * waiting marks are carried along, and a student marked twice keeps the
   * later mark.
   */
  merge(older, newer) {
    const by = new Map();
    for (const r of (older && older.records) || []) if (r && idOf(r.studentId)) by.set(idOf(r.studentId), r);
    for (const r of (newer && newer.records) || []) if (r && idOf(r.studentId)) by.set(idOf(r.studentId), r);
    return { ...(older || {}), ...(newer || {}), records: [...by.values()] };
  },
  /**
   * "Keep theirs": the same change without the marks someone else overtook —
   * the rest of the register still goes. Null when nothing is left to send.
   */
  withoutConflicts(op) {
    const theirs = new Set((op.conflicts || []).map((c) => idOf(c && c.studentId)).filter(Boolean));
    const records = ((op.data && op.data.records) || []).filter((r) => !theirs.has(idOf(r.studentId)));
    return records.length ? { ...op.data, records } : null;
  },
  /** The register with the waiting marks in place: each carries `pending: true` and the operation it belongs to. */
  overlay(body, op) {
    const reg = body.data;
    const records = reg.records.map((r) => ({ ...r }));
    const at = new Map(records.map((r, i) => [idOf(r.student), i]));
    for (const m of op.data.records || []) {
      const sid = idOf(m.studentId);
      if (!sid) continue;
      const mark = { student: sid, status: text(m.status).toLowerCase(), ...(m.remarks !== undefined ? { remarks: text(m.remarks) } : {}), pending: true, operationId: op.id, pendingStatus: op.status };
      if (at.has(sid)) records[at.get(sid)] = { ...records[at.get(sid)], ...mark };
      else { at.set(sid, records.length); records.push({ remarks: '', markedAt: null, markedBy: null, markedByName: '', ...mark }); }
    }
    return { ...body, data: { ...reg, records, pending: { operationId: op.id, status: op.status, queuedAt: op.createdAt, error: op.lastError || '', conflicts: op.conflicts || [] } } };
  },
};

/* ── Reading a register without a connection ─────────────────────────────── */

const attendanceRegister = {
  path: '/teacher/attendance',
  /**
   * A saved register, read on a later day. "This day has not happened yet"
   * was true when it was saved; whether it still is depends on today.
   */
  adjust(body, { today }) {
    const reg = body && body.data;
    if (!reg || typeof reg !== 'object' || !('future' in reg)) return body;
    const future = text(reg.date).slice(0, 10) > text(today);
    return future === !!reg.future ? body : { ...body, data: { ...reg, future } };
  },
  /**
   * No saved copy of this exact register — a day it was never opened on, most
   * often today in a classroom with no signal. The class list is the same from
   * day to day, so the register is built from the latest saved one for the
   * same section: its students, no marks. The server still decides when the
   * marks arrive (a holiday, a student who has left); the answer says it was
   * built (`offlineBuilt`) so the page can say so.
   *
   *   saved = [{ body, savedAt }]   every kept read of this path, this person, this year
   */
  build({ params, saved, today }) {
    const want = { section: idOf(params && params.section), subject: idOf(params && params.subject), date: text(params && params.date).slice(0, 10) || text(today) };
    const fits = (saved || []).filter((s) => {
      const reg = s && s.body && s.body.data;
      if (!reg || !reg.section || !Array.isArray(reg.students) || !reg.students.length) return false;
      if (want.section && idOf(reg.section) !== want.section) return false;
      if (want.subject && idOf(reg.subject) !== want.subject) return false;
      return true;
    }).sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0));
    const from = fits[0];
    if (!from) return null;
    const reg = from.body.data;
    return {
      ...from.body,
      data: {
        ...reg, date: want.date, future: want.date > text(today), dayOff: null, session: null, records: [], refused: undefined,
        offlineBuilt: { from: text(reg.date).slice(0, 10), savedAt: Number(from.savedAt) || 0 },
      },
    };
  },
  /**
   * After today's register is read online: the teacher's other sections, so
   * each one's class list is on the device before it is needed offline. The
   * register in hand is listed first as `have` — it is remembered, not
   * fetched: without that, fetching another section ahead fetched this one
   * back (each register names the others).
   */
  warm(body, { today }) {
    const reg = body && body.data;
    if (!reg || !reg.section || !Array.isArray(reg.sections) || text(reg.date).slice(0, 10) !== text(today)) return [];
    const read = (s) => ({ url: '/teacher/attendance', params: { section: idOf(s), date: text(reg.date).slice(0, 10) } });
    return [{ ...read(reg.section), have: true },
      ...reg.sections.filter((s) => idOf(s) && idOf(s) !== idOf(reg.section)).slice(0, 8).map(read)];
  },
};

export const OPERATIONS = [attendanceMark];
export const READS = [attendanceRegister];

/** What is known about reading a path offline (how to build or adjust it), or null. */
export const readFor = (url) => {
  const path = text(url).split('?')[0].replace(/\/+$/, '') || '/';
  return READS.find((r) => r.path === path) || null;
};

const clean = (p) => text(p).split('?')[0].replace(/\/+$/, '') || '/';

/** The listed operation a request is, or null: only those may wait offline. */
export function operationFor({ method, url }) {
  const m = text(method || 'get').toLowerCase();
  const path = clean(url);
  return OPERATIONS.find((o) => o.method === m && o.path === path) || null;
}

export const operationOfType = (type) => OPERATIONS.find((o) => o.type === type) || null;

/**
 * A read's answer with every waiting change that touches it laid on top — so
 * what was saved on the device shows on the device, marked as not yet sent.
 */
export function applyWaiting(body, waiting) {
  if (!body || typeof body !== 'object' || !Array.isArray(waiting) || !waiting.length) return body;
  let out = body;
  for (const op of waiting) {
    const def = operationOfType(op.type);
    if (!def || !def.shows || !def.overlay) continue;
    try { if (def.shows(out, op)) out = def.overlay(out, op); } catch { /* an odd answer stays as the server gave it */ }
  }
  return out;
}

/**
 * A conflict settled as "keep theirs". Where the operation knows how, only the
 * overtaken part is given up and the rest still goes (as a new operation: it
 * is a different change now); otherwise the whole change is given up.
 */
export async function keepTheirs(box, op) {
  const def = operationOfType(op && op.type);
  let data = null;
  try { data = def && def.withoutConflicts ? def.withoutConflicts(op) : null; } catch { data = null; }
  if (!data) return box.resolve(op.id, 'theirs');
  const hint = text(op.label).split(' · ')[0];
  const done = await box.amend(op.id, { data, label: def.label(data, hint) });
  return done ? true : box.resolve(op.id, 'theirs');
}

/** The latest time anyone marked what a register read shows — "what this device had", sent as X-Base-Version. */
export function registerBase(reg) {
  const times = (reg && Array.isArray(reg.records) ? reg.records : []).map((r) => (r && r.markedAt ? String(r.markedAt) : '')).filter(Boolean).sort();
  return times.length ? times[times.length - 1] : '';
}
