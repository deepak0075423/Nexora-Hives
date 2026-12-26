/**
 * One issued certificate, for the office (Dec 2026) — the phone's counterpart
 * of the web register's drawer. Who it is for, what it says, where it stands
 * (valid, revoked, replaced), the template version it was made from, its
 * public check address and its history; and what can be done: share the PDF,
 * revoke it (a reason is needed — it stops verifying), reinstate it, or
 * reissue it from the template's latest version (the old one is revoked as
 * replaced). The confirmation takes the sheet's place rather than opening a
 * second modal over it, which a phone does not show reliably.
 * GET /admin/certificates/issued/:id and its revoke / reinstate / reissue.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { Colors } from '@/constants/theme';
import { TextInput } from '@/components/ui/TextInput';
import { LoaderView, unwrap } from '@/components/ui/kit';
import { certOne, certPdf, revokeCert, reinstateCert, reissueCert } from '@/api/certificates.api';
import {
  Sheet, Block, Fact, Btn, Note, Mark, CertStatus, CategoryChip, TINT, KIND,
  fmtDay, fmtStamp, whoLine, actionLabel, pdfName, sharePdf, errText, say,
} from './parts';

/** The built-in typed-in fields' names (services/certificate/design.js). */
const GIVEN: Record<string, string> = {
  'certificate.description': 'Description', 'certificate.event': 'Event / programme', 'certificate.position': 'Position / award',
  'certificate.eventDate': 'Event date', 'certificate.remarks': 'Remarks',
};
const givenLabel = (key: string) => GIVEN[key]
  || key.replace(/^(certificate|custom)\./, '').replace(/([A-Z])/g, ' $1').replace(/^./, (x) => x.toUpperCase());

const REASONS = ['Issued by mistake', 'Wrong details', 'Duplicate', 'Withdrawn by the school'];

const COPY: Record<string, { title: string; icon: string; tint: typeof TINT.red; button: string; kind: 'dangerSolid' | 'solid'; lead: string }> = {
  revoke: { title: 'Revoke this certificate?', icon: 'ban', tint: TINT.red, button: 'Revoke', kind: 'dangerSolid',
    lead: 'It stops verifying at once: its QR code and check page will say it was revoked, and its holder can no longer download it. It stays in the register.' },
  reinstate: { title: 'Reinstate this certificate?', icon: 'checkmark-circle', tint: TINT.green, button: 'Reinstate', kind: 'solid',
    lead: 'It verifies again and its holder can download it again.' },
  reissue: { title: 'Reissue this certificate?', icon: 'refresh', tint: TINT.indigo, button: 'Reissue', kind: 'solid',
    lead: 'A new certificate is made from the template’s latest published version, with the same typed-in details and today’s date, under a new number. This one is revoked as replaced.' },
};

export default function CertSheet({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
  const [shown, setShown] = useState<string | null>(id);
  const [c, setC] = useState<any>(null);
  const [error, setError] = useState('');
  const [act, setAct] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => { setShown(id); }, [id]);
  const load = useCallback(async (which: string) => {
    setError('');
    try { setC(unwrap(await certOne(which))); } catch (err: any) { setC(null); setError(errText(err, 'It could not be loaded')); }
  }, []);
  useEffect(() => { setC(null); setAct(null); setReason(''); if (shown) load(shown); }, [shown, load]);

  const run = async () => {
    if (!c || !act) return;
    if (act === 'revoke' && !reason.trim()) { say('Give the reason for revoking it'); return; }
    setBusy(true);
    try {
      const res: any = act === 'revoke' ? await revokeCert(c._id, reason.trim()) : act === 'reinstate' ? await reinstateCert(c._id) : await reissueCert(c._id);
      const out = unwrap(res);
      say(res?.message || 'Done');
      onChanged?.();
      setAct(null); setReason('');
      // A reissue opens the new certificate; anything else shows this one as it now stands.
      if (act === 'reissue' && out?._id) setShown(String(out._id)); else load(c._id);
    } catch (err: any) { say('That did not work', errText(err)); }
    setBusy(false);
  };

  const share = async () => {
    if (!c) return;
    setSharing(true);
    if (await sharePdf(() => certPdf(c._id), pdfName(c))) onChanged?.();
    setSharing(false);
  };
  const copyLink = async () => {
    try { await Clipboard.setStringAsync(c.verifyUrl); say('Check link copied'); } catch { say('The link could not be copied'); }
  };

  if (!id) return null;
  const k = KIND[c?.recipientKind] || KIND.student;
  const copy = act ? COPY[act] : null;

  // The confirmation, in the sheet's place.
  if (c && copy) {
    return (
      <Sheet visible title={copy.title} onClose={() => { setAct(null); setReason(''); }}
        footer={<>
          <Btn label="Cancel" kind="light" onPress={() => { setAct(null); setReason(''); }} flex />
          <Btn label={copy.button} kind={copy.kind} busy={busy} onPress={run} flex />
        </>}>
        <View style={s.subject}>
          <Mark icon={copy.icon} tint={copy.tint} size={44} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.subjectName} numberOfLines={1}>{c.recipientName}</Text>
            <Text style={s.subjectLine} numberOfLines={2}>{c.number} · {c.title}</Text>
          </View>
        </View>
        <Text style={s.lead}>{copy.lead}</Text>
        {act === 'revoke' ? (
          <View style={{ marginTop: 12 }}>
            <Text style={s.label}>Reason <Text style={{ color: Colors.danger }}>*</Text></Text>
            <View style={s.reasons}>
              {REASONS.map((r) => (
                <TouchableOpacity key={r} onPress={() => setReason(r)} style={[s.reason, reason === r && s.reasonOn]}
                  accessibilityRole="button" accessibilityState={{ selected: reason === r }}>
                  <Text style={[s.reasonText, reason === r && { color: '#fff' }]}>{r}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput style={s.area} value={reason} onChangeText={setReason} placeholder="Why is it being withdrawn?"
              placeholderTextColor={Colors.textLight} multiline maxLength={300} text="any" />
          </View>
        ) : null}
      </Sheet>
    );
  }

  return (
    <Sheet visible title={c?.title || 'Certificate'} onClose={onClose}
      footer={c ? <>
        {c.can?.revoke ? <Btn label="Revoke" icon="ban" kind="danger" onPress={() => setAct('revoke')} flex /> : null}
        {c.can?.reinstate ? <Btn label="Reinstate" icon="checkmark-circle" onPress={() => setAct('reinstate')} flex /> : null}
        {c.can?.reissue ? <Btn label="Reissue" icon="refresh" onPress={() => setAct('reissue')} flex /> : null}
        <Btn label="Share PDF" icon="share-outline" kind="solid" busy={sharing} onPress={share} wide />
      </> : undefined}>
      {!c && !error ? <LoaderView /> : null}
      {!c && error ? <Note tint={TINT.red} icon="alert-circle">{error}</Note> : null}
      {c ? (
        <>
          <View style={s.head}>
            <Mark icon="ribbon" tint={c.status === 'revoked' ? TINT.red : TINT[k.tone]} size={46} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.headNo}>{c.number} · {fmtDay(c.issuedAt)}</Text>
              <View style={s.tags}><CertStatus c={c} /><CategoryChip category={c.category} /></View>
            </View>
          </View>
          {c.status === 'revoked' ? (
            <Note tint={TINT.red} icon="ban">
              {c.replacedByCert ? `Replaced by ${c.replacedByCert.number}. ` : 'Revoked. '}
              {c.revokeReason && !c.replacedByCert ? `${c.revokeReason}. ` : ''}It no longer verifies{c.revokedByName ? ` — ${c.revokedByName}, ${fmtStamp(c.revokedAt)}` : ''}.
            </Note>
          ) : null}
          {c.replacedByCert ? <Btn label={`Open ${c.replacedByCert.number}`} icon="arrow-forward" kind="ghost" onPress={() => setShown(c.replacedByCert._id)} /> : null}
          {c.replacesCert ? (
            <>
              <Note tint={TINT.slate} icon="refresh">Reissued in place of {c.replacesCert.number}.</Note>
              <Btn label={`Open ${c.replacesCert.number}`} icon="arrow-forward" kind="ghost" onPress={() => setShown(c.replacesCert._id)} />
            </>
          ) : null}

          <Block title="Issued to">
            <Fact label="Name" value={c.recipientName} />
            <Fact label="Who" value={whoLine(c)} />
          </Block>
          <Block title="Certificate">
            <Fact label="Number" value={c.number} />
            <Fact label="Template" value={`${c.templateName || '—'} · version ${c.versionNumber}${c.templateVersionNow && c.templateVersionNow !== c.versionNumber ? ` (now v${c.templateVersionNow})` : ''}`} />
            <Fact label="Issued" value={`${fmtStamp(c.issuedAt)}${c.issuedByName ? ` · ${c.issuedByName}` : ''}`} />
            <Fact label="Downloads" value={String(c.downloads || 0)} />
            {Object.entries(c.given || {}).filter(([, v]) => v).map(([key, v]) => <Fact key={key} label={givenLabel(key)} value={String(v)} />)}
          </Block>
          {c.verifyUrl ? (
            <Block title="Public check">
              <View style={s.verify}>
                <Ionicons name="qr-code-outline" size={18} color={Colors.primary} />
                {/* An address is one long word: let it break anywhere rather than push past the edge. */}
                <Text style={[s.verifyText, Platform.OS === 'web' && ({ wordBreak: 'break-all' } as any)]} selectable>{c.verifyUrl}</Text>
              </View>
              <TouchableOpacity onPress={copyLink} style={s.copy} accessibilityRole="button" accessibilityLabel="Copy the check link">
                <Ionicons name="copy-outline" size={15} color={Colors.primary} /><Text style={s.copyText}>Copy link</Text>
              </TouchableOpacity>
            </Block>
          ) : null}
          {c.trail?.length ? (
            <Block title="History">
              {c.trail.map((t: any, i: number) => (
                <View key={t._id || i} style={s.event}>
                  <View style={[s.dot, t.action === 'revoked' && { backgroundColor: '#FEE2E2' }]}>
                    <Ionicons name={(t.action === 'revoked' ? 'ban' : t.action === 'reissued' ? 'refresh' : t.action === 'reinstated' ? 'checkmark-circle' : t.action === 'downloaded' ? 'download' : 'ribbon') as any}
                      size={12} color={t.action === 'revoked' ? '#B91C1C' : Colors.primary} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={s.eventTitle}>{actionLabel(t.action)}</Text>
                    {t.detail ? <Text style={s.eventDetail}>{t.detail}</Text> : null}
                    <Text style={s.eventWhen}>{fmtStamp(t.createdAt)}{t.byName ? ` · ${t.byName}` : ''}</Text>
                  </View>
                </View>
              ))}
            </Block>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  headNo: { fontSize: 13, fontWeight: '700', color: Colors.textSecondary },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  subject: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, backgroundColor: Colors.surfaceAlt },
  subjectName: { fontSize: 15, fontWeight: '800', color: Colors.text },
  subjectLine: { marginTop: 2, fontSize: 12.5, color: Colors.textSecondary },
  lead: { marginTop: 12, fontSize: 13.5, lineHeight: 20, color: Colors.text },
  label: { fontSize: 12.5, fontWeight: '700', color: Colors.text, marginBottom: 8 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  reason: { minHeight: 36, paddingHorizontal: 12, borderRadius: 99, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface, justifyContent: 'center' },
  reasonOn: { backgroundColor: '#B91C1C', borderColor: '#B91C1C' },
  reasonText: { fontSize: 12.5, fontWeight: '600', color: Colors.text },
  area: { minHeight: 76, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, padding: 10, fontSize: 14, color: Colors.text, textAlignVertical: 'top', backgroundColor: Colors.surface },
  verify: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  verifyText: { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 18, color: Colors.text },
  copy: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, minHeight: 40, marginTop: 8, paddingHorizontal: 12, borderRadius: 9, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  copyText: { fontSize: 12.5, fontWeight: '700', color: Colors.primary },
  event: { flexDirection: 'row', gap: 10, paddingVertical: 7 },
  dot: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#E0E7FF', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  eventTitle: { fontSize: 13, fontWeight: '700', color: Colors.text },
  eventDetail: { marginTop: 1, fontSize: 12.5, color: Colors.textSecondary },
  eventWhen: { marginTop: 2, fontSize: 11.5, color: Colors.textLight },
});
