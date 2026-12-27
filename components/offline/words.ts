/** Shared wording for the offline screens: how long ago, how big, what a log entry means. (The web's components/offline/words.js.) */
import type { SyncOp } from '@/offline/core/outbox.js';
import type { OfflineState } from '@/offline/useOffline';

export function ago(ts?: number, now = Date.now()) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((now - Number(ts)) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) { const h = Math.round(s / 3600); return `${h} hour${h === 1 ? '' : 's'} ago`; }
  const d = Math.round(s / 86400);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

const two = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "10:42 AM" today, "22 Dec, 10:42 AM" on another day. Written out by hand: a phone's engine may not carry the locale data. */
export function clock(ts?: number | string) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const h = d.getHours();
  const time = `${h % 12 || 12}:${two(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return same ? time : `${d.getDate()} ${MONTHS[d.getMonth()]}, ${time}`;
}

export function inWords(ms: number) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  return `${Math.round(s / 60)} min`;
}

export function size(bytes?: number | null) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export const plural = (n: number, one: string, many?: string) => `${n} ${n === 1 ? one : (many || `${one}s`)}`;

/** A sync-log entry as a sentence. */
export function logLine(e: { event: string; detail?: string }) {
  switch (e.event) {
    case 'queued': return 'Saved on this device';
    case 'sent': return `Sent to the server${e.detail ? ` (${e.detail})` : ''}`;
    case 'retry': return `Could not be sent — ${e.detail || 'will try again'}`;
    case 'conflict': return 'Someone else had changed it — waiting for your choice';
    case 'failed': return `Not accepted by the server${e.detail ? `: ${e.detail}` : ''}`;
    case 'discarded': return `Discarded${e.detail ? ` (${e.detail})` : ''}`;
    case 'replaced': return 'Replaced by a newer save of the same thing';
    case 'resolved': return 'You chose to keep your version';
    case 'amended': return 'You kept the other version where the two differed — the rest of yours goes';
    default: return e.event;
  }
}

export type Tone = 'ok' | 'blue' | 'amber' | 'red';
export const TONES: Record<Tone, { bg: string; line: string; fg: string; solid: string }> = {
  ok:    { bg: '#ECFDF3', line: '#CDEFD9', fg: '#166534', solid: '#15803D' },
  blue:  { bg: '#EFF6FF', line: '#DBEAFE', fg: '#1E3A8A', solid: '#1D4ED8' },
  amber: { bg: '#FFFBEB', line: '#FDEFC8', fg: '#78350F', solid: '#1F2937' },
  red:   { bg: '#FFF4F4', line: '#FDE2E2', fg: '#7F1D1D', solid: '#B91C1C' },
};

/** How a waiting change is described: { text, tone, icon }. */
export function opState(op: SyncOp, { online, paused }: { online: boolean; paused: string }): { text: string; tone: Tone; icon: string } {
  if (op.status === 'sending') return { text: 'Sending…', tone: 'blue', icon: 'cloud-upload-outline' };
  if (op.status === 'conflict') return { text: 'Changed by someone else', tone: 'amber', icon: 'alert-circle-outline' };
  if (op.status === 'failed') return { text: 'Not accepted', tone: 'red', icon: 'alert-circle-outline' };
  if (op.held) return { text: 'Waiting for the change before it', tone: 'amber', icon: 'time-outline' };
  if (paused) return { text: 'Waiting for you to sign in', tone: 'amber', icon: 'time-outline' };
  if (!online) return { text: 'Waiting for a connection', tone: 'amber', icon: 'time-outline' };
  return { text: 'Waiting to be sent', tone: 'blue', icon: 'time-outline' };
}

/** What the connection mark says right now — always a word with the colour. */
export function summary(s: OfflineState): { icon: string; tone: Tone; count: number; text: string; short: string } {
  const attention = s.failed + s.conflicts;
  if (attention) return { icon: 'alert-circle', tone: 'red', count: attention, text: `${plural(attention, 'change')} need${attention === 1 ? 's' : ''} your attention`, short: `${attention} need${attention === 1 ? 's' : ''} you` };
  if (!s.online) return { icon: 'cloud-offline-outline', tone: 'amber', count: s.waiting, text: s.waiting ? `Offline — ${plural(s.waiting, 'change')} saved on this device` : 'Offline — showing what this device saved', short: s.waiting ? `Offline · ${s.waiting} waiting` : 'Offline' };
  if (s.paused && s.waiting) return { icon: 'alert-circle-outline', tone: 'amber', count: s.waiting, text: `Sign in again to send ${plural(s.waiting, 'change')}`, short: 'Sign in to send' };
  if (s.waiting) return { icon: 'cloud-upload-outline', tone: 'blue', count: s.waiting, text: `Sending ${plural(s.waiting, 'change')}…`, short: `Sending ${s.waiting}…` };
  return { icon: 'cloud-done-outline', tone: 'ok', count: 0, text: 'Online — everything is saved', short: '' };
}
