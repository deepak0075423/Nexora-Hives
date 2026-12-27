/**
 * "Someone else changed this while yours was waiting" — the two versions side
 * by side, and the choice (Dec 2026, as on the web):
 *
 *   Keep mine     yours replaces theirs (sent again, saying so)
 *   Keep theirs   theirs stay; whatever else you saved still goes
 *
 * Used by the sync screen for any queued change, and by the register for a
 * save made online. `conflicts` is what the server sent with its 409:
 * [{ name, yours, theirs, markedByName, markedAt }].
 */
import React from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { clock, plural } from './words';

const word = (v: unknown) => { const s = String(v ?? '—'); return s.charAt(0).toUpperCase() + s.slice(1); };
const MARK: Record<string, { bg: string; fg: string }> = {
  present: { bg: '#ECFDF3', fg: '#166534' },
  absent: { bg: '#FFF4F4', fg: '#991B1B' },
};
const markOf = (v: unknown) => MARK[String(v ?? '').toLowerCase()] || { bg: '#F1F5F9', fg: '#334155' };

export type Conflict = { studentId?: string; name?: string; yours?: string; theirs?: string; markedByName?: string; markedAt?: string };

export default function ConflictSheet({ open, onClose, title, conflicts = [], onMine, onTheirs, busy = '' }: {
  open: boolean; onClose: () => void; title?: string; conflicts?: Conflict[];
  onMine: () => void; onTheirs: () => void; busy?: string;
}) {
  const insets = useSafeAreaInsets();
  const who = [...new Set(conflicts.map((c) => c.markedByName).filter(Boolean))];
  const close = busy ? () => {} : onClose;
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={st.wrap}>
        <Pressable style={st.shade} onPress={close} accessibilityLabel="Close" />
        <View style={[st.sheet, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]} accessibilityViewIsModal>
          <View style={st.head}>
            <View style={st.mark}><Ionicons name="git-compare-outline" size={20} color="#B45309" /></View>
            <Text style={st.title} accessibilityRole="header">Someone else changed this</Text>
            <TouchableOpacity onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close" style={st.x}>
              <Ionicons name="close" size={22} color="#64748B" />
            </TouchableOpacity>
          </View>
          <ScrollView style={st.body} contentContainerStyle={{ paddingBottom: 6 }}>
            <Text style={st.lead}>
              {title ? <Text style={st.bold}>{title}{'\n'}</Text> : null}
              {who.length ? `${who.join(' and ')} marked ` : 'Someone marked '}
              {plural(conflicts.length, 'student')} differently after this device last read the register.
            </Text>
            {conflicts.map((c, i) => {
              const mine = markOf(c.yours); const theirs = markOf(c.theirs);
              return (
                <View key={c.studentId || i} style={[st.row, i > 0 && st.rowLine]}>
                  <Text style={st.name} numberOfLines={1}>{c.name || 'A student'}</Text>
                  <View style={st.pair}>
                    <View style={st.side}>
                      <Text style={st.small}>Yours</Text>
                      <Text style={[st.pill, { backgroundColor: mine.bg, color: mine.fg }]}>{word(c.yours)}</Text>
                    </View>
                    <View style={st.side}>
                      <Text style={st.small}>Theirs</Text>
                      <Text style={[st.pill, { backgroundColor: theirs.bg, color: theirs.fg }]}>{word(c.theirs)}</Text>
                    </View>
                  </View>
                  {(c.markedByName || c.markedAt)
                    ? <Text style={st.by}>{[c.markedByName, clock(c.markedAt)].filter(Boolean).join(' · ')}</Text> : null}
                </View>
              );
            })}
            <Text style={st.hint}>
              <Text style={st.bold}>Keep mine</Text> replaces their {conflicts.length === 1 ? 'mark' : 'marks'} with yours.{' '}
              <Text style={st.bold}>Keep theirs</Text> leaves {conflicts.length === 1 ? 'it' : 'them'} as they are — the rest of what you saved is still sent.
            </Text>
          </ScrollView>
          <View style={st.foot}>
            <TouchableOpacity style={[st.btn, st.ghost, !!busy && st.off]} onPress={onTheirs} disabled={!!busy} activeOpacity={0.8}
              accessibilityRole="button" accessibilityLabel="Keep theirs">
              {busy === 'theirs' ? <ActivityIndicator size="small" color="#334155" /> : null}
              <Text style={st.ghostText}>Keep theirs</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[st.btn, st.primary, !!busy && st.off]} onPress={onMine} disabled={!!busy} activeOpacity={0.8}
              accessibilityRole="button" accessibilityLabel="Keep mine">
              {busy === 'mine' ? <ActivityIndicator size="small" color="#fff" /> : null}
              <Text style={st.primaryText}>Keep mine</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'flex-end' },
  shade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, maxHeight: '86%', width: '100%', maxWidth: 560, alignSelf: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 10 },
  mark: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#FFFBEB', alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16.5, fontWeight: '700', color: '#0F172A' },
  x: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 16 },
  lead: { fontSize: 13.5, lineHeight: 20, color: '#334155', marginBottom: 6 },
  bold: { fontWeight: '700', color: '#0F172A' },
  row: { paddingVertical: 10, gap: 6 },
  rowLine: { borderTopWidth: 1, borderTopColor: '#F1F3F7' },
  name: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  pair: { flexDirection: 'row', gap: 10 },
  side: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  small: { fontSize: 12, color: '#64748B', width: 40 },
  pill: { fontSize: 12.5, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  by: { fontSize: 12, color: '#64748B' },
  hint: { fontSize: 12.5, lineHeight: 18, color: '#475569', marginTop: 10, padding: 10, borderRadius: 10, backgroundColor: '#F8FAFC' },
  foot: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#F1F3F7' },
  btn: { flex: 1, minHeight: 46, borderRadius: 10, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  ghost: { borderWidth: 1, borderColor: '#D5DAE3', backgroundColor: '#fff' },
  ghostText: { fontSize: 14.5, fontWeight: '600', color: '#334155' },
  primary: { backgroundColor: '#1E0A4E' },
  primaryText: { fontSize: 14.5, fontWeight: '700', color: '#fff' },
  off: { opacity: 0.55 },
});
