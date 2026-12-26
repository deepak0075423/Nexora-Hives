/**
 * Certificates on the phone (Dec 2026) — the words, tints and small pieces
 * every certificate screen shares: the certificate face, chips, the sheet a
 * certificate opens in, and handing the school's own PDF to the share sheet.
 * The rules themselves live on the server (school-backend/services/certificate);
 * the words match the web's (school-frontend/src/pages/certificates/ctMeta.js).
 */
import React from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Modal, ScrollView, Platform, Alert,
  KeyboardAvoidingView, useWindowDimensions, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Spacing } from '@/constants/theme';
import { saveAndShare } from '@/components/payroll/parts';

/* ── Words ────────────────────────────────────────────────────────────────── */

/** The server's categories (services/certificate/design.js CATEGORIES). */
export const CATEGORY_LABEL: Record<string, string> = {
  merit: 'Merit', achievement: 'Achievement', participation: 'Participation', sports: 'Sports', appreciation: 'Appreciation',
  character: 'Character', bonafide: 'Bonafide', transfer: 'Transfer (TC)', completion: 'Course completion', attendance: 'Perfect attendance', training: 'Training',
  experience: 'Experience', service: 'Service', employment: 'Employment', custom: 'Custom',
};
export const CATEGORY_ICON: Record<string, string> = {
  merit: 'trophy', achievement: 'trophy', sports: 'football', participation: 'people', appreciation: 'star',
  character: 'heart', attendance: 'calendar', completion: 'school', bonafide: 'document-text', transfer: 'exit', training: 'book',
  experience: 'briefcase', service: 'shield-checkmark', employment: 'briefcase', custom: 'ribbon',
};

export type Tint = { fg: string; bg: string };
export const TINT: Record<string, Tint> = {
  indigo: { fg: '#4338CA', bg: '#E0E7FF' }, violet: { fg: '#6D28D9', bg: '#EDE9FE' }, blue: { fg: '#1D4ED8', bg: '#DBEAFE' },
  orange: { fg: '#C2410C', bg: '#FFEDD5' }, rose: { fg: '#BE123C', bg: '#FFE4E6' }, emerald: { fg: '#047857', bg: '#D1FAE5' },
  green: { fg: '#15803D', bg: '#DCFCE7' }, amber: { fg: '#B45309', bg: '#FEF3C7' }, red: { fg: '#B91C1C', bg: '#FEE2E2' },
  slate: { fg: '#475569', bg: '#E2E8F0' }, gray: { fg: '#52525B', bg: '#F4F4F5' },
};
const CATEGORY_TONE: Record<string, string> = {
  merit: 'indigo', achievement: 'violet', participation: 'blue', sports: 'orange', appreciation: 'rose',
  character: 'emerald', bonafide: 'slate', transfer: 'amber', completion: 'green', attendance: 'blue', training: 'violet',
  experience: 'emerald', service: 'amber', employment: 'slate', custom: 'gray',
};
export const categoryTint = (key?: string) => TINT[CATEGORY_TONE[key || ''] || 'slate'];

/** Who a certificate is for. */
export const KIND: Record<string, { label: string; plural: string; tone: string; icon: string }> = {
  student: { label: 'Student', plural: 'Students', tone: 'indigo', icon: 'school' },
  teacher: { label: 'Teacher', plural: 'Teachers', tone: 'emerald', icon: 'people' },
  staff: { label: 'Staff', plural: 'Staff', tone: 'amber', icon: 'briefcase' },
};

export const ACTION: Record<string, string> = {
  issued: 'Certificate issued', revoked: 'Certificate revoked', reinstated: 'Certificate reinstated', reissued: 'Certificate reissued', downloaded: 'Downloaded',
};
export const actionLabel = (a?: string) => ACTION[a || ''] || String(a || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export const fmtDay = (d?: string | null) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const fmtStamp = (d?: string | null) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : `${fmtDay(d)}, ${x.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
};
export const count = (n: any) => (Number.isFinite(+n) ? +n : 0).toLocaleString('en-IN');
export const plural = (n: any, one: string, many?: string) => `${count(n)} ${+n === 1 ? one : (many || `${one}s`)}`;

const slug = (v: any) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** certificate-of-merit-aarav-sharma-aps-2026-0001.pdf — the same name the web gives it. */
export const pdfName = (c: any) => `${slug(c?.title || 'certificate')}-${slug(c?.recipientName)}-${slug(c?.number)}.pdf`.replace(/--+/g, '-');

/** A certificate's "who" line: Class VIII – B · Student, or Teacher · Science — never "Teacher · Teacher". */
export const whoLine = (c: any) => {
  const line = String(c?.recipientLine || '').trim();
  const kind = KIND[c?.recipientKind]?.label || '';
  if (!kind || line.toLowerCase().split(/\s*[·,–-]\s*/).includes(kind.toLowerCase())) return line || kind;
  return [line, kind].filter(Boolean).join(' · ');
};

/* ── Files ────────────────────────────────────────────────────────────────── */

/** The words of a refused file request — its body arrives as a Blob, not JSON. */
async function blobMessage(err: any, fallback: string) {
  const d = err?.data;
  if (d && typeof d === 'object' && typeof (d as any).size === 'number' && typeof FileReader !== 'undefined') {
    try {
      const text: string = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onerror = reject;
        r.onloadend = () => resolve(String(r.result || ''));
        r.readAsText(d);
      });
      return JSON.parse(text)?.message || fallback;
    } catch { return fallback; }
  }
  return err?.message && err.message !== 'Something went wrong' ? err.message : fallback;
}

/**
 * Fetch a PDF the server made and hand it to the share sheet — on a phone that
 * is also where it is previewed, saved to Files or printed. The phone never
 * draws a certificate of its own: what is shared is the file the school issued.
 * In a browser the file opens in a new tab instead.
 */
export async function sharePdf(loader: () => Promise<any>, filename: string, fallback = 'The certificate could not be opened') {
  let blob: any;
  try { blob = await loader(); } catch (err: any) {
    const msg = await blobMessage(err, fallback);
    if (Platform.OS === 'web') { if (typeof window !== 'undefined') window.alert(msg); } else Alert.alert('Could not open it', msg);
    return false;
  }
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) {
      const a = document.createElement('a');
      a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }
  await saveAndShare(() => Promise.resolve(blob), filename);
  return true;
}

/** A message for a refused request, written the way the server put it. */
export const errText = (err: any, fallback = 'That did not work') =>
  (err?.message && err.message !== 'Something went wrong' ? err.message : (err?.data?.message || fallback));

/** An alert that works in the browser harness too (RN Alert is a no-op on web). */
export function say(title: string, message = '') {
  if (Platform.OS === 'web') { if (typeof window !== 'undefined') window.alert(message ? `${title}\n\n${message}` : title); return; }
  Alert.alert(title, message || undefined);
}

/* ── Pieces ───────────────────────────────────────────────────────────────── */

export function Chip({ label, tint, icon }: { label: string; tint: Tint; icon?: string }) {
  return (
    <View style={[s.chip, { backgroundColor: tint.bg }]}>
      {icon ? <Ionicons name={icon as any} size={11} color={tint.fg} /> : null}
      <Text style={[s.chipText, { color: tint.fg }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

export const CategoryChip = ({ category }: { category?: string }) =>
  category ? <Chip label={CATEGORY_LABEL[category] || category} tint={categoryTint(category)} /> : null;

/** Valid · Revoked · Replaced. */
export function CertStatus({ c }: { c: any }) {
  if (c?.status === 'revoked') return <Chip label={c.replacedBy ? 'Replaced' : 'Revoked'} tint={TINT.red} />;
  return <Chip label="Valid" tint={TINT.green} />;
}

/** A round mark with an icon — a certificate's, a person's kind. */
export function Mark({ icon = 'ribbon', tint = TINT.amber, size = 40 }: { icon?: string; tint?: Tint; size?: number }) {
  return (
    <View style={[s.mark, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint.bg }]}>
      <Ionicons name={icon as any} size={Math.round(size * 0.48)} color={tint.fg} />
    </View>
  );
}

/**
 * The certificate face on a holder's card: ivory paper, a gold double rule,
 * the category's seal, the title and the date. A withdrawn one is greyed and
 * stamped — it stays listed for its holder, but it no longer verifies.
 */
export function CertFace({ c, onPress, compact }: { c: any; onPress?: () => void; compact?: boolean }) {
  const off = c?.status === 'revoked';
  const body = (
    <View style={[s.face, compact && s.faceCompact, off && s.faceOff]}>
      <View style={[s.faceRule, off && { borderColor: '#CBD5E1' }]}>
        <View style={[s.seal, off && { backgroundColor: '#E2E8F0', borderColor: '#CBD5E1' }]}>
          <Ionicons name={(CATEGORY_ICON[c?.category] || 'ribbon') as any} size={compact ? 16 : 20} color={off ? '#64748B' : '#92400E'} />
        </View>
        <Text style={[s.faceTitle, compact && { fontSize: 14 }, off && { color: '#64748B' }]} numberOfLines={2}>{c?.title || 'Certificate'}</Text>
        {!compact && c?.recipientName ? <Text style={[s.faceName, off && { color: '#64748B' }]} numberOfLines={1}>{c.recipientName}</Text> : null}
        <Text style={[s.faceDate, off && { color: '#94A3B8' }]}>{fmtDay(c?.issuedAt)}</Text>
      </View>
      {off ? <View style={s.stamp}><Text style={s.stampText}>{c.replacedBy ? 'REPLACED' : 'WITHDRAWN'}</Text></View> : null}
    </View>
  );
  if (!onPress || off) return body;
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={`Open ${c?.title || 'certificate'}`}>
      {body}
    </TouchableOpacity>
  );
}

/** A button: `solid` carries the screen's one main action; `danger` withdraws something. */
export function Btn({ label, icon, onPress, kind = 'light', busy, disabled, flex, wide }: {
  label: string; icon?: string; onPress: () => void; kind?: 'solid' | 'light' | 'danger' | 'dangerSolid' | 'ghost';
  busy?: boolean; disabled?: boolean; flex?: boolean; /** a row of its own in a wrapping footer */ wide?: boolean;
}) {
  const look = {
    solid: { bg: Colors.primary, fg: '#fff', bd: Colors.primary },
    light: { bg: Colors.surface, fg: Colors.text, bd: Colors.border },
    danger: { bg: '#FEF2F2', fg: '#B91C1C', bd: '#FECACA' },
    dangerSolid: { bg: '#DC2626', fg: '#fff', bd: '#DC2626' },
    ghost: { bg: 'transparent', fg: Colors.primary, bd: 'transparent' },
  }[kind];
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled || busy} activeOpacity={0.8} accessibilityRole="button"
      style={[s.btn, { backgroundColor: look.bg, borderColor: look.bd }, flex && { flex: 1 }, wide && { flexBasis: '100%' }, (disabled || busy) && { opacity: 0.5 }]}>
      {busy ? <ActivityIndicator size="small" color={look.fg} /> : icon ? <Ionicons name={icon as any} size={16} color={look.fg} /> : null}
      <Text style={[s.btnText, { color: look.fg }]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

/** A note in a tint: a warning, a fact, an all-clear. */
export function Note({ tint = TINT.amber, icon = 'alert-circle', children }: { tint?: Tint; icon?: string; children: React.ReactNode }) {
  return (
    <View style={[s.note, { backgroundColor: tint.bg, borderColor: `${tint.fg}33` }]}>
      <Ionicons name={icon as any} size={16} color={tint.fg} style={{ marginTop: 1 }} />
      <Text style={[s.noteText, { color: tint.fg }]}>{children}</Text>
    </View>
  );
}

/**
 * A bottom sheet with a fixed footer for its actions — FormModal has room for
 * one submit button, and a certificate has up to five things to do.
 */
export function Sheet({ visible, title, onClose, children, footer }: {
  visible: boolean; title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetRoot}>
        <View style={[s.sheet, { maxHeight: height - insets.top - 12, paddingBottom: (footer ? 10 : 18) + insets.bottom }]}>
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle} numberOfLines={2}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={s.sheetClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8}>
              <Ionicons name="close" size={20} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={s.sheetFoot}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A labelled block inside a sheet. */
export function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={s.block}>
      <Text style={s.blockTitle}>{title}</Text>
      {children}
    </View>
  );
}

/** Label — value, one per line. */
export function Fact({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <View style={s.fact}>
      <Text style={s.factLabel}>{label}</Text>
      {typeof value === 'string' || typeof value === 'number' || value == null
        ? <Text style={s.factValue} selectable>{value == null || value === '' ? '—' : String(value)}</Text>
        : value}
    </View>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, alignSelf: 'flex-start', maxWidth: '100%' },
  chipText: { fontSize: 11, fontWeight: '700' },
  mark: { alignItems: 'center', justifyContent: 'center' },
  face: { borderRadius: 14, backgroundColor: '#FFFBEB', padding: 6, borderWidth: 1, borderColor: '#F3D58A', overflow: 'hidden' },
  faceCompact: { padding: 4, borderRadius: 10 },
  faceOff: { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' },
  faceRule: { borderWidth: 2, borderColor: '#D4A017', borderRadius: 10, paddingVertical: 14, paddingHorizontal: 14, alignItems: 'center', gap: 6 },
  seal: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#FDE68A', borderWidth: 2, borderColor: '#F59E0B', alignItems: 'center', justifyContent: 'center' },
  faceTitle: { fontSize: 16, fontWeight: '800', color: '#78350F', textAlign: 'center', fontFamily: Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia, serif' }) },
  faceName: { fontSize: 13, fontWeight: '600', color: '#92400E', textAlign: 'center' },
  faceDate: { fontSize: 11.5, fontWeight: '600', color: '#A16207', letterSpacing: 0.3 },
  stamp: { position: 'absolute', top: '42%', alignSelf: 'center', paddingHorizontal: 10, paddingVertical: 3, borderWidth: 2, borderColor: '#DC2626', borderRadius: 6, transform: [{ rotate: '-12deg' }], backgroundColor: 'rgba(255,255,255,0.85)' },
  stampText: { fontSize: 12, fontWeight: '900', color: '#DC2626', letterSpacing: 1.5 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: 11, borderWidth: 1 },
  btnText: { fontSize: 13.5, fontWeight: '700' },
  note: { flexDirection: 'row', gap: 8, padding: 11, borderRadius: 12, borderWidth: 1, marginBottom: 10 },
  noteText: { flex: 1, fontSize: 12.5, lineHeight: 18, fontWeight: '500' },
  sheetRoot: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,10,40,0.45)' },
  sheet: { backgroundColor: Colors.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 16, paddingHorizontal: Spacing.md },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  sheetTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: Colors.text },
  sheetClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: Colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  sheetFoot: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.divider },
  block: { marginTop: 12, padding: 12, borderRadius: 14, backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.divider },
  blockTitle: { fontSize: 11, fontWeight: '800', color: Colors.textSecondary, letterSpacing: 0.8, marginBottom: 6, textTransform: 'uppercase' },
  fact: { paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  factLabel: { fontSize: 11.5, color: Colors.textSecondary, fontWeight: '600' },
  factValue: { marginTop: 2, fontSize: 14, color: Colors.text, fontWeight: '600' },
});
