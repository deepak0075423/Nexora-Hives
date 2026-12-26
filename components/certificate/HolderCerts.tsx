/**
 * A person's certificates, inside the office's student and teacher details on
 * the phone (Dec 2026): the latest three, and the way to issue one to them or
 * see them all in the register. Shown only while the school has certificates
 * on and the reader runs them — anything else (the module off, no access)
 * simply leaves the section out. GET /admin/certificates/holders/:userId.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';
import { Colors } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { useModules } from '@/hooks/useModules';
import { unwrap } from '@/components/ui/kit';
import { holderCerts } from '@/api/certificates.api';
import { Btn, CertStatus, Mark, TINT, fmtDay, plural } from './parts';

export default function HolderCerts({ userId, name, kind, onLeave }: {
  userId?: string; name?: string; kind: 'student' | 'employee'; onLeave?: () => void;
}) {
  const { user } = useAuth();
  const { ready, isEnabled, isAdmin } = useModules();
  const runs = ready && isEnabled('certificate') && (user?.role === 'admin' || isAdmin('certificate'));
  const [rows, setRows] = useState<any[] | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    setRows(null); setHidden(false);
    if (!runs || !userId) return;
    let live = true;
    holderCerts(userId).then((r) => { if (live) setRows(unwrap(r) || []); }).catch(() => { if (live) setHidden(true); });
    return () => { live = false; };
  }, [runs, userId]);

  if (!runs || !userId || hidden) return null;
  const go = (path: string) => { onLeave?.(); setTimeout(() => router.push(path as any), 0); };
  const list = rows || [];
  return (
    <View style={s.wrap}>
      <Text style={s.title}>Certificates</Text>
      {!rows ? <Text style={s.quiet}>Loading…</Text> : !list.length ? (
        <Text style={s.quiet}>None issued yet.</Text>
      ) : (
        <>
          {list.slice(0, 3).map((c) => (
            <TouchableOpacity key={c._id} style={s.row} onPress={() => go(`/modules/admin/certificates?tab=register&open=${c._id}`)} accessibilityRole="button">
              <Mark icon="ribbon" tint={c.status === 'revoked' ? TINT.red : TINT.amber} size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.name} numberOfLines={1}>{c.title}</Text>
                <Text style={s.line} numberOfLines={1}>{c.number} · {fmtDay(c.issuedAt)}</Text>
              </View>
              <CertStatus c={c} />
            </TouchableOpacity>
          ))}
          {list.length > 3 ? <Text style={s.quiet}>and {plural(list.length - 3, 'more')}</Text> : null}
        </>
      )}
      <View style={s.acts}>
        <Btn label="Issue a certificate" icon="ribbon" onPress={() => go(`/modules/admin/certificates?tab=issue&for=${kind}&person=${userId}`)} wide />
        {list.length ? <Btn label="See all in the register" icon="list" kind="ghost" onPress={() => go(`/modules/admin/certificates?tab=register&q=${encodeURIComponent(name || '')}`)} wide /> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 14, padding: 12, borderRadius: 14, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#F3D58A' },
  title: { fontSize: 12, fontWeight: '800', color: '#92400E', letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 6 },
  quiet: { fontSize: 13, color: Colors.textSecondary, paddingVertical: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, minHeight: 48 },
  name: { fontSize: 13.5, fontWeight: '700', color: Colors.text },
  line: { marginTop: 1, fontSize: 12, color: Colors.textSecondary },
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
});
