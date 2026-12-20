/**
 * File storage on the phone — what the Super Admin's three Storage screens
 * share (Dec 2026).
 *
 * The same screens as the web (school-frontend src/pages/super-admin/storage):
 * Configuration, Schools and Files, reading the same endpoints. The page
 * shapes (tiles, panels, pills, sheets, fields) are the app's module kit
 * (components/inventory/parts), re-exported here so the app reads as one app.
 * What is here is storage's own: how a size and a date read, the badge that
 * says where a file is kept, a file's mark, the "needs attention" card with
 * its button, a question that waits for an answer, and a short message that
 * goes away by itself.
 *
 * Nothing is decided on the phone. Every figure, every list and every file
 * comes from the server, which checks the Super Admin role each time.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Modal, ScrollView, RefreshControl, ActivityIndicator, Platform,
} from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Radius } from '@/constants/theme';
import { TextInput } from '@/components/ui/TextInput';
import type { TextKind } from '@/utils/textRules';
import { TINT, BRAND, Pill, Btn, Blank, Tabs, type Tone } from '@/components/inventory/parts';

export {
  BRAND, TINT, Tiles, Tile, Panel, Pill, Facts, Fact, Blank, Muted, Btn, Sheet, Field, Pick, Spinner,
} from '@/components/inventory/parts';
export type { Tone } from '@/components/inventory/parts';

// ── Words and numbers ─────────────────────────────────────────────────────────
// The same as the web's storageParts.jsx, so a figure reads alike on both.

/** 0 → "0 KB", 2048 → "2 KB", 5 242 880 → "5.0 MB". A unit gives way to the next at 1000 of it, so nothing reads "1023 KB". */
export const bytes = (n?: number | null) => {
  const b = Number(n) || 0;
  if (b >= 1000 * 1024 ** 2) return `${(b / 1024 ** 3).toFixed(1)} GB`;
  if (b >= 1000 * 1024) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1000) return `${Math.max(1, Math.round(b / 1024))} KB`;
  return b ? `${b} B` : '0 KB';
};
export const count = (n?: number | null) => (Number(n) || 0).toLocaleString('en-IN');
export const plural = (n: number | null | undefined, one: string, many?: string) => `${count(n)} ${Number(n) === 1 ? one : (many || `${one}s`)}`;
export const day = (d?: string | Date | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const dayTime = (d?: string | Date | null) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
export const errText = (e: any) => e?.data?.message || e?.message || 'Something went wrong. Please try again.';
export const roleWord = (role?: string) => String(role || '').replace(/_/g, ' ');
/** A reason as the store or the server gave it, without its own full stop — it is set inside a sentence here. */
export const reason = (text?: string | null) => String(text || '').trim().replace(/[.\s]+$/, '');
/** The host of an endpoint, for a sentence: https://idr01.zata.ai → idr01.zata.ai. */
export const hostOf = (endpoint?: string | null) => String(endpoint || '').replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
/** A folder's section as words: Profile_Photos → Profile Photos. */
export const sectionWord = (section?: string | null) => String(section || '').replace(/_/g, ' ');

// ── Where a file is kept ──────────────────────────────────────────────────────

const WHERE: Record<string, [Tone, string]> = {
  zata:    ['blue', 'Zata'],
  local:   ['slate', 'This server'],
  waiting: ['amber', 'Waiting'],
};
export const whereWord = (where?: string) => (WHERE[String(where)] || ['slate', String(where || '')])[1];
export function WhereBadge({ where }: { where?: string }) {
  const [tone, word] = WHERE[String(where)] || ['slate', String(where || '')];
  return <Pill tone={tone}>{word}</Pill>;
}

// ── A file's mark: a tinted glyph for what kind of file it is ─────────────────

export const isPicture = (mime?: string) => /^image\/(png|jpe?g|gif|webp|avif)$/i.test(String(mime || ''));

/** The glyph and the tint for a kind of file. */
export function fileGlyph(mime = '', name = ''): [any, Tone] {
  const m = String(mime).toLowerCase();
  const ext = String(name).toLowerCase().split('.').pop() || '';
  if (m.startsWith('image/')) return ['image-outline', 'violet'];
  if (m === 'application/pdf' || ext === 'pdf') return ['document-text-outline', 'red'];
  if (m.startsWith('video/')) return ['film-outline', 'orange'];
  if (/sheet|excel|csv/.test(m) || ['xls', 'xlsx', 'csv'].includes(ext)) return ['grid-outline', 'green'];
  if (/presentation|powerpoint/.test(m) || ['ppt', 'pptx'].includes(ext)) return ['easel-outline', 'amber'];
  if (/word|document|text\//.test(m) || ['doc', 'docx', 'txt'].includes(ext)) return ['document-outline', 'blue'];
  return ['documents-outline', 'slate'];
}

export function Mark({ icon, tone = 'indigo', size = 38 }: { icon: any; tone?: Tone; size?: number }) {
  const t = TINT[tone];
  return (
    <View style={[s.mark, { width: size, height: size, backgroundColor: t.soft }]}>
      <Ionicons name={icon} size={Math.round(size * 0.47)} color={t.fg} />
    </View>
  );
}
export function FileMark({ mime, name, size = 38 }: { mime?: string; name?: string; size?: number }) {
  const [icon, tone] = fileGlyph(mime, name);
  return <Mark icon={icon} tone={tone} size={size} />;
}

// ── Loading ───────────────────────────────────────────────────────────────────

/**
 * One endpoint's answer. `data` is the body's `data`, `meta` the whole body
 * (a list sends its total beside). An answer that comes back after a newer
 * question was asked is dropped, so a slow first page never overwrites a
 * filter picked since. `refetch` shows the spinner; `reload` refreshes
 * quietly and keeps what is on screen if it fails.
 */
export function useLoad<T = any>(fn: () => Promise<any>, deps: any[] = []) {
  const [state, setState] = useState<{ data: T | null; meta: any; loading: boolean; error: string }>({ data: null, meta: null, loading: true, error: '' });
  const asked = useRef(0);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const run = useCallback(async (quiet = false) => {
    const mine = ++asked.current;
    if (!quiet) setState((x) => ({ ...x, loading: true, error: '' }));
    try {
      const res: any = await fn();
      const body = res && typeof res === 'object' && !Array.isArray(res) && 'data' in res ? res.data : res;
      if (live.current && mine === asked.current) setState({ data: body as T, meta: res, loading: false, error: '' });
    } catch (e: any) {
      if (live.current && mine === asked.current) setState((x) => ({ ...x, loading: false, error: quiet && x.data ? '' : errText(e) }));
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, [run]);
  const refetch = useCallback(() => run(false), [run]);
  const reload = useCallback(() => run(true), [run]);
  return { ...state, refetch, reload };
}

/** Refresh quietly each time the screen comes back to the front (a file was deleted on the next screen). */
export function useReloadOnReturn(reload: () => any) {
  const first = useRef(true);
  useFocusEffect(useCallback(() => {
    if (first.current) { first.current = false; return; }
    reload();
  }, [reload]));
}

/** A value typed in a search box, once the typing has paused. */
export function useDebounced<T>(value: T, ms = 350) {
  const [out, setOut] = useState(value);
  useEffect(() => { const t = setTimeout(() => setOut(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return out;
}

// ── The screen ────────────────────────────────────────────────────────────────

const SCREENS = [
  { key: 'configuration', label: 'Configuration', route: '/modules/super/storage' },
  { key: 'schools', label: 'Schools', route: '/modules/super/storage-schools' },
  { key: 'files', label: 'Files', route: '/modules/super/storage-files' },
];

/**
 * One of the three Storage screens: its title, the strip that moves between
 * the three, a scroll that pulls to refresh, the first load's spinner or its
 * error in place of the body, and whatever is pinned under the scroll.
 */
export function Screen({ title, tab, loading, error, onRetry, onRefresh, children, bar, toast }: {
  title: string; tab: 'configuration' | 'schools' | 'files'; loading?: boolean; error?: string;
  onRetry?: () => void; onRefresh?: () => Promise<any> | void; children?: React.ReactNode;
  bar?: React.ReactNode; toast?: React.ReactNode;
}) {
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh ? async () => { setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } } : undefined;
  // One of the three in place of another: Back leaves Storage, it does not walk back through the strip.
  const go = (key: string) => {
    const to = SCREENS.find((x) => x.key === key);
    if (to && key !== tab) router.replace(to.route as any);
  };
  return (
    <>
      <Stack.Screen options={{ title }} />
      <View style={s.root}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled"
          refreshControl={refresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={BRAND} /> : undefined}>
          <View style={s.strip}><Tabs value={tab} onChange={go} items={SCREENS} /></View>
          {loading ? <View style={s.loading}><ActivityIndicator color={BRAND} /></View>
            : error ? <Blank icon="cloud-offline-outline" title="This could not be loaded" body={error} action={onRetry ? <Btn icon="refresh" onPress={onRetry}>Try again</Btn> : undefined} />
              : children}
        </ScrollView>
        {bar}
        {toast}
      </View>
    </>
  );
}

/** The screen's own heading: what it is, in a line or two. */
export function Lead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <View style={s.lead}>
      <Text style={s.leadTitle}>{title}</Text>
      {children ? <Text style={s.leadSub}>{children}</Text> : null}
    </View>
  );
}

/** Buttons side by side, wrapping on a narrow phone. */
export const Acts = ({ children, style }: { children: React.ReactNode; style?: any }) => <View style={[s.acts, style]}>{children}</View>;

/** A small heading inside a sheet, above a group of facts. */
export const Group = ({ children }: { children: React.ReactNode }) => <Text style={s.group}>{children}</Text>;

/** A line of text that is a link. */
export function LinkText({ children, onPress, disabled }: { children: React.ReactNode; onPress: () => void; disabled?: boolean }) {
  return (
    <Text style={[s.link, disabled && { opacity: 0.5 }]} onPress={disabled ? undefined : onPress} accessibilityRole="link" suppressHighlighting>
      {children}
    </Text>
  );
}

// ── One thing that needs attention ────────────────────────────────────────────

/** What it is, why, and the button that deals with it. `tone`: warn (amber edge) or bad (red edge). */
export function Attention({ tone, icon = 'information-circle-outline', tint = 'blue', title, children, actions, percent }: {
  tone?: 'warn' | 'bad'; icon?: any; tint?: Tone; title: string; children?: React.ReactNode;
  actions?: React.ReactNode; percent?: number | null;
}) {
  const t = TINT[tint];
  return (
    <View style={[s.att, tone === 'warn' && { borderColor: '#FCD34D' }, tone === 'bad' && { borderColor: '#FCA5A5' }]}
      accessibilityRole={tone === 'bad' ? 'alert' : undefined}>
      <View style={s.attTop}>
        <View style={[s.attIcon, { backgroundColor: t.soft }]}><Ionicons name={icon} size={17} color={t.fg} /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.attTitle}>{title}</Text>
          {children ? <Text style={s.attText}>{children}</Text> : null}
        </View>
      </View>
      {percent != null ? (
        <View style={s.progress} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }}>
          <View style={s.bar}><View style={[s.barFill, { width: `${percent}%` }]} /></View>
          <Text style={s.pct}>{percent}%</Text>
        </View>
      ) : null}
      {actions ? <View style={s.attActs}>{actions}</View> : null}
    </View>
  );
}

// ── A question that waits for an answer ───────────────────────────────────────

/**
 * Asked before anything that cannot be taken back — and before a move, which
 * takes a while. The button is red only when the answer destroys something.
 * (React Native's own Alert does nothing in a browser, and cannot show that
 * the answer is being carried out.)
 */
export function Ask({ visible, title, message, confirmLabel, danger, busy, onConfirm, onClose }: {
  visible: boolean; title: string; message: string; confirmLabel: string; danger?: boolean;
  busy?: boolean; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
      <View style={s.askBack}>
        <View style={s.ask} accessibilityViewIsModal>
          <View style={[s.askIcon, { backgroundColor: danger ? TINT.red.soft : TINT.indigo.soft }]}>
            <Ionicons name={danger ? 'alert-circle-outline' : 'help-circle-outline'} size={22} color={danger ? TINT.red.fg : TINT.indigo.fg} />
          </View>
          <Text style={s.askTitle}>{title}</Text>
          <Text style={s.askText}>{message}</Text>
          <View style={s.askActs}>
            <Btn block onPress={onClose} disabled={busy}>Cancel</Btn>
            <Btn block kind={danger ? 'stop' : 'primary'} onPress={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</Btn>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ── A short message that goes away by itself ──────────────────────────────────

type ToastTone = 'ok' | 'bad' | 'plain';

/** `node` goes in the screen's `toast` slot; `ok` / `bad` / `plain` show a line for a few seconds. */
export function useToast() {
  const insets = useSafeAreaInsets();
  const [msg, setMsg] = useState<{ text: string; tone: ToastTone; n: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((text: string, tone: ToastTone) => {
    if (!text) return;
    if (timer.current) clearTimeout(timer.current);
    setMsg((m) => ({ text, tone, n: (m?.n || 0) + 1 }));
    timer.current = setTimeout(() => setMsg(null), tone === 'bad' ? 6500 : 4500);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const ok = useCallback((text: string) => show(text, 'ok'), [show]);
  const bad = useCallback((text: string) => show(text, 'bad'), [show]);
  const plain = useCallback((text: string) => show(text, 'plain'), [show]);
  const node = msg ? (
    <View style={[s.toastWrap, { bottom: 18 + insets.bottom, pointerEvents: 'box-none' }]}>
      <TouchableOpacity activeOpacity={0.9} onPress={() => setMsg(null)} accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={[s.toast, msg.tone === 'bad' && { backgroundColor: '#B91C1C' }, msg.tone === 'ok' && { backgroundColor: '#166534' }]}>
        <Ionicons name={msg.tone === 'bad' ? 'alert-circle' : msg.tone === 'ok' ? 'checkmark-circle' : 'information-circle'} size={17} color="#fff" />
        <Text style={s.toastText}>{msg.text}</Text>
      </TouchableOpacity>
    </View>
  ) : null;
  return { node, ok, bad, plain };
}

// ── A text box for the connection form ────────────────────────────────────────

/**
 * A key, a bucket name and an endpoint are exact: no capital put in by the
 * keyboard, nothing "corrected". A box that cannot be changed (set in the
 * server's environment, or locked while files are in the bucket) is greyed.
 */
export function Entry({ value, onChange, placeholder, secret, locked, text = 'token', label }: {
  value: string; onChange: (v: string) => void; placeholder?: string; secret?: boolean; locked?: boolean;
  text?: TextKind; label?: string;
}) {
  return (
    <TextInput
      style={[s.entry, locked && s.entryLocked]}
      value={value} onChangeText={onChange} text={text} editable={!locked}
      placeholder={placeholder} placeholderTextColor={Colors.textLight}
      secureTextEntry={secret} autoCapitalize="none" autoCorrect={false} spellCheck={false}
      accessibilityLabel={label}
    />
  );
}

/** The folder layout, drawn as a tree. */
export function Tree({ lines }: { lines: [string, string?][] }) {
  return (
    <View style={s.tree} accessibilityLabel="Folder layout">
      {lines.map(([path, note], i) => (
        <Text key={i} style={s.treeLine}>
          {path}{note ? <Text style={s.treeNote}>{`  ${note}`}</Text> : null}
        </Text>
      ))}
    </View>
  );
}

/** A point with a tick in front of it. */
export function Point({ children }: { children: React.ReactNode }) {
  return (
    <View style={s.point}>
      <Ionicons name="checkmark-circle" size={16} color="#16A34A" style={{ marginTop: 1 }} />
      <Text style={s.pointText}>{children}</Text>
    </View>
  );
}

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
export const mono = { fontFamily: MONO } as const;

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },
  page: { padding: 16, paddingBottom: 90 },
  strip: { marginBottom: 14 },
  loading: { paddingVertical: 60, alignItems: 'center' },

  lead: { marginBottom: 14 },
  leadTitle: { fontSize: 21, fontWeight: '800', color: Colors.text, letterSpacing: -0.4 },
  leadSub: { fontSize: 12.5, color: Colors.textSecondary, marginTop: 3, lineHeight: 18 },

  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  group: { fontSize: 11, fontWeight: '800', letterSpacing: 0.7, textTransform: 'uppercase', color: Colors.textSecondary, marginTop: 16, marginBottom: 2 },
  link: { fontSize: 12.5, fontWeight: '700', color: BRAND },

  mark: { borderRadius: 10, alignItems: 'center', justifyContent: 'center' },

  att: { backgroundColor: '#fff', borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border, padding: 13, marginBottom: 10 },
  attTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  attIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  attTitle: { fontSize: 13.5, fontWeight: '700', color: Colors.text, lineHeight: 19 },
  attText: { fontSize: 12.5, color: Colors.textSecondary, marginTop: 3, lineHeight: 18 },
  attActs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 11, paddingLeft: 45 },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 11, paddingLeft: 45 },
  bar: { flex: 1, height: 8, borderRadius: 4, backgroundColor: '#EEF2F7', overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4, backgroundColor: BRAND },
  pct: { fontSize: 12, fontWeight: '700', color: Colors.text, minWidth: 36, textAlign: 'right' },

  askBack: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', padding: 22 },
  ask: { backgroundColor: '#fff', borderRadius: 18, padding: 18 },
  askIcon: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  askTitle: { fontSize: 17, fontWeight: '800', color: Colors.text },
  askText: { fontSize: 13, color: Colors.textSecondary, lineHeight: 19, marginTop: 6 },
  askActs: { flexDirection: 'row', gap: 10, marginTop: 16 },

  toastWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 9, maxWidth: 520, paddingVertical: 11, paddingHorizontal: 14,
    borderRadius: 12, backgroundColor: '#1E293B',
    elevation: 6, shadowColor: '#000', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.2, shadowRadius: 8,
  },
  toastText: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: '#fff', lineHeight: 18 },

  entry: {
    minHeight: 44, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fff',
    borderWidth: 1, borderColor: Colors.border, borderRadius: 10, fontSize: 13.5, color: Colors.text,
  },
  entryLocked: { backgroundColor: '#F1F5F9', color: Colors.textSecondary },

  tree: { backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1, borderColor: Colors.divider, padding: 12, marginBottom: 12 },
  treeLine: { fontFamily: MONO, fontSize: 12, color: Colors.text, lineHeight: 19 },
  treeNote: { fontFamily: undefined, fontSize: 11.5, fontStyle: 'italic', color: Colors.textSecondary },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 9 },
  pointText: { flex: 1, fontSize: 12.5, color: Colors.text, lineHeight: 18 },
});
