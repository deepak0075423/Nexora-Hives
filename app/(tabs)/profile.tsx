import React, { useState, useCallback } from 'react';
import {
  View, Text, ScrollView, StyleSheet, TouchableOpacity,
  ActivityIndicator, Alert, RefreshControl, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, router as appRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { Colors, Spacing, Radius, Typography } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { logout } from '@/api/auth.api';
import { getProfile } from '@/api/profile.api';
import { FormModal } from '@/components/ui/kit';
import { useModules } from '@/hooks/useModules';
import { unsentCount } from '@/offline';
import { experienceText } from '@/utils/validators';

interface ProfileData {
  user: { name: string; email: string; phone?: string; role: string; profileImage?: string };
  profile: Record<string, any> | null;
  // A student's parents, by name (Dec 2026) — from the linked parent record.
  family?: { father?: string; mother?: string; guardian?: string; guardianRelation?: string };
}

const ROLE_LABELS: Record<string, string> = {
  student: 'Student', teacher: 'Teacher', parent: 'Parent',
  admin: 'Administrator', school_admin: 'Administrator', 'super-admin': 'Super Admin',
};

const ROLE_COLORS: Record<string, string> = {
  student: '#0284C7', teacher: '#16A34A', parent: '#DB2777',
  admin: '#7C3AED', 'super-admin': '#DC2626',
};

function fmtDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function InfoItem({ icon, label, value }: { icon: string; label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <View style={ii.row}>
      <View style={ii.iconWrap}>
        <Ionicons name={icon as any} size={15} color={Colors.primary} />
      </View>
      <View style={ii.body}>
        <Text style={ii.label}>{label}</Text>
        <Text style={ii.value}>{value}</Text>
      </View>
    </View>
  );
}

function Block({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View style={bl.wrap}>
      {title && <Text style={bl.title}>{title}</Text>}
      <View style={bl.card}>{children}</View>
    </View>
  );
}

function MenuItem({
  icon, label, onPress, danger, last,
}: { icon: string; label: string; onPress: () => void; danger?: boolean; last?: boolean }) {
  return (
    <TouchableOpacity
      style={[mi.row, !last && mi.border]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <View style={[mi.iconWrap, danger && mi.iconDanger]}>
        <Ionicons name={icon as any} size={17} color={danger ? Colors.danger : Colors.primary} />
      </View>
      <Text style={[mi.label, danger && mi.labelDanger]}>{label}</Text>
      <Ionicons name="chevron-forward" size={15} color={danger ? Colors.danger : Colors.textLight} />
    </TouchableOpacity>
  );
}

function RoleInfoBlock({ role, p }: { role: string; p: Record<string, any> }) {
  if (role === 'teacher') return (
    <>
      <InfoItem icon="briefcase-outline"    label="Designation"   value={p.designation} />
      <InfoItem icon="business-outline"     label="Department"    value={p.department} />
      <InfoItem icon="card-outline"         label="Employee ID"   value={p.employeeId} />
      <InfoItem icon="school-outline"       label="Qualification" value={p.qualification} />
      <InfoItem icon="time-outline"         label="Experience"    value={experienceText(p.experience)} />
      <InfoItem icon="person-outline"       label="Gender"        value={p.gender} />
      <InfoItem icon="calendar-outline"     label="Date of Birth" value={fmtDate(p.dob)} />
    </>
  );
  if (role === 'student') return (
    <>
      <InfoItem icon="document-text-outline" label="Admission No."  value={p.admissionNumber} />
      <InfoItem icon="list-outline"          label="Roll Number"    value={p.rollNumber} />
      <InfoItem icon="water-outline"         label="Blood Group"    value={p.bloodGroup} />
      <InfoItem icon="person-outline"        label="Gender"         value={p.gender} />
      <InfoItem icon="calendar-outline"      label="Date of Birth"  value={fmtDate(p.dob)} />
      <InfoItem icon="location-outline"      label="Address"        value={p.address} />
    </>
  );
  if (role === 'parent') return (
    <>
      <InfoItem icon="heart-outline"   label="Relationship"       value={p.relationship} />
      <InfoItem icon="call-outline"    label="Emergency Contact"  value={p.emergencyContact} />
      <InfoItem icon="person-outline"  label="Father Occupation"  value={p.fatherOccupation} />
      <InfoItem icon="person-outline"  label="Mother Occupation"  value={p.motherOccupation} />
    </>
  );
  return null;
}

export default function ProfileScreen() {
  const { user, signOut, accounts, switchAccount, switchPost, addAccount, reload } = useAuth();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // A student or a parent asks their school, in the app's own Chat, when the
  // school runs it (Dec 2026 — the web's "Need Help?" does the same).
  const { modules } = useModules();
  const asksSchool = (user?.role === 'student' || user?.role === 'parent') && modules?.chat === true;

  const [data, setData]         = useState<ProfileData | null>(null);
  const [loading, setLoading]   = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showSwitch, setShowSwitch] = useState(false);
  // The schools / roles THIS sign-in holds — a different thing from the
  // separate logins saved on the device above.
  const posts = user?.accounts || [];
  // Every post in the same role — a parent with children at two schools — is a
  // choice of school only, and is named that way. A mix of roles is both.
  const oneRole     = new Set(posts.map(p => p.role)).size === 1;
  const switchLabel = oneRole ? 'Switch School' : 'Switch School or Role';
  const [showPosts, setShowPosts] = useState(false);
  const [switchingPost, setSwitchingPost] = useState('');
  const [switching, setSwitching] = useState('');

  const fetchData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res: any = await getProfile();
      // axios interceptor already unwraps res.data, so res = { success, data: { user, profile } }
      setData(res.data ?? null);
    } catch { /* keep stale */ } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Re-fetch every time this tab comes into focus (catches edits from edit-profile).
  // The session is refreshed too: it carries the schools this sign-in can switch
  // to, and a post switched off since sign-in must drop out of that list.
  useFocusEffect(useCallback(() => { fetchData(); reload().catch(() => {}); }, [fetchData]));

  const onRefresh = () => { setRefreshing(true); fetchData(true); };

  // Core logout logic — shared by web and native paths
  const performLogout = useCallback(async () => {
    try { await logout(); } catch { /* ignore network errors on sign-out */ }
    await signOut();
    router.replace('/(auth)/login' as any);
  }, [signOut, router]);

  // Alert.alert uses window.confirm on web which can silently fail in some browsers.
  // On web skip the dialog and sign out directly; on native show a confirmation.
  const handleLogout = useCallback(async () => {
    if (Platform.OS === 'web') {
      performLogout();
      return;
    }
    // Changes saved offline that the server has not had yet: said before
    // signing out, not after. They are not lost either way.
    const unsent = user?._id ? await unsentCount(user._id).catch(() => 0) : 0;
    Alert.alert(
      'Sign Out',
      unsent
        ? `${unsent} change${unsent === 1 ? '' : 's'} you saved offline ${unsent === 1 ? 'has' : 'have'} not been sent yet. ${unsent === 1 ? 'It stays' : 'They stay'} on this device and ${unsent === 1 ? 'is' : 'are'} sent when you sign in again.\n\nSign out anyway?`
        : 'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Out', style: 'destructive', onPress: performLogout },
      ],
    );
  }, [performLogout, user?._id]);

  const role     = user?.role ?? '';
  const initials = (data?.user?.name ?? user?.name ?? 'U')
    .split(' ').map((n: string) => n[0]).slice(0, 2).join('').toUpperCase();
  const roleColor = ROLE_COLORS[role] ?? Colors.primary;
  const phone    = data?.user?.phone;

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
      >
        {/* ── Hero Block ─────────────────────────────────────────── */}
        <View style={s.hero}>
          <View style={[s.avatarRing, { borderColor: roleColor + '60' }]}>
            <View style={s.avatar}>
              {loading
                ? <ActivityIndicator color="#fff" />
                : <Text style={s.avatarText}>{initials}</Text>
              }
            </View>
          </View>
          <Text style={s.heroName}>{data?.user?.name ?? user?.name ?? '—'}</Text>
          <View style={[s.rolePill, { backgroundColor: roleColor + '20', borderColor: roleColor + '40' }]}>
            <Text style={[s.rolePillText, { color: roleColor }]}>
              {ROLE_LABELS[role] ?? role}
            </Text>
          </View>
          {user?.school?.name && (posts.length > 1 ? (
            // More than one school behind this sign-in: the school line is
            // itself the way to change it.
            <TouchableOpacity style={s.schoolSwitch} onPress={() => setShowPosts(true)} activeOpacity={0.8}>
              <Ionicons name="business-outline" size={13} color="#fff" />
              <Text style={s.schoolSwitchText} numberOfLines={1}>{user.school.name}</Text>
              <View style={s.schoolSwitchChip}>
                <Ionicons name="swap-horizontal" size={12} color={Colors.primary} />
                <Text style={s.schoolSwitchChipText}>Switch</Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View style={s.schoolRow}>
              <Ionicons name="business-outline" size={13} color="rgba(255,255,255,0.7)" />
              <Text style={s.schoolName}>{user.school.name}</Text>
            </View>
          ))}
        </View>

        <View style={s.body}>

          {/* ── School Block ───────────────────────────────────────── */}
          {/* Only for a sign-in that really holds more than one school or role. */}
          {posts.length > 1 && (
            <Block title={oneRole ? 'School' : 'School & Role'}>
              <InfoItem
                icon="business-outline"
                label={role === 'parent' ? 'Viewing information from' : 'Working in'}
                value={user?.school?.name}
              />
              <MenuItem icon="swap-horizontal-outline" label={switchLabel} onPress={() => setShowPosts(true)} last />
            </Block>
          )}

          {/* ── Contact Block ──────────────────────────────────────── */}
          <Block title="Contact">
            <InfoItem icon="call-outline"  label="Phone" value={phone || (loading ? 'Loading…' : 'Not set')} />
            <InfoItem icon="mail-outline"  label="Email" value={data?.user?.email ?? user?.email} />
          </Block>

          {/* ── Role Details Block ─────────────────────────────────── */}
          {data?.profile && (
            <Block title={role === 'teacher' ? 'Professional' : role === 'student' ? 'Academic' : role === 'parent' ? 'Family' : undefined}>
              <RoleInfoBlock role={role} p={data.profile} />
            </Block>
          )}

          {/* ── A student's parents (Dec 2026, the user's QA list) ───── */}
          {role === 'student' && data && (
            <Block title="Parents">
              <InfoItem icon="person-outline" label="Father's Name" value={data.family?.father || 'Not recorded'} />
              <InfoItem icon="person-outline" label="Mother's Name" value={data.family?.mother || 'Not recorded'} />
              {data.family?.guardian ? (
                <InfoItem icon="person-outline"
                  label={data.family.guardianRelation ? `Guardian (${data.family.guardianRelation})` : 'Guardian'}
                  value={data.family.guardian} />
              ) : null}
            </Block>
          )}

          {/* ── Account Block ──────────────────────────────────────── */}
          <Block title="Account">
            <MenuItem icon="create-outline"       label="Edit Profile"    onPress={() => router.push('/modules/edit-profile' as any)} />
            <MenuItem icon="lock-closed-outline"  label="Change Password" onPress={() => router.push('/modules/change-password' as any)} />
            <MenuItem icon="people-circle-outline" label="Switch Account" onPress={() => setShowSwitch(true)} />
            <MenuItem icon="keypad-outline"       label="App Lock"        onPress={() => router.push('/modules/app-lock' as any)} />
            <MenuItem icon="cloud-done-outline"   label="Offline & Sync"  onPress={() => router.push('/modules/sync' as any)} />
            <MenuItem icon="notifications-outline" label="Notifications"  onPress={() => router.push('/modules/alerts' as any)} last />
          </Block>

          {/* ── App Block ──────────────────────────────────────────── */}
          <Block title="App">
            <MenuItem
              icon="help-circle-outline"
              label="Help & Support"
              onPress={() => (asksSchool
                ? router.push('/modules/chat' as any)
                : Alert.alert('Help & Support', 'For assistance, contact us at:\nsupport@aksharum.com'))}
            />
            <MenuItem
              icon="information-circle-outline"
              label="About"
              onPress={() => Alert.alert('Aksharum', 'Version 1.0.0\n\nA complete school management solution.\n\n© 2026 Aksharum')}
              last
            />
          </Block>

          {/* ── Sign Out ───────────────────────────────────────────── */}
          <TouchableOpacity style={s.signOutBtn} onPress={handleLogout} activeOpacity={0.85}>
            <Ionicons name="log-out-outline" size={18} color={Colors.danger} />
            <Text style={s.signOutText}>Sign Out</Text>
          </TouchableOpacity>

          <Text style={s.version}>Aksharum v1.0.0</Text>
          <View style={{ height: 40 }} />
        </View>
      </ScrollView>

      {/* ── Switch school / role sheet ───────────────────────────── */}
      {/* One password, several posts: a teacher at two schools, a parent with
          children at two, a teacher who is also a parent. Switching here keeps
          the session — it asks the server for one on the other post. */}
      <FormModal visible={showPosts} title={switchLabel} onClose={() => setShowPosts(false)}>
        {posts.map(post => (
          <TouchableOpacity
            key={post.id}
            style={sw.row}
            disabled={!!post.current || !!switchingPost}
            onPress={async () => {
              setSwitchingPost(post.id);
              try {
                await switchPost(post.id);
                // The whole signed-in tree has just been remounted for the new
                // school (SessionScope in app/_layout), so this screen is gone —
                // land on the new school's Home, where its data is.
                appRouter.replace('/(tabs)' as any);
              } catch (err: any) {
                Alert.alert('Could not switch', err?.message || 'Please try again.');
                setSwitchingPost('');
              }
            }}
            activeOpacity={0.7}
          >
            <View style={[sw.avatar, post.current && { backgroundColor: Colors.success }]}>
              <Ionicons name={post.school ? 'business' : 'person'} size={17} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={sw.name} numberOfLines={2}>{post.school?.name || 'Platform'}</Text>
              <Text style={sw.meta} numberOfLines={1}>
                {post.current
                  ? (oneRole ? 'Viewing now' : `${String(post.role).replace('_', ' ')} · viewing now`)
                  : (oneRole ? 'Switch to this school' : String(post.role).replace('_', ' '))}
              </Text>
            </View>
            {switchingPost === post.id
              ? <ActivityIndicator size="small" color={Colors.primary} />
              : post.current
                ? <Ionicons name="checkmark" size={17} color={Colors.success} />
                : <Ionicons name="chevron-forward" size={17} color={Colors.textLight} />}
          </TouchableOpacity>
        ))}
      </FormModal>

      {/* ── Switch Account sheet ─────────────────────────────────── */}
      <FormModal visible={showSwitch} title="Switch Account" onClose={() => setShowSwitch(false)}>
        {accounts.map(acc => {
          const isMe = acc._id === user?._id;
          return (
            <TouchableOpacity
              key={acc._id}
              style={sw.row}
              disabled={isMe || !!switching}
              onPress={async () => {
                setSwitching(acc._id);
                const ok = await switchAccount(acc._id);
                setSwitching('');
                setShowSwitch(false);
                if (ok === 'offline') Alert.alert('You are offline', 'Switching account needs a connection. Nothing was changed — try again when you are back online.');
                else if (!ok) Alert.alert('Session expired', 'That account needs to sign in again with its password.');
              }}
              activeOpacity={0.7}
            >
              <View style={[sw.avatar, isMe && { backgroundColor: Colors.success }]}>
                <Text style={sw.avatarText}>{acc.name?.[0]?.toUpperCase() ?? '?'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={sw.name}>{acc.name}{isMe ? ' (current)' : ''}</Text>
                <Text style={sw.meta} numberOfLines={1}>
                  {acc.email} · {acc.role.replace('-', ' ')}{acc.schoolName ? ` · ${acc.schoolName}` : ''}
                </Text>
              </View>
              {switching === acc._id
                ? <ActivityIndicator size="small" color={Colors.primary} />
                : !isMe && <Ionicons name="swap-horizontal" size={17} color={Colors.accent} />}
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          style={sw.row}
          onPress={async () => { setShowSwitch(false); await addAccount(); }}
          activeOpacity={0.7}
        >
          <View style={[sw.avatar, { backgroundColor: Colors.accent }]}>
            <Ionicons name="add" size={20} color="#fff" />
          </View>
          <Text style={[sw.name, { flex: 1 }]}>Add another account</Text>
        </TouchableOpacity>
      </FormModal>
    </View>
  );
}

const sw = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: Colors.divider,
  },
  avatar: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { fontSize: 16, fontWeight: '700', color: '#fff' },
  name: { ...Typography.label, color: Colors.text },
  meta: { fontSize: 11, color: Colors.textSecondary, marginTop: 1 },
});

const ii = StyleSheet.create({
  row:      { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: Colors.divider },
  iconWrap: { width: 30, height: 30, borderRadius: 8, backgroundColor: Colors.surfaceAlt, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  body:     { flex: 1 },
  label:    { ...Typography.caption, color: Colors.textSecondary, marginBottom: 2 },
  value:    { ...Typography.label, color: Colors.text },
});

const bl = StyleSheet.create({
  wrap:  { marginBottom: Spacing.md },
  title: { ...Typography.bodySmall, color: Colors.textSecondary, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6, paddingHorizontal: 2 },
  card:  { backgroundColor: Colors.surface, borderRadius: Radius.xl, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: Spacing.md, overflow: 'hidden' },
});

const mi = StyleSheet.create({
  row:       { flexDirection: 'row', alignItems: 'center', paddingVertical: 13 },
  border:    { borderBottomWidth: 1, borderBottomColor: Colors.divider },
  iconWrap:  { width: 32, height: 32, borderRadius: 9, backgroundColor: Colors.surfaceAlt, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  iconDanger:{ backgroundColor: Colors.dangerLight },
  label:     { flex: 1, ...Typography.label, color: Colors.text },
  labelDanger: { color: Colors.danger },
});

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.background },

  hero: {
    backgroundColor: Colors.primary,
    alignItems: 'center',
    paddingTop: Spacing.xl,
    paddingBottom: Spacing.xl + Spacing.lg,
    paddingHorizontal: Spacing.lg,
  },
  avatarRing: {
    width: 100, height: 100, borderRadius: 50,
    borderWidth: 3, alignItems: 'center', justifyContent: 'center',
    marginBottom: Spacing.md,
  },
  avatar: {
    width: 90, height: 90, borderRadius: 45,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText:   { fontSize: 32, fontWeight: '800', color: '#fff' },
  heroName:     { ...Typography.h3, color: '#fff', marginBottom: Spacing.sm, textAlign: 'center' },
  rolePill:     { paddingHorizontal: 14, paddingVertical: 4, borderRadius: Radius.full, borderWidth: 1, marginBottom: 8 },
  rolePillText: { ...Typography.label, fontWeight: '600' },
  schoolRow:    { flexDirection: 'row', alignItems: 'center', gap: 4 },
  schoolName:   { ...Typography.bodySmall, color: 'rgba(255,255,255,0.7)' },
  schoolSwitch: {
    flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '90%',
    paddingVertical: 6, paddingLeft: 12, paddingRight: 6, borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  schoolSwitchText: { ...Typography.bodySmall, color: '#fff', flexShrink: 1 },
  schoolSwitchChip: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingVertical: 3, paddingHorizontal: 8, borderRadius: 999, backgroundColor: '#fff',
  },
  schoolSwitchChipText: { fontSize: 11, fontWeight: '700', color: Colors.primary },

  body:         { padding: Spacing.md, marginTop: -Spacing.lg, borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl, backgroundColor: Colors.background },

  signOutBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: Colors.dangerLight, borderRadius: Radius.md,
    paddingVertical: 14, marginBottom: Spacing.md,
    borderWidth: 1, borderColor: Colors.danger + '30',
  },
  signOutText: { ...Typography.label, color: Colors.danger, fontWeight: '700' },
  version:     { textAlign: 'center', ...Typography.caption, color: Colors.textLight },
});
