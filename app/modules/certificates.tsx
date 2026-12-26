/**
 * Certificates on the phone (Dec 2026) — for the people they were issued to.
 *
 *   student / teacher   their own, every year, newest first
 *   parent              each child's, one child at a time (the app's one child choice)
 *
 * Tapping a certificate, or "Share PDF", hands the school's own PDF to the
 * share sheet — where a phone previews it, saves it to Files or prints it.
 * A certificate the school has withdrawn stays listed for its holder, marked,
 * without the file. GET /{student|teacher|parent}/certificates.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl, TouchableOpacity } from 'react-native';
import { Stack, Redirect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { myCertificates, myCertificatePdf } from '@/api/certificates.api';
import ModuleDisabled from '@/components/ModuleDisabled';
import { Empty, LoaderView, SearchBar, unwrap, MODULE_BLOCKED_CODES } from '@/components/ui/kit';
import { KidSwitch } from '@/components/results/parts';
import { useChildChoice, childIn } from '@/utils/childChoice';
import {
  CertFace, CategoryChip, Chip, Btn, TINT, CATEGORY_LABEL, pdfName, sharePdf,
} from '@/components/certificate/parts';

function CertCard({ c, role }: { c: any; role: string }) {
  const [busy, setBusy] = useState(false);
  const off = c.status === 'revoked';
  const share = async () => {
    setBusy(true);
    await sharePdf(() => myCertificatePdf(role, c._id), pdfName(c));
    setBusy(false);
  };
  return (
    <View style={s.card}>
      <CertFace c={c} onPress={share} />
      <View style={s.meta}>
        <View style={s.chips}>
          <CategoryChip category={c.category} />
          {off ? <Chip label={c.replacedBy ? 'Replaced' : 'Withdrawn'} tint={TINT.red} /> : null}
        </View>
        <Text style={s.no} numberOfLines={1}>No. {c.number}</Text>
      </View>
      {off ? (
        <Text style={s.off}>{c.replacedBy ? 'A corrected certificate replaced this one.' : 'The school has withdrawn this certificate. It no longer verifies.'}</Text>
      ) : (
        <View style={s.acts}>
          <Btn label="Share PDF" icon="share-outline" kind="solid" busy={busy} onPress={share} flex />
        </View>
      )}
    </View>
  );
}

/** The cards by the year they were issued in, with a search and a category filter once there are several. */
function CertList({ certs, role, emptyTitle, emptyText }: { certs: any[]; role: string; emptyTitle: string; emptyText: string }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const cats = useMemo(() => [...new Set(certs.map((c) => c.category).filter(Boolean))], [certs]);
  const needle = q.trim().toLowerCase();
  const shown = certs.filter((c) => (!category || c.category === category) && (!needle || `${c.title} ${c.number}`.toLowerCase().includes(needle)));
  const years = useMemo(() => {
    const m = new Map<number, any[]>();
    for (const c of shown) { const y = new Date(c.issuedAt).getFullYear(); if (!m.has(y)) m.set(y, []); m.get(y)!.push(c); }
    return [...m.entries()];
  }, [shown]);
  if (!certs.length) {
    return (
      <View style={s.none}>
        <Ionicons name="ribbon-outline" size={30} color="#D4A017" />
        <Text style={s.noneTitle}>{emptyTitle}</Text>
        <Text style={s.noneText}>{emptyText}</Text>
      </View>
    );
  }
  return (
    <>
      {certs.length > 4 ? (
        <View style={{ marginBottom: 6 }}>
          <SearchBar value={q} onChange={setQ} placeholder="Search title or number" />
          {cats.length > 1 ? (
            <View style={s.filterRow}>
              {cats.map((k) => {
                const on = category === k;
                return (
                  <TouchableOpacity key={k} onPress={() => setCategory(on ? '' : k)} style={[s.fchip, on && s.fchipOn]}
                    accessibilityRole="button" accessibilityState={{ selected: on }}>
                    <Text style={[s.fchipText, on && s.fchipTextOn]}>{CATEGORY_LABEL[k] || k}</Text>
                  </TouchableOpacity>
                );
              })}
              {q || category ? (
                <TouchableOpacity onPress={() => { setQ(''); setCategory(''); }} style={s.clear} accessibilityRole="button">
                  <Ionicons name="close" size={14} color={Colors.primary} /><Text style={s.clearText}>Clear</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
      {!shown.length ? <Empty icon="search-outline" text="Nothing matches — try another search or category." /> : years.map(([y, list]) => (
        <View key={y} style={{ marginTop: 8 }}>
          <Text style={s.year}>{y}</Text>
          {list.map((c) => <CertCard key={c._id} c={c} role={role} />)}
        </View>
      ))}
    </>
  );
}

export default function CertificatesScreen() {
  const { user } = useAuth();
  const role = user?.role === 'parent' ? 'parent' : user?.role === 'teacher' ? 'teacher' : 'student';
  const [d, setD] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState('');
  const [childId, setChildId] = useChildChoice();

  const load = useCallback(async () => {
    if (!user?.role || user.role === 'admin') return;
    try {
      const r = unwrap(await myCertificates(role));
      setD(Array.isArray(r) ? r : []);
      setError('');
    } catch (err: any) {
      if (MODULE_BLOCKED_CODES.includes(err?.data?.code)) setDisabled(true);
      else setError(err?.message || 'The certificates could not be loaded');
    } finally { setLoading(false); setRefreshing(false); }
  }, [user?.role, role]);
  useEffect(() => { load(); }, [load]);

  const families: any[] = role === 'parent' && Array.isArray(d) ? d : [];
  const kids = families.map((f) => f.child);
  const pick = childIn(kids, childId);
  const chosen = families.find((f) => String(f.child?._id) === pick) || null;

  // The office has its own screen (a notification can bring an admin here).
  if (user?.role === 'admin') return <Redirect href={"/modules/admin/certificates" as any} />;
  if (disabled) return (<><Stack.Screen options={{ title: 'Certificates' }} /><ModuleDisabled /></>);

  return (
    <>
      <Stack.Screen options={{ title: role === 'parent' ? 'Certificates' : 'My Certificates' }} />
      <ScrollView style={s.screen} contentContainerStyle={s.body} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={Colors.primary} />}>
        <Text style={s.lead}>
          {role === 'parent'
            ? 'Certificates the school has issued to your children.'
            : `Certificates the school has issued to you${role === 'teacher' ? ' — employment, experience, appreciation and more' : ''}.`}
          {' '}Each one carries a QR code anyone can scan to check it.
        </Text>
        {loading && !d ? <LoaderView /> : null}
        {!d && error ? (
          <View style={{ alignItems: 'center' }}>
            <Empty icon="cloud-offline-outline" text={error} />
            <Btn label="Try again" icon="refresh" onPress={() => { setLoading(true); load(); }} />
          </View>
        ) : null}

        {d && role !== 'parent' ? (
          <CertList certs={d} role={role} emptyTitle="No certificates yet" emptyText="When the school issues you a certificate, it appears here — with a notification — to open and share." />
        ) : null}

        {d && role === 'parent' ? (
          !families.length ? <Empty icon="people-outline" text="Your children appear here once the school links them to your account." /> : (
            <>
              <KidSwitch kids={kids} value={pick} onPick={setChildId} caption="WHOSE CERTIFICATES" />
              {chosen ? (
                <CertList key={chosen.child._id} certs={chosen.certificates || []} role="parent"
                  emptyTitle={`No certificates for ${String(chosen.child.name || '').split(' ')[0] || 'your child'} yet`}
                  emptyText="When the school issues one, it appears here to open and share." />
              ) : null}
            </>
          )
        ) : null}
      </ScrollView>
    </>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background },
  body: { padding: Spacing.md, paddingBottom: 110 },
  lead: { fontSize: 13, lineHeight: 19, color: Colors.textSecondary, marginBottom: Spacing.md },
  year: { fontSize: 15, fontWeight: '800', color: Colors.text, marginBottom: 8, marginTop: 4 },
  card: { padding: 12, borderRadius: 18, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginBottom: 12 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  no: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary, letterSpacing: 0.3, flexShrink: 0, maxWidth: '50%' },
  off: { marginTop: 8, fontSize: 12.5, color: '#B91C1C', lineHeight: 18 },
  acts: { flexDirection: 'row', gap: 8, marginTop: 10 },
  none: { alignItems: 'center', gap: 8, padding: 26, borderRadius: 20, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#F3D58A' },
  noneTitle: { fontSize: 16, fontWeight: '800', color: '#78350F', textAlign: 'center' },
  noneText: { fontSize: 13, color: '#92400E', textAlign: 'center', lineHeight: 19 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  fchip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 99, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface, justifyContent: 'center' },
  fchipOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  fchipText: { fontSize: 12.5, fontWeight: '600', color: Colors.text },
  fchipTextOn: { color: '#fff' },
  clear: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingHorizontal: 10 },
  clearText: { fontSize: 12.5, fontWeight: '700', color: Colors.primary },
});
