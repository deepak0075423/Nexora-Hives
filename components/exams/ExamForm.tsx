import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { Colors, Spacing, Radius } from '@/constants/theme';
import { unwrap, FormModal, Input, Select } from '@/components/ui/kit';
import { examApi, ExamSide } from './examApi';
import { plural } from './parts';

/**
 * Create or edit an exam's details — for a teacher or the school office.
 *
 * Who sits it comes first, then the subject (Nov 30 2026, as on the web):
 * the Subject list is General Aptitude plus the subjects EVERY chosen section
 * has (each section's `subjectIds` in the meta).
 *
 * A teacher's form offers only what the server will accept
 * (services/examPermissions.js): any subject in a section they are class
 * teacher or vice class teacher of, and only the subjects they teach elsewhere;
 * a section that would leave nothing to set with those already chosen is
 * greyed out. The meta says so with `restricted`; the school office's meta is
 * not restricted, and every section of the year is open to it.
 */

const err = (e: any) => e?.data?.message ?? e?.message ?? 'Something went wrong';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const blank = () => ({
  title: '', subjectId: '', sectionIds: [] as string[], examDate: today(), startTime: '10:00',
  duration: '60', totalQuestions: '10', totalMarks: '10', maxViolations: '3',
});

const fromExam = (e: any) => ({
  title: e.title ?? '',
  subjectId: String(e.subject?._id ?? e.subject ?? ''),
  sectionIds: (e.sections ?? []).map((x: any) => String(x?._id ?? x)),
  examDate: e.examDate ? new Date(e.examDate).toISOString().slice(0, 10) : today(),
  startTime: e.startTime ?? '10:00',
  duration: String(e.duration ?? 60),
  totalQuestions: String(e.totalQuestions ?? 10),
  totalMarks: String(e.totalMarks ?? 10),
  maxViolations: String(e.maxViolations ?? 3),
});

export default function ExamForm({ visible, side, exam, onClose, onSaved }: {
  visible: boolean; side: ExamSide; exam?: any; onClose: () => void; onSaved: (id: string) => void;
}) {
  const xapi = examApi(side);
  const [meta, setMeta] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [f, setF] = useState(blank());
  const editing = !!exam?._id;

  useEffect(() => {
    if (!visible) return;
    setF(editing ? fromExam(exam) : blank());
    xapi.meta().then((r) => setMeta(unwrap(r))).catch((e) => Alert.alert('Could not load classes', err(e)));
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const restricted = !!meta?.restricted;
  const classes: any[] = meta?.classes ?? [];
  const subjects: any[] = meta?.subjects ?? [];
  const byId = useMemo(() => new Map<string, any>(classes.flatMap((c) => c.sections.map((x: any) => [String(x._id), x]))), [meta]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (id: string) => subjects.find((x) => String(x._id) === String(id))?.subjectName;

  /** General Aptitude (when allowed) and the subjects these sections all have. */
  const optionsFor = (ids: string[]) => {
    const secs = ids.map((id) => byId.get(String(id))).filter(Boolean);
    if (!secs.length) return { any: false, general: false, list: [] as any[] };
    // Only a class or vice class teacher may set a General exam; the office always may.
    const general = !restricted || secs.every((x: any) => x.general);
    let common: string[] | null = null;
    for (const x of secs) {
      const has = new Set<string>((x.subjectIds ?? []).map(String));
      common = common === null ? [...has] : common.filter((id) => has.has(id));
    }
    const list = subjects.filter((x) => (common ?? []).includes(String(x._id)));
    return { any: general || list.length > 0, general, list };
  };
  const opts = optionsFor(f.sectionIds);
  const canAdd = (id: string) => !restricted || f.sectionIds.includes(id) || optionsFor([...f.sectionIds, id]).any;

  // A teacher editing an exam that also reaches sections they don't lead or
  // teach changes its details only: who sits it and its subject stay as set.
  const locked = restricted && editing && !!meta && f.sectionIds.some((id) => !byId.has(id));

  // The subject stays only while every chosen section has it; otherwise it
  // goes back to General Aptitude (or the first subject left) — and says so.
  const [note, setNote] = useState('');
  useEffect(() => { if (visible) setNote(''); }, [visible]);
  useEffect(() => {
    if (!meta || locked || !f.sectionIds.length) return;
    const ok = f.subjectId ? opts.list.some((x) => String(x._id) === f.subjectId) : opts.general;
    if (ok) return;
    const next = opts.general ? '' : String(opts.list[0]?._id ?? '');
    if (next === f.subjectId) return;
    if (f.subjectId) setNote(`${nameOf(f.subjectId) ?? 'That subject'} is not a subject of every chosen section, so the subject is now ${next ? nameOf(next) : 'General Aptitude'}.`);
    setF((x) => ({ ...x, subjectId: next }));
  }, [f.sectionIds, meta, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => {
    if (!canAdd(id)) return;
    setF((x) => ({ ...x, sectionIds: x.sectionIds.includes(id) ? x.sectionIds.filter(s => s !== id) : [...x.sectionIds, id] }));
  };

  const reach = classes.flatMap(c => c.sections).filter((x: any) => f.sectionIds.includes(String(x._id)));
  const problems: string[] = [];
  if (!f.title.trim()) problems.push('Give the exam a title');
  if (!locked && !f.sectionIds.length) problems.push('Choose at least one section');
  else if (!locked && !opts.any) problems.push('These sections share no subject you can set an exam in');
  else if (!locked && !f.subjectId && !opts.general) problems.push('Choose a subject — General Aptitude is only for sections you are class teacher or vice class teacher of');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.examDate)) problems.push('Date must be YYYY-MM-DD');
  if (!/^\d{1,2}:\d{2}$/.test(f.startTime)) problems.push('Start time must be HH:MM');
  if (!(Number(f.duration) >= 1)) problems.push('Duration must be at least 1 minute');
  if (!(Number(f.totalQuestions) >= 1)) problems.push('Total questions must be at least 1');
  if (!(Number(f.totalMarks) >= 1)) problems.push('Total marks must be at least 1');
  if (String(f.maxViolations).trim() !== '' && !(Number.isInteger(Number(f.maxViolations)) && Number(f.maxViolations) >= 0 && Number(f.maxViolations) <= 20)) problems.push('Allowed app switches must be 0 to 20');

  const submit = async () => {
    if (problems.length) { Alert.alert('Check the form', problems[0]); return; }
    setSaving(true);
    const body = {
      title: f.title.trim(),
      // Locked: who sits it and the subject are not this teacher's to change.
      ...(locked ? {} : { subjectId: f.subjectId || null, sectionIds: f.sectionIds }),
      examDate: f.examDate, startTime: f.startTime,
      duration: Number(f.duration), totalQuestions: Number(f.totalQuestions), totalMarks: Number(f.totalMarks),
      // 0 is a setting (no switching at all) — `Number(x) || 3` saved it as 3.
      maxViolations: String(f.maxViolations).trim() === '' ? 3 : Number(f.maxViolations),
    };
    try {
      const saved = unwrap(editing ? await xapi.update(exam._id, body) : await xapi.create(body));
      onSaved(String(saved?._id ?? exam?._id));
    } catch (e: any) {
      // The server refuses a subject or a section this person may not set.
      Alert.alert(editing ? 'Not saved' : 'Cannot create this exam', err(e));
    } finally { setSaving(false); }
  };

  return (
    <FormModal
      visible={visible}
      title={editing ? 'Edit exam' : 'Create exam'}
      onClose={onClose}
      onSubmit={submit}
      submitting={saving}
      submitLabel={editing ? 'Save changes' : 'Create draft'}
    >
      <Input label="Title" value={f.title} onChange={(v) => setF(x => ({ ...x, title: v }))} placeholder="e.g. Logical Reasoning Assessment" />
      <Text style={s.fieldLabel}>
        Who sits it{reach.length ? ` · ${plural(reach.length, 'section')} · ${plural(reach.reduce((n: number, x: any) => n + (x.students ?? 0), 0), 'student')}` : ''}
      </Text>
      {locked ? (
        <>
          <Text style={s.locked}>
            {(exam.sections ?? []).map((x: any) => `${x.className ? `${x.className} – ` : ''}${x.sectionName ?? ''}`).filter(Boolean).join(', ') || 'Its sections'}
          </Text>
          <Text style={s.hint}>
            This exam also reaches sections you are not class teacher, vice class teacher or a subject teacher of, so who sits it and its subject stay as they are — the school admin can change them.
          </Text>
        </>
      ) : null}
      {!locked && classes.length > 0 && <Text style={s.hint}>Tap sections to include them. The number on each is its student count.</Text>}
      {locked ? null : meta && classes.length === 0 ? (
        <Text style={s.hint}>
          {restricted
            ? 'You are not a class teacher, vice class teacher or subject teacher of any section this year, so you cannot set exams. Ask your school admin to assign you.'
            : 'There are no active sections in the current academic year.'}
        </Text>
      ) : classes.map((c) => (
        <View key={c._id} style={s.pickRow}>
          <Text style={s.pickClass}>{c.className}</Text>
          <View style={s.pickSecs}>
            {c.sections.map((sec: any) => {
              const on = f.sectionIds.includes(String(sec._id));
              const blocked = !canAdd(String(sec._id));
              return (
                <TouchableOpacity
                  key={sec._id}
                  style={[s.pickSec, on && s.pickSecOn, blocked && s.pickSecOff]}
                  disabled={blocked}
                  onPress={() => toggle(String(sec._id))}
                >
                  <Text style={[s.pickSecText, on && { color: Colors.primary, fontWeight: '700' }]}>{sec.sectionName}</Text>
                  <Text style={s.pickSecSub}>{sec.students}</Text>
                  {sec.role && sec.role !== 'subject_teacher' && <Text style={s.pickRole}>{sec.role === 'class_teacher' ? 'CT' : 'VCT'}</Text>}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ))}

      {locked ? (
        <Input label="Subject" value={exam.subjectName ?? exam.subject?.subjectName ?? 'General Aptitude (no subject)'} onChange={() => {}} editable={false} />
      ) : (
        <Select
          label="Subject"
          value={f.subjectId}
          onChange={(v) => { setNote(''); setF(x => ({ ...x, subjectId: v })); }}
          placeholder={!f.sectionIds.length ? 'Choose who sits it first' : opts.any ? 'Choose a subject' : 'No subject to set'}
          options={f.sectionIds.length ? [
            ...(opts.general ? [{ label: 'General Aptitude (no subject)', value: '' }] : []),
            ...opts.list.map(x => ({ label: x.subjectName, value: String(x._id) })),
          ] : []}
        />
      )}
      {!locked && (
        <Text style={s.hint}>
          {!f.sectionIds.length
            ? 'Pick the sections first — the subjects they share appear here.'
            : !opts.list.length
              ? (opts.general
                ? `${f.sectionIds.length === 1 ? 'This section has' : 'These sections share'} no subject${restricted ? ' you can set' : ''}, so only a General Aptitude exam can be set.`
                : 'These sections share no subject you can set — choose sections where you teach the same subject.')
              : `${plural(opts.list.length, 'subject')} ${f.sectionIds.length === 1 ? 'of this section' : 'common to the chosen sections'}${restricted ? ' that you can set' : ''}${opts.general ? ', or General Aptitude' : ''}.`}
        </Text>
      )}
      {!!note && <Text style={s.note}>{note}</Text>}
      {(locked || opts.any) && f.sectionIds.length > 0 && (
        <Text style={s.hint}>
          {f.subjectId
            ? `Managed by the school admin, the class teachers and vice class teachers of these sections, and their ${nameOf(f.subjectId) ?? exam?.subjectName ?? 'subject'} teachers.`
            : 'Managed by the school admin and the class teachers and vice class teachers of these sections.'}
        </Text>
      )}

      <Input text="date" label="Date (YYYY-MM-DD)" value={f.examDate} onChange={(v) => setF(x => ({ ...x, examDate: v }))} placeholder="2026-09-25" />
      <Input text="time" label="Start time (HH:MM, 24-hour)" value={f.startTime} onChange={(v) => setF(x => ({ ...x, startTime: v }))} placeholder="10:00" />
      <Input text="digits" label="Duration (minutes)" value={f.duration} onChange={(v) => setF(x => ({ ...x, duration: v }))} keyboardType="numeric" />
      <Input text="digits" label="Total questions" value={f.totalQuestions} onChange={(v) => setF(x => ({ ...x, totalQuestions: v }))} keyboardType="numeric" />
      <Input text="digits" label="Total marks" value={f.totalMarks} onChange={(v) => setF(x => ({ ...x, totalMarks: v }))} keyboardType="numeric" />
      <Input text="digits" label="Allowed app switches before auto-submit (0 = first switch submits)" value={f.maxViolations} onChange={(v) => setF(x => ({ ...x, maxViolations: v }))} keyboardType="numeric" />
      <Text style={s.hint}>
        To publish, the exam needs exactly {plural(Number(f.totalQuestions) || 0, 'question')} whose marks add up to {Number(f.totalMarks) || 0}.
      </Text>
    </FormModal>
  );
}

const s = StyleSheet.create({
  fieldLabel: { fontSize: 12, fontWeight: '600', color: Colors.textSecondary, marginTop: Spacing.sm, marginBottom: 6 },
  hint: { fontSize: 11, color: Colors.textSecondary, lineHeight: 16, marginBottom: Spacing.sm },
  pickRow: { marginBottom: 10 },
  pickClass: { fontSize: 12, fontWeight: '700', color: Colors.text, marginBottom: 6 },
  pickSecs: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pickSec: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: Radius.full, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  pickSecOn: { borderColor: Colors.primary, backgroundColor: '#EDE9FE' },
  pickSecOff: { opacity: 0.4 },
  pickSecText: { fontSize: 12, fontWeight: '600', color: Colors.text },
  pickSecSub: { fontSize: 10, color: Colors.textLight },
  locked: { fontSize: 13, fontWeight: '600', color: Colors.text, padding: 10, borderRadius: Radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: Colors.border, marginBottom: 6 },
  note: { fontSize: 11, color: '#92400E', backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: Radius.md, padding: 8, lineHeight: 16, marginBottom: Spacing.sm },
  pickRole: { fontSize: 9, fontWeight: '800', color: '#4338CA', backgroundColor: '#E0E7FF', paddingHorizontal: 4, paddingVertical: 1, borderRadius: 4 },
});
