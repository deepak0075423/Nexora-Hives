import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  ScrollView, ActivityIndicator, Alert, Switch, Platform,
} from 'react-native';
import { TextInput } from '@/components/ui/TextInput';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing, Radius, Typography } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { useModules } from '@/hooks/useModules';
import * as adminApi     from '@/api/admin.api';
import * as teacherApi   from '@/api/teacher.api';
import * as superAdminApi from '@/api/superadmin.api';

// ── Types ─────────────────────────────────────────────────────────────────────

interface TargetOption { value: string; label: string; needsClass?: boolean; needsSection?: boolean; needsSchools?: boolean; }
interface ClassItem  { _id: string; classNumber: number; className?: string; sections: { _id: string; sectionName?: string }[] }
interface SchoolItem { _id: string; name: string; }
/** One of a teacher's own classes, and how they hold it (GET /teacher/sections). */
interface MySection  { _id: string; className?: string; sectionName?: string; roles?: string[]; subjects?: string[]; studentCount?: number }

// ── Target options per role ───────────────────────────────────────────────────

// Sending to students reaches their parents too (Nov 2026) — each parent reads
// it under that child's name — so "Section — Everyone" would be the same
// audience as "Section — Students" and is gone. The server still accepts it.
const ADMIN_TARGETS: TargetOption[] = [
  { value: 'all',              label: 'Everyone in School' },
  { value: 'all_teachers',     label: 'All Teachers' },
  { value: 'all_students',     label: 'All Students + their parents' },
  { value: 'all_parents',      label: 'All Parents' },
  { value: 'class_students',   label: 'Class — Students + parents', needsClass: true },
  { value: 'class_parents',    label: 'Class — Parents',   needsClass: true },
  { value: 'section_students', label: 'Section — Students + parents', needsClass: true, needsSection: true },
  { value: 'section_parents',  label: 'Section — Parents',  needsClass: true, needsSection: true },
];

// A teacher writes to the classes they are class teacher, vice class teacher or
// subject teacher of — each on its own, or all at once (Dec 2026). The server
// holds them to the same list.
const TEACHER_TARGETS: TargetOption[] = [
  { value: 'section_students', label: 'Students of a class I teach + their parents', needsSection: true },
  { value: 'section_parents',  label: 'Parents of students in a class I teach', needsSection: true },
];
const ALL_MINE = 'all-mine';
const TO_ALL_MINE: Record<string, string> = { section_students: 'my_sections_students', section_parents: 'my_sections_parents' };
const placeOf = (x: MySection) => `${x.className || 'Class'} — ${x.sectionName ?? ''}`;

const NO_CLASS = 'You are not class teacher, vice class teacher or subject teacher of any class yet, so there is nobody to send to.';

const SUPERADMIN_TARGETS: TargetOption[] = [
  { value: 'all_schools',     label: 'All School Admins' },
  { value: 'specific_school', label: 'Specific School(s)', needsSchools: true },
];

// ── Main Screen ───────────────────────────────────────────────────────────────

export default function SendNotificationScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { isAdmin } = useModules();
  const { as } = useLocalSearchParams<{ as?: string }>();
  const role = user?.role ?? 'student';
  // A teacher whose designation grants ADMIN on Notifications writes to the
  // whole school, exactly as the school admin does — they were held to their
  // own section here, though the server allowed the rest. That is the module's
  // admin side, so only the "Send Alert" tile under Module Admin opens it
  // (`?as=admin`); the send button on their own Alerts screen stays a
  // teacher's — their sections only (Nov 25 2026, the user's call; web does
  // the same with /admin/notifications vs /teacher/notifications).
  const side = role === 'teacher' && isAdmin('notification') && as === 'admin' ? 'admin' : role;

  // form state
  const [title, setTitle]     = useState('');
  const [body, setBody]       = useState('');
  const [targetType, setTargetType] = useState('');
  const [inApp, setInApp]     = useState(true);
  const [email, setEmail]     = useState(false);
  const [sending, setSending] = useState(false);

  // class/section (admin)
  const [classes, setClasses]       = useState<ClassItem[]>([]);
  const [classId, setClassId]       = useState('');
  const [sectionId, setSectionId]   = useState('');
  const [classesLoading, setClassesLoading] = useState(false);
  const [classesFailed, setClassesFailed]   = useState(false);

  // schools (super_admin)
  const [schools, setSchools]             = useState<SchoolItem[]>([]);
  const [targetSchools, setTargetSchools] = useState<string[]>([]);
  const [schoolsLoading, setSchoolsLoading] = useState(false);

  // a teacher's own classes; null until they are loaded
  const [mySections, setMySections]         = useState<MySection[] | null>(null);
  const [sectionsFailed, setSectionsFailed] = useState(false);

  // targets for current role
  const targets: TargetOption[] =
    side === 'admin'        ? ADMIN_TARGETS :
    side === 'teacher'      ? TEACHER_TARGETS :
    side === 'super-admin'  ? SUPERADMIN_TARGETS : [];

  const currentTarget = targets.find(t => t.value === targetType);

  // ── Load role-specific data on mount ──────────────────────────────────────

  useEffect(() => {
    if (side === 'admin') loadClasses();
    if (side === 'super-admin') loadSchools();
    if (side === 'teacher') loadMySections();
  }, [side]);

  const loadClasses = async () => {
    setClassesLoading(true); setClassesFailed(false);
    try {
      // The module's own class list: a teacher who runs Notifications is
      // refused the school-admin-only one.
      const res: any = await adminApi.getNotificationClasses();
      setClasses((res as any)?.data ?? res ?? []);
    } catch { setClassesFailed(true); }
    finally { setClassesLoading(false); }
  };

  const loadSchools = async () => {
    setSchoolsLoading(true);
    try {
      const res: any = await superAdminApi.getSchools();
      const list = (res as any)?.data?.data ?? (res as any)?.data?.schools ?? (res as any)?.data ?? res ?? [];
      setSchools(Array.isArray(list) ? list : []);
    } catch { /* empty */ }
    finally { setSchoolsLoading(false); }
  };

  const loadMySections = async () => {
    setSectionsFailed(false);
    try {
      const res: any = await teacherApi.getMySections();
      const list = (res as any)?.data ?? res;
      setMySections(Array.isArray(list) ? list : []);
    } catch { setSectionsFailed(true); }
  };

  // reset section when class changes
  useEffect(() => { setSectionId(''); }, [classId]);

  // reset class+section when target type changes (a teacher's class stays:
  // students or parents, it is the same class)
  useEffect(() => {
    setClassId(''); setTargetSchools([]);
    if (side !== 'teacher') setSectionId('');
  }, [targetType, side]);

  // ── Send ──────────────────────────────────────────────────────────────────

  const handleSend = async () => {
    if (!title.trim())    { Alert.alert('Required', 'Please enter a title.'); return; }
    if (!body.trim())     { Alert.alert('Required', 'Please enter a message body.'); return; }
    if (!targetType)      { Alert.alert('Required', 'Please select a recipient group.'); return; }
    if (!inApp && !email) { Alert.alert('Required', 'Select at least one channel (In-App or Email).'); return; }
    if (side === 'teacher' && mySections && !mySections.length) { Alert.alert('No class yet', NO_CLASS); return; }
    if (currentTarget?.needsClass && !classId)          { Alert.alert('Required', 'Please select a class.'); return; }
    if (currentTarget?.needsSection && !sectionId)      { Alert.alert('Required', side === 'teacher' ? 'Please select a class.' : 'Please select a section.'); return; }
    if (currentTarget?.needsSchools && targetSchools.length === 0) { Alert.alert('Required', 'Please select at least one school.'); return; }

    const payload: Record<string, any> = {
      title: title.trim(),
      body: body.trim(),
      targetType,
      channels: { inApp, email },
    };

    if (side === 'teacher') {
      // All at once carries no list: the server works out which classes are theirs.
      if (sectionId === ALL_MINE) payload.targetType = TO_ALL_MINE[targetType];
      else payload.sectionId = sectionId;
    } else {
      if (currentTarget?.needsClass)   payload.classId   = classId;
      if (currentTarget?.needsSection) payload.sectionId = sectionId;
      if (currentTarget?.needsSchools) payload.targetSchools = targetSchools;
    }

    setSending(true);
    try {
      const res: any =
        side === 'admin'   ? await adminApi.sendNotification(payload) :
        side === 'teacher' ? await teacherApi.sendNotification(payload) :
                             await superAdminApi.sendNotification(payload);

      const n = res?.data?.recipientCount;
      Alert.alert('Sent!', n ? `Sent to ${n} recipient${n === 1 ? '' : 's'}.` : 'Notification delivered successfully.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (err: any) {
      Alert.alert('Failed', err?.message ?? 'Could not send notification.');
    } finally {
      setSending(false);
    }
  };

  // ── Helpers ───────────────────────────────────────────────────────────────

  const selectedClass = classes.find(c => c._id === classId);
  const sections = selectedClass?.sections ?? [];
  // A teacher's choices: every class of theirs, and all of them when there are two or more.
  const mine = mySections ?? [];
  const myOptions = [
    ...(mine.length > 1 ? [{ value: ALL_MINE, label: 'All my classes', sub: mine.map(placeOf).join(', ') }] : []),
    ...mine.map((x) => ({
      value: x._id,
      label: placeOf(x),
      sub: [
        (x.roles ?? []).join(' + '),
        (x.subjects ?? []).join(', '),
        x.studentCount != null ? `${x.studentCount} student${x.studentCount === 1 ? '' : 's'}` : '',
      ].filter(Boolean).join(' · '),
    })),
  ];

  const toggleSchool = (id: string) =>
    setTargetSchools(prev => prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      <Stack.Screen options={{ title: 'Send Notification' }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: Colors.background }}
        contentContainerStyle={{ padding: Spacing.md, paddingBottom: 120 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >

        {/* Title */}
        <SectionLabel label="Title" required />
        <TextInput
          style={s.input}
          value={title}
          onChangeText={setTitle}
          placeholder="Notification title"
          placeholderTextColor={Colors.textLight}
          maxLength={100}
        />

        {/* Body */}
        <SectionLabel label="Message" required />
        <TextInput
          style={[s.input, s.textarea]}
          value={body}
          onChangeText={setBody}
          placeholder="Write your message here..."
          placeholderTextColor={Colors.textLight}
          multiline
          numberOfLines={4}
          textAlignVertical="top"
          maxLength={1000}
        />
        <Text style={s.charCount}>{body.length}/1000</Text>

        {/* Target type */}
        <SectionLabel label="Send To" required />
        <View style={s.optionGroup}>
          {targets.map((t) => (
            <TouchableOpacity
              key={t.value}
              style={[s.option, targetType === t.value && s.optionActive]}
              onPress={() => setTargetType(t.value)}
              activeOpacity={0.75}
            >
              <View style={[s.optionRadio, targetType === t.value && s.optionRadioActive]}>
                {targetType === t.value && <View style={s.optionRadioInner} />}
              </View>
              <Text style={[s.optionLabel, targetType === t.value && s.optionLabelActive]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Teacher: which of their classes */}
        {side === 'teacher' && currentTarget?.needsSection && (
          <>
            <SectionLabel label="Select Class" required />
            {sectionsFailed ? (
              <TouchableOpacity style={s.infoBox} onPress={loadMySections} activeOpacity={0.75}>
                <Ionicons name="refresh" size={16} color={Colors.info} />
                <Text style={s.infoText}>Your classes could not be loaded. Tap to try again.</Text>
              </TouchableOpacity>
            ) : !mySections ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ marginBottom: 12 }} />
            ) : !mine.length ? (
              <View style={s.infoBox}>
                <Ionicons name="information-circle" size={16} color={Colors.info} />
                <Text style={s.infoText}>{NO_CLASS}</Text>
              </View>
            ) : (
              <View style={s.optionGroup}>
                {myOptions.map((o) => {
                  const on = sectionId === o.value;
                  return (
                    <TouchableOpacity key={o.value} style={[s.option, on && s.optionActive]}
                      onPress={() => setSectionId(o.value)} activeOpacity={0.75}
                      accessibilityRole="radio" accessibilityState={{ checked: on }}>
                      <View style={[s.optionRadio, on && s.optionRadioActive]}>
                        {on && <View style={s.optionRadioInner} />}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[s.optionLabel, s.optionLabelStacked, on && s.optionLabelActive]}>{o.label}</Text>
                        {!!o.sub && <Text style={s.optionSub}>{o.sub}</Text>}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </>
        )}

        {/* Admin: Class selector */}
        {side === 'admin' && currentTarget?.needsClass && (
          <>
            <SectionLabel label="Select Class" required />
            {classesLoading ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ marginBottom: 12 }} />
            ) : classesFailed ? (
              <TouchableOpacity style={s.infoBox} onPress={loadClasses} activeOpacity={0.75}>
                <Ionicons name="refresh" size={16} color={Colors.info} />
                <Text style={s.infoText}>The classes could not be loaded. Tap to try again.</Text>
              </TouchableOpacity>
            ) : !classes.length ? (
              <Text style={s.noData}>There are no classes in this academic year yet.</Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chipScroll}>
                {classes.map((c) => (
                  <TouchableOpacity
                    key={c._id}
                    style={[s.chip, classId === c._id && s.chipActive]}
                    onPress={() => setClassId(c._id)}
                  >
                    <Text style={[s.chipText, classId === c._id && s.chipTextActive]}>
                      {c.className || `Class ${c.classNumber}`}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </>
        )}

        {/* Admin: Section selector */}
        {side === 'admin' && currentTarget?.needsSection && classId !== '' && (
          <>
            <SectionLabel label="Select Section" required />
            {sections.length === 0 ? (
              <Text style={s.noData}>No sections found for this class.</Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chipScroll}>
                {sections.map((sec) => (
                  <TouchableOpacity
                    key={sec._id}
                    style={[s.chip, sectionId === sec._id && s.chipActive]}
                    onPress={() => setSectionId(sec._id)}
                  >
                    <Text style={[s.chipText, sectionId === sec._id && s.chipTextActive]}>
                      {sec.sectionName}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </>
        )}

        {/* Super admin: Schools multi-select */}
        {side === 'super-admin' && currentTarget?.needsSchools && (
          <>
            <SectionLabel label="Select Schools" required />
            {schoolsLoading ? (
              <ActivityIndicator size="small" color={Colors.primary} style={{ marginBottom: 12 }} />
            ) : schools.length === 0 ? (
              <Text style={s.noData}>No schools found.</Text>
            ) : (
              <View style={s.schoolList}>
                {schools.map((sc) => {
                  const checked = targetSchools.includes(sc._id);
                  return (
                    <TouchableOpacity
                      key={sc._id}
                      style={[s.schoolItem, checked && s.schoolItemActive]}
                      onPress={() => toggleSchool(sc._id)}
                      activeOpacity={0.75}
                    >
                      <View style={[s.checkbox, checked && s.checkboxActive]}>
                        {checked && <Ionicons name="checkmark" size={12} color="#fff" />}
                      </View>
                      <Text style={[s.schoolName, checked && s.schoolNameActive]} numberOfLines={1}>{sc.name}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
            {targetSchools.length > 0 && (
              <Text style={s.selectedCount}>{targetSchools.length} school(s) selected</Text>
            )}
          </>
        )}

        {/* Channels */}
        <SectionLabel label="Delivery Channels" required />
        <View style={s.channelRow}>
          <View style={s.channelItem}>
            <View style={s.channelLeft}>
              <View style={[s.channelIcon, { backgroundColor: Colors.infoLight }]}>
                <Ionicons name="phone-portrait" size={16} color={Colors.info} />
              </View>
              <View>
                <Text style={s.channelLabel}>In-App</Text>
                <Text style={s.channelSub}>Push notification in the app</Text>
              </View>
            </View>
            <Switch
              value={inApp}
              onValueChange={setInApp}
              trackColor={{ false: Colors.border, true: Colors.primary + '60' }}
              thumbColor={inApp ? Colors.primary : Colors.textLight}
            />
          </View>
          <View style={[s.channelItem, { borderTopWidth: 1, borderTopColor: Colors.divider }]}>
            <View style={s.channelLeft}>
              <View style={[s.channelIcon, { backgroundColor: Colors.warningLight }]}>
                <Ionicons name="mail" size={16} color={Colors.warning} />
              </View>
              <View>
                <Text style={s.channelLabel}>Email</Text>
                <Text style={s.channelSub}>Send to registered email address</Text>
              </View>
            </View>
            <Switch
              value={email}
              onValueChange={setEmail}
              trackColor={{ false: Colors.border, true: Colors.primary + '60' }}
              thumbColor={email ? Colors.primary : Colors.textLight}
            />
          </View>
        </View>

      </ScrollView>

      {/* Send button — fixed at bottom */}
      <View style={s.footer}>
        <TouchableOpacity style={s.sendBtn} onPress={handleSend} disabled={sending} activeOpacity={0.85}>
          {sending ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <>
              <Ionicons name="paper-plane" size={18} color="#fff" />
              <Text style={s.sendBtnText}>Send Notification</Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    </>
  );
}

// ── SectionLabel ──────────────────────────────────────────────────────────────

function SectionLabel({ label, required }: { label: string; required?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, marginTop: 4 }}>
      <Text style={sl.label}>{label}</Text>
      {required && <Text style={sl.req}> *</Text>}
    </View>
  );
}

const sl = StyleSheet.create({
  label: { ...Typography.label, color: Colors.textSecondary },
  req:   { fontSize: 13, color: Colors.danger, fontWeight: '700' },
});

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  input: {
    backgroundColor: Colors.surface, borderRadius: Radius.md,
    borderWidth: 1.5, borderColor: Colors.border,
    paddingHorizontal: Spacing.md, paddingVertical: 12,
    ...Typography.body, color: Colors.text,
    marginBottom: Spacing.md,
  },
  textarea: { minHeight: 100, paddingTop: 12 },
  charCount: { fontSize: 10, color: Colors.textLight, textAlign: 'right', marginTop: -12, marginBottom: Spacing.md },

  optionGroup: {
    backgroundColor: Colors.surface, borderRadius: Radius.lg,
    borderWidth: 1, borderColor: Colors.border, overflow: 'hidden',
    marginBottom: Spacing.md,
  },
  option: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 13,
    paddingHorizontal: Spacing.md, borderBottomWidth: 1, borderBottomColor: Colors.divider,
  },
  optionActive: { backgroundColor: '#EEF2FF' },
  optionRadio: {
    width: 20, height: 20, borderRadius: 10,
    borderWidth: 2, borderColor: Colors.border,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  optionRadioActive: { borderColor: Colors.primary },
  optionRadioInner: { width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.primary },
  optionLabel: { flex: 1, fontSize: 14, color: Colors.text },
  optionLabelActive: { fontWeight: '600', color: Colors.primary },
  // Above its own second line the label takes its own height, not the row's.
  optionLabelStacked: { flex: 0 },
  optionSub: { fontSize: 11, color: Colors.textSecondary, marginTop: 2 },

  infoBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: Colors.infoLight, borderRadius: Radius.md,
    padding: Spacing.sm, marginBottom: Spacing.md,
  },
  infoText: { flex: 1, fontSize: 12, color: Colors.info },

  chipScroll: { marginBottom: Spacing.md },
  chip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: Radius.full,
    backgroundColor: Colors.surface, borderWidth: 1.5, borderColor: Colors.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 13, fontWeight: '500', color: Colors.textSecondary },
  chipTextActive: { color: '#fff', fontWeight: '600' },

  schoolList: {
    backgroundColor: Colors.surface, borderRadius: Radius.lg,
    borderWidth: 1, borderColor: Colors.border, overflow: 'hidden',
    marginBottom: 6,
  },
  schoolItem: {
    flexDirection: 'row', alignItems: 'center', paddingVertical: 12,
    paddingHorizontal: Spacing.md, borderBottomWidth: 1, borderBottomColor: Colors.divider,
  },
  schoolItemActive: { backgroundColor: '#EEF2FF' },
  checkbox: {
    width: 20, height: 20, borderRadius: 5,
    borderWidth: 2, borderColor: Colors.border,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  checkboxActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  schoolName: { flex: 1, fontSize: 14, color: Colors.text },
  schoolNameActive: { fontWeight: '600', color: Colors.primary },
  selectedCount: { fontSize: 11, color: Colors.primary, fontWeight: '500', marginBottom: Spacing.md },

  channelRow: {
    backgroundColor: Colors.surface, borderRadius: Radius.lg,
    borderWidth: 1, borderColor: Colors.border, overflow: 'hidden',
    marginBottom: Spacing.md,
  },
  channelItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: Spacing.md },
  channelLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  channelIcon: { width: 36, height: 36, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  channelLabel: { fontSize: 14, fontWeight: '600', color: Colors.text },
  channelSub: { fontSize: 11, color: Colors.textSecondary, marginTop: 2 },

  noData: { fontSize: 13, color: Colors.textSecondary, marginBottom: Spacing.md, fontStyle: 'italic' },

  footer: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    padding: Spacing.md, backgroundColor: Colors.surface,
    borderTopWidth: 1, borderTopColor: Colors.border,
  },
  sendBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: Colors.primary, borderRadius: Radius.md, paddingVertical: 14,
  },
  sendBtnText: { fontSize: 15, fontWeight: '700', color: '#fff' },
});
