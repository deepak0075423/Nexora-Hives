/**
 * Offline & Sync (Dec 2026) — the web's sync drawer, as a screen.
 *
 * Every change saved on this device that has not reached the server: what it
 * is, why it is waiting, try again, discard, settle a conflict — the log of
 * what happened to each, and what this device keeps. Nothing here says "saved"
 * about something the server has not confirmed.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import useOffline from '@/offline/useOffline';
import { forget, net, outbox, store } from '@/offline';
import { keepTheirs } from '@/offline/core/registry.js';
import type { SyncOp } from '@/offline/core/outbox.js';
import { confirmAsync } from '@/components/ui/kit';
import { SkelLines } from '@/components/ui/Skeleton';
import ConflictSheet from '@/components/offline/ConflictSheet';
import { ago, clock, inWords, logLine, opState, plural, size, summary, TONES } from '@/components/offline/words';

const INK = '#0F172A';
const MUTE = '#64748B';
const LINE = '#E7EAF0';

export default function SyncScreen() {
  const s = useOffline();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const userId = user?._id || '';
  const now = summary(s);
  const tone = TONES[now.tone];

  const [log, setLog] = useState<any[] | null>(null);
  const [kept, setKept] = useState<{ entries: number; bytes: number } | null>(null);
  const [clash, setClash] = useState<SyncOp | null>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [, setTick] = useState(0);

  // "next try in 12 s" counts down.
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  // The log and what is kept — read again whenever the queue changes.
  useEffect(() => {
    let live = true;
    store.logList(userId, 40).then((rows) => { if (live) setLog(rows); }).catch(() => { if (live) setLog([]); });
    store.httpUsage(userId).then((u) => { if (live) setKept(u); });
    return () => { live = false; };
  }, [userId, s.total, s.waiting, s.failed, s.conflicts]);
  // A line said after an action, for a few seconds.
  useEffect(() => { if (!note) return undefined; const t = setTimeout(() => setNote(''), 4000); return () => clearTimeout(t); }, [note]);

  const checkNow = async () => {
    setBusy('check');
    try {
      const there = await net.check();
      if (there) await outbox.retryAll();
      setNote(there ? (s.total ? 'Connected — sending what was waiting' : 'Connected — nothing is waiting') : 'Still no connection to the server');
    } finally { setBusy(''); }
  };

  const settle = async (choice: 'mine' | 'theirs') => {
    if (!clash) return;
    setBusy(choice);
    try {
      if (choice === 'mine') await outbox.resolve(clash.id, 'mine'); else await keepTheirs(outbox, clash);
      setNote(choice === 'mine' ? 'Your version will be sent' : 'Their version is kept');
      setClash(null);
    } catch (e: any) { setNote(e?.message || 'That did not work — try again'); }
    finally { setBusy(''); }
  };

  const discard = async (op: SyncOp) => {
    const ok = await confirmAsync('Discard this change?', `"${op.label || 'This change'}" has not reached the server. Discarding removes it from this device for good.`, 'Discard');
    if (!ok) return;
    await outbox.discard(op.id, 'by you');
    setNote('Discarded');
  };

  const clear = async () => {
    setBusy('clear');
    try { await forget(userId); setKept(await store.httpUsage(userId)); setNote('Saved screens removed from this device'); }
    finally { setBusy(''); }
  };

  const t = Date.now();
  const free = store.freeSpace();
  return (
    <>
      <Stack.Screen options={{ title: 'Offline & Sync' }} />
      <ScrollView style={st.root} contentContainerStyle={{ padding: 14, paddingBottom: Math.max(insets.bottom, 12) + 24, gap: 12 }}>
        {/* What is going on, in one sentence */}
        <View style={[st.status, { backgroundColor: tone.bg, borderColor: tone.line }]} accessibilityRole="summary">
          <View style={[st.statusMark, { backgroundColor: '#fff' }]}><Ionicons name={now.icon as any} size={24} color={tone.fg} /></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[st.statusText, { color: tone.fg }]} accessibilityLiveRegion="polite">{now.text}</Text>
            <Text style={[st.statusSub, { color: tone.fg }]}>
              {s.online ? 'What you save goes straight to the server.' : 'Screens you have opened before still open. Checked again by itself every minute at most.'}
            </Text>
          </View>
        </View>
        <TouchableOpacity style={[st.btn, st.ghost, busy === 'check' && st.off]} onPress={checkNow} disabled={busy === 'check'} activeOpacity={0.8}
          accessibilityRole="button" accessibilityLabel={s.online ? 'Send now' : 'Check the connection now'}>
          {busy === 'check' ? <ActivityIndicator size="small" color="#334155" /> : <Ionicons name="refresh" size={17} color="#334155" />}
          <Text style={st.ghostText}>{s.online ? (s.waiting || s.failed ? 'Send now' : 'Check again') : 'Check the connection now'}</Text>
        </TouchableOpacity>
        {note ? <Text style={st.note} accessibilityLiveRegion="polite">{note}</Text> : null}

        {/* Waiting to be sent */}
        <Section title="Waiting to be sent">
          {!s.ops.length ? (
            <View style={st.none}>
              <Ionicons name="cloud-done-outline" size={18} color="#15803D" />
              <Text style={st.noneText}>Nothing is waiting. Everything you saved has reached the server.</Text>
            </View>
          ) : s.ops.map((op, i) => {
            const state = opState(op, s);
            const c = TONES[state.tone];
            const wait = op.status === 'pending' && s.online && !s.paused && op.nextAt > t ? op.nextAt - t : 0;
            const why = (op.status === 'failed' || op.status === 'conflict' || (op.status === 'pending' && s.online)) && op.lastError ? op.lastError : '';
            return (
              <View key={op.id} style={[st.op, i > 0 && st.opLine]}>
                <Text style={st.opName}>{op.label || 'A change'}</Text>
                <View style={[st.chip, { backgroundColor: c.bg, borderColor: c.line }]}>
                  {op.status === 'sending' ? <ActivityIndicator size="small" color={c.fg} /> : <Ionicons name={state.icon as any} size={14} color={c.fg} />}
                  <Text style={[st.chipText, { color: c.fg }]}>{state.text}</Text>
                </View>
                <Text style={st.meta}>
                  Saved on this device {ago(op.createdAt, t)}
                  {op.attempts > 0 ? ` · tried ${op.attempts} time${op.attempts === 1 ? '' : 's'}` : ''}
                  {wait ? ` · next try in ${inWords(wait)}` : ''}
                </Text>
                {why ? <Text style={st.why}>{why}</Text> : null}
                <View style={st.acts}>
                  {op.status === 'conflict' ? <Act label="Review" primary onPress={() => setClash(op)} /> : null}
                  {op.status === 'failed' ? <Act label="Try again" primary disabled={!s.online} onPress={() => { outbox.retry(op.id); }} /> : null}
                  {op.status !== 'sending' ? <Act label="Discard" onPress={() => discard(op)} /> : null}
                </View>
              </View>
            );
          })}
          {s.paused ? <Info text="Your session ended. Sign in again and these are sent — nothing has been lost." /> : null}
          {s.others ? <Info text={`${plural(s.others, 'change')} saved under another account ${s.others === 1 ? 'is' : 'are'} also on this device, and will be sent when that person signs in here.`} /> : null}
        </Section>

        {/* Recent activity */}
        <Section title="Recent activity">
          {log === null ? <SkelLines lines={3} label="Loading recent activity" />
            : !log.length ? <Text style={st.noneText}>Nothing yet. Changes you make while offline are listed here as they are saved and sent.</Text>
              : log.map((e, i) => (
                <View key={e.n ?? i} style={[st.logRow, i > 0 && st.opLine]}>
                  <Text style={st.logTime}>{clock(e.at)}</Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={st.logName}>{e.label || 'A change'}</Text>
                    <Text style={st.logLine}>{logLine(e)}</Text>
                  </View>
                </View>
              ))}
        </Section>

        {/* On this device */}
        <Section title="On this device">
          <Fact label="Connection" value={s.online ? 'Online' : 'Offline'} />
          <Fact label="Saved screens" value={kept ? (kept.entries ? `${kept.entries} (${size(kept.bytes)})` : 'None yet') : '…'} />
          {free ? <Fact label="Free space on this device" value={size(free)} /> : null}
          <Text style={st.fine}>
            Screens you open are saved on this device so they still open without a connection. Sign-in details, files, and the
            Medical, Payroll and Chat modules are never saved. Saved screens are removed when you sign out.
          </Text>
          <TouchableOpacity style={[st.btn, st.ghost, (busy === 'clear' || !kept?.entries) && st.off]} onPress={clear}
            disabled={busy === 'clear' || !kept?.entries} activeOpacity={0.8} accessibilityRole="button">
            {busy === 'clear' ? <ActivityIndicator size="small" color="#334155" /> : <Ionicons name="trash-outline" size={16} color="#334155" />}
            <Text style={st.ghostText}>Remove saved screens</Text>
          </TouchableOpacity>
        </Section>
      </ScrollView>

      <ConflictSheet open={!!clash} onClose={() => setClash(null)} title={clash?.label} conflicts={clash?.conflicts || []}
        onMine={() => settle('mine')} onTheirs={() => settle('theirs')} busy={busy === 'mine' || busy === 'theirs' ? busy : ''} />
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={st.card}>
      <Text style={st.cardTitle} accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

function Act({ label, onPress, primary, disabled }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} activeOpacity={0.8} accessibilityRole="button" accessibilityLabel={label}
      style={[st.act, primary ? st.actPrimary : st.ghost, disabled && st.off]}>
      <Text style={primary ? st.actPrimaryText : st.ghostText}>{label}</Text>
    </TouchableOpacity>
  );
}

function Info({ text }: { text: string }) {
  return (
    <View style={st.info}>
      <Ionicons name="information-circle-outline" size={17} color="#2563EB" style={{ marginTop: 1 }} />
      <Text style={st.infoText}>{text}</Text>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={st.fact}>
      <Text style={st.factLabel}>{label}</Text>
      <Text style={st.factValue}>{value}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },
  status: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1 },
  statusMark: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  statusText: { fontSize: 15, fontWeight: '700', lineHeight: 20 },
  statusSub: { fontSize: 12.5, lineHeight: 18, marginTop: 2, opacity: 0.9 },
  note: { fontSize: 13, color: INK, backgroundColor: '#fff', borderWidth: 1, borderColor: LINE, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: LINE, padding: 14, gap: 4 },
  cardTitle: { fontSize: 14.5, fontWeight: '700', color: INK, marginBottom: 6 },
  none: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  noneText: { flex: 1, fontSize: 13, lineHeight: 19, color: MUTE },
  op: { paddingVertical: 10, gap: 6 },
  opLine: { borderTopWidth: 1, borderTopColor: '#F1F3F7' },
  opName: { fontSize: 14, fontWeight: '700', color: INK },
  chip: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  chipText: { fontSize: 12.5, fontWeight: '600' },
  meta: { fontSize: 12, color: MUTE, lineHeight: 17 },
  why: { fontSize: 12.5, lineHeight: 18, color: '#7F1D1D', backgroundColor: '#FFF4F4', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  acts: { flexDirection: 'row', gap: 8, marginTop: 2 },
  act: { minHeight: 44, minWidth: 96, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  actPrimary: { backgroundColor: Colors.primary },
  actPrimaryText: { fontSize: 14, fontWeight: '700', color: '#fff' },
  btn: { minHeight: 46, borderRadius: 10, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, marginTop: 6 },
  ghost: { borderWidth: 1, borderColor: '#D5DAE3', backgroundColor: '#fff' },
  ghostText: { fontSize: 14, fontWeight: '600', color: '#334155' },
  off: { opacity: 0.5 },
  info: { flexDirection: 'row', gap: 8, backgroundColor: '#EFF6FF', borderRadius: 10, padding: 10, marginTop: 6 },
  infoText: { flex: 1, fontSize: 12.5, lineHeight: 18, color: '#1E3A8A' },
  logRow: { flexDirection: 'row', gap: 10, paddingVertical: 8 },
  logTime: { width: 86, fontSize: 12, color: MUTE, lineHeight: 18 },
  logName: { fontSize: 13, fontWeight: '600', color: INK, lineHeight: 18 },
  logLine: { fontSize: 12.5, color: '#475569', lineHeight: 18 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: '#F1F3F7' },
  factLabel: { fontSize: 13, color: MUTE },
  factValue: { flex: 1, textAlign: 'right', fontSize: 13, fontWeight: '600', color: INK },
  fine: { fontSize: 12, lineHeight: 18, color: MUTE, marginTop: 8 },
});
