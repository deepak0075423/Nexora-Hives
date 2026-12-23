/**
 * Teacher → Attendance → Mark Students, on the phone.
 *
 * One register at a time: a section on a day — and, in a subject-wise school,
 * one subject. Marks are edited in place and saved together, and only the rows
 * that changed are sent: the old phone screen sent every student, with anyone
 * left unmarked as "absent", which told those families their child was absent.
 *
 * Dec 23 2026 (as on the web): a student is marked Present or Absent — no
 * Late / Half-Day, no remarks, no copying the last register (it could mark a
 * student present or absent who was not); one date control (the calendar)
 * with Clear Filters back to today instead of day arrows and a Today button.
 * Any teacher can take a section's register during its first period (those
 * sections come after the teacher's own); each mark shows who saved it and
 * when. An older late / half-day mark still shows, counts as attended, and is
 * only replaced when the teacher picks P or A.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity} from 'react-native';
import { TextInput } from '@/components/ui/TextInput';
import { Ionicons } from '@expo/vector-icons';
import * as teacherApi from '@/api/teacher.api';
import {
  MUTE, TEXT, LINE, MARKS, statusOf, Card, Tiles, Tile, Chips, Btn, Callout, Blank, Loading, Avatar,
  MonthGrid, MonthNav, Legend, StatusPill, addMonths, fmtDay, longDay, monthLabel, todayKey, plural, errText, fmtStamp, fmtClock,
  useHeldHeight,
} from '../parts';

const unwrap = (res: any) => res?.data ?? res;
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '0%');
const SHORT: Record<string, string> = { present: 'Present', absent: 'Absent' };
/** Where a mark counts: absent, not marked, or attended (an older late / half-day mark too). */
const bucket = (st?: string | null) => (st === 'absent' ? 'absent' : st ? 'present' : 'unmarked');
const windowOf = (fp: any) => (fp?.start ? `${fmtClock(fp.start)} – ${fmtClock(fp.end)}` : '');
/** "9:05 AM" on the register's own day, "22 Dec, 9:05 AM" on another. */
const markedWhen = (iso: string | undefined, day: string) => {
  if (!iso) return '';
  const st = fmtStamp(iso);
  const d = new Date(iso);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return key === day ? st.split(', ').pop() : st.replace(/ \d{4},/, ',');
};

export default function MarkTab({ initialSection = '', initialDate = '', refreshKey, onBlocked, flash }: {
  initialSection?: string; initialDate?: string; refreshKey: number; onBlocked: (e: any) => boolean;
  flash: { good: (t: string) => void; bad: (t: string) => void };
}) {
  const today = todayKey();
  const [section, setSection] = useState(initialSection);
  const [subject, setSubject] = useState('');
  const [date, setDate] = useState(/^\d{4}-\d{2}-\d{2}$/.test(initialDate) && initialDate <= today ? initialDate : today);
  const [reg, setReg] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const held = useHeldHeight(!!query.trim());
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const [showCal, setShowCal] = useState(false);
  const [calMonth, setCalMonth] = useState(today.slice(0, 7));
  const [cal, setCal] = useState<any>(null);
  const [recent, setRecent] = useState<any[]>([]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    teacherApi.getAttendance({ section: section || undefined, subject: subject || undefined, date })
      .then((res: any) => {
        if (!live) return;
        const d = unwrap(res);
        setReg(d);
        if (d?.refused) flash.bad(d.refused);
        if (d?.section?._id && String(d.section._id) !== section) setSection(String(d.section._id));
        if (d?.subject?._id && String(d.subject._id) !== subject) setSubject(String(d.subject._id));
      })
      .catch((e) => { if (live && !onBlocked(e)) flash.bad(errText(e)); })
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [section, subject, date, version, refreshKey]);

  // A different register starts clean.
  useEffect(() => { setMarks({}); }, [section, subject, date]);
  useEffect(() => { setCalMonth(date.slice(0, 7)); }, [date]);

  useEffect(() => {
    if (!section || !showCal) return undefined;
    let live = true;
    teacherApi.getAttendanceCalendar({ section, subject: subject || undefined, month: calMonth })
      .then((res: any) => live && setCal(unwrap(res))).catch(() => live && setCal(null));
    return () => { live = false; };
  }, [section, subject, calMonth, showCal, version, refreshKey]);

  useEffect(() => {
    teacherApi.getRecentRegisters({ limit: 3 }).then((res: any) => {
      const d = unwrap(res); setRecent(Array.isArray(d) ? d : []);
    }).catch(() => setRecent([]));
  }, [version, refreshKey]);

  const mode = reg?.mode || 'day';
  const students: any[] = reg?.students || [];
  const sections: any[] = reg?.sections || [];
  const saved = useMemo(() => Object.fromEntries((reg?.records || []).map((r: any) => [String(r.student), r])), [reg]);
  const current = (s: any) => marks[s._id] ?? saved[s._id]?.status ?? null;

  const counts = useMemo(() => {
    const c: Record<string, number> = { present: 0, absent: 0, unmarked: 0 };
    students.forEach((s) => { c[bucket(current(s))] += 1; });
    return c;
  }, [students, marks, saved]);

  const changes = students.filter((s) => {
    const now = marks[s._id];
    return !!now && now !== saved[s._id]?.status;
  });
  const cover = reg?.section?.role === 'cover' || sections.find((x) => String(x._id) === section)?.role === 'cover';
  const coverSection = sections.find((x) => String(x._id) === section) || reg?.section;
  const filtered = date !== today || !!query.trim();

  const locked = !!reg?.future || !reg?.section || (mode === 'subject' && !reg?.subject);
  const q = query.trim().toLowerCase();
  const rows = q ? students.filter((s) => s.name.toLowerCase().includes(q) || String(s.rollNumber).toLowerCase().includes(q)) : students;

  /** Pressing the mark a row already has, before saving, takes it back. */
  const setMark = (id: string, st: string) => {
    if (locked) return;
    setMarks((m) => {
      if (m[id] === st) { const n = { ...m }; delete n[id]; return n; }
      return { ...m, [id]: st };
    });
  };
  const markAll = (st: string, onlyUnmarked = false) => {
    if (locked) return;
    setMarks((m) => {
      const n = { ...m };
      students.forEach((s) => { if (!onlyUnmarked || !current(s)) n[s._id] = st; });
      return n;
    });
  };

  const save = async () => {
    if (!changes.length) { flash.bad('Nothing new to save'); return; }
    setSaving(true);
    try {
      await teacherApi.markAttendance({
        date, section, subject: subject || undefined,
        records: changes.map((s) => ({ studentId: s._id, status: marks[s._id] })),
      });
      const left = students.filter((s) => !current(s)).length;
      flash.good(`${plural(changes.length, 'mark')} saved${left ? ` · ${plural(left, 'student')} still not marked` : ''}`);
      setVersion((x) => x + 1);
    } catch (e) { flash.bad(errText(e)); }
    finally { setSaving(false); }
  };

  if (loading && !reg) return <Loading />;

  if (!sections.length) {
    return (
      <Card>
        <Blank icon="people-outline" title="No register to mark"
          body={mode === 'subject'
            ? 'You are not the class teacher, vice class teacher or a subject teacher of any section this year.'
            : 'You are not the class teacher or vice class teacher of any section, so there is no register to mark.'} />
      </Card>
    );
  }

  const calDays = (cal?.days || []).map((d: any) => ({
    key: d.key, state: d.state,
    tag: d.total ? `${d.percentage}%` : undefined,
  }));
  // The calendar's key: Late / Half-Day only for a month that holds one.
  const calKeys = ['present', 'absent',
    ...(calDays.some((d: any) => d.state === 'late') ? ['late'] : []),
    ...(calDays.some((d: any) => d.state === 'half-day') ? ['half-day'] : []), 'unmarked'];

  return (
    <View style={loading ? { opacity: 0.6 } : null}>
      {sections.length > 1 ? (
        <View style={{ marginBottom: 10 }}>
          <Chips label="Section" value={section} onChange={(id) => { setSection(id); setSubject(''); }}
            options={[...sections].sort((a, b) => Number(a.role === 'cover') - Number(b.role === 'cover'))
              .map((x) => ({ value: String(x._id), label: `${x.label}${x.roleLabel ? ` · ${x.roleLabel}` : ''}` }))} />
        </View>
      ) : null}
      {mode === 'subject' && (reg?.subjects || []).length ? (
        <View style={{ marginBottom: 10 }}>
          <Chips label="Subject" value={subject} onChange={setSubject}
            options={reg.subjects.map((x: any) => ({ value: String(x._id), label: x.name }))} />
        </View>
      ) : null}

      <Card>
        <TouchableOpacity style={m.dateBox} onPress={() => setShowCal((x) => !x)} accessibilityRole="button"
          accessibilityLabel={`Date: ${longDay(date)}. Pick a day`} accessibilityState={{ expanded: showCal }}>
          <Ionicons name="calendar-outline" size={18} color={MUTE} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={m.dateText}>{longDay(date)}</Text>
            <Text style={m.dateSub} numberOfLines={2}>
              {reg?.section?.label || ''}{reg?.subject ? ` · ${reg.subject.name}` : mode === 'day' ? ' · Day register' : ''}
              {cover ? ` · First period${windowOf(coverSection?.firstPeriod) ? ` (${windowOf(coverSection?.firstPeriod)})` : ''}` : ''}
              {reg?.section?.classTeacher ? ` · Class Teacher: ${reg.section.classTeacher}` : ''}
            </Text>
          </View>
          <Ionicons name={showCal ? 'chevron-up' : 'chevron-down'} size={18} color={MUTE} />
        </TouchableOpacity>
        {filtered ? (
          <View style={{ flexDirection: 'row', marginTop: 10 }}>
            <Btn small label="Clear Filters" icon="close" onPress={() => { setDate(today); setQuery(''); setShowCal(false); }} />
          </View>
        ) : null}
        {showCal ? (
          <View style={{ marginTop: 12 }}>
            <MonthNav label={monthLabel(calMonth)} onPrev={() => setCalMonth(addMonths(calMonth, -1))}
              onNext={() => setCalMonth(addMonths(calMonth, 1))} nextDisabled={calMonth >= today.slice(0, 7)} />
            <MonthGrid days={calDays} selected={date} onSelect={(k) => { setDate(k); setShowCal(false); }} />
            <Legend codes={false} keys={calKeys}
              labels={{ present: 'All present', absent: 'Some absent', late: 'Some late', 'half-day': 'Some half day', unmarked: 'Not taken' }} />
          </View>
        ) : null}
        {reg?.session ? (
          <Text style={[m.muted, { marginTop: 10 }]}>Taken{reg.session.createdBy ? ` by ${reg.session.createdBy}` : ''}{reg.session.createdAt ? ` · ${fmtStamp(reg.session.createdAt)}` : ''}</Text>
        ) : null}
      </Card>

      {reg?.dayOff ? <Callout tone="warn" title={reg.dayOff.status === 'holiday' ? `Holiday — ${reg.dayOff.label || 'no school'}` : 'A weekly off'} body="A register can still be taken if the school was open." /> : null}
      {reg?.future ? <Callout tone="info" body="Attendance cannot be marked for a future day." /> : null}
      {mode === 'subject' && !reg?.subject ? <Callout tone="warn" body="No subject is linked to this section yet, so there is no register to take." /> : null}
      {cover && !reg?.future ? (
        <Callout tone="info" body={`You are taking this register for the first period${windowOf(coverSection?.firstPeriod) ? ` (${windowOf(coverSection?.firstPeriod)})` : ''}. The class teacher and vice class teacher are told when you save, and each mark keeps your name and the time.`} />
      ) : null}

      <Tiles>
        <Tile icon="people-outline" tone="green" value={students.length} label="Total Students" note={!students.length ? undefined : counts.unmarked ? `${counts.unmarked} left` : 'All marked'} noteTone={counts.unmarked ? 'amber' : 'green'} />
        <Tile icon="shield-checkmark" solid tone="green" value={counts.present} label="Present" note={pct(counts.present, students.length)} />
        <Tile icon="person-remove-outline" tone="red" value={counts.absent} label="Absent" note={pct(counts.absent, students.length)} />
        <Tile icon="time-outline" tone="amber" value={counts.unmarked} label="Not Marked" note={pct(counts.unmarked, students.length)} />
      </Tiles>

      {students.length === 0 ? (
        <Card><Blank icon="people-outline" title="No students in this section" /></Card>
      ) : (
        <Card title="Students" sub={changes.length ? `${plural(changes.length, 'unsaved change')}` : 'Tap P or A for each student'} icon="list" flush>
          <View style={{ paddingHorizontal: 14, gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn small flex label="All Present" icon="checkmark-done" disabled={locked} onPress={() => markAll('present')} />
              <Btn small flex label="Rest Present" icon="checkmark" disabled={locked || !counts.unmarked} onPress={() => markAll('present', true)} />
            </View>
            <View style={m.search}>
              <Ionicons name="search" size={16} color={MUTE} />
              <TextInput value={query} onChangeText={(t) => { held.hold(); setQuery(t); }} placeholder="Search by name or roll number" placeholderTextColor="#94A3B8"
                style={m.searchInput} accessibilityLabel="Search students" />
              {query ? (
                <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear the search">
                  <Ionicons name="close-circle" size={17} color={MUTE} />
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
          <View onLayout={held.onLayout} style={held.style}>
          {rows.length === 0 ? <Text style={[m.muted, { padding: 14 }]}>No student matches “{query.trim()}”.</Text> : null}
          {rows.map((s, i) => {
            const now = current(s);
            const dirty = changes.includes(s);
            const was = saved[s._id];
            const old = was && !(MARKS as readonly string[]).includes(was.status);
            return (
              <View key={s._id} style={[m.row, i === 0 && { marginTop: 10 }, i > 0 && m.rowLine]}>
                <View style={m.who}>
                  <Avatar name={s.name} size={34} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={m.name} numberOfLines={1}>{s.name}</Text>
                    <Text style={m.muted} numberOfLines={2}>
                      Roll {s.rollNumber || '—'}
                      {dirty ? ' · not saved yet'
                        : was ? ` · ${old ? `marked ${statusOf(was.status).label.toLowerCase()} earlier` : statusOf(was.status).label.toLowerCase()}${was.markedByName ? ` by ${was.markedByName}` : ''}${was.markedAt ? `, ${markedWhen(was.markedAt, date)}` : ''}`
                          : ' · not marked'}
                    </Text>
                  </View>
                </View>
                <View style={m.marks}>
                  {MARKS.map((opt) => {
                    const st = statusOf(opt); const on = now === opt;
                    return (
                      <TouchableOpacity key={opt} disabled={locked} onPress={() => setMark(s._id, opt)}
                        accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${s.name} ${SHORT[opt]}`}
                        style={[m.mark, on && { backgroundColor: st.bg, borderColor: st.dot }]}>
                        <View style={[m.ring, { borderColor: st.dot }, on && { backgroundColor: st.dot }]} />
                        <Text style={[m.markText, on && { color: st.fg, fontWeight: '700' }]} numberOfLines={1}>{SHORT[opt]}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            );
          })}
          </View>
          <View style={m.saveBar}>
            <Btn label={changes.length ? `Save ${plural(changes.length, 'change')}` : Object.keys(saved).length ? 'Saved' : 'Save Attendance'} icon="save-outline" kind="primary"
              busy={saving} disabled={locked || !changes.length} onPress={save} />
          </View>
        </Card>
      )}

      <Card title="Recent Registers" icon="time-outline">
        {recent.length === 0 ? <Text style={m.muted}>No registers taken yet.</Text> : recent.map((r, i) => (
          <TouchableOpacity key={r._id} style={[m.recent, i > 0 && m.rowLine]}
            onPress={() => { setSection(String(r.section._id)); setSubject(r.subject?._id ? String(r.subject._id) : ''); setDate(r.date); }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={m.name} numberOfLines={1}>{r.section.label}</Text>
              <Text style={m.muted}>{fmtDay(r.date)} · {r.caption}</Text>
            </View>
            <StatusPill status={r.percentage >= 80 ? 'present' : r.percentage >= 60 ? 'late' : 'absent'} label={`${r.percentage ?? 0}%`} small />
          </TouchableOpacity>
        ))}
      </Card>
    </View>
  );
}

const m = StyleSheet.create({
  muted: { fontSize: 12, color: MUTE },
  dateBox: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: LINE, backgroundColor: '#fff' },
  dateText: { fontSize: 14.5, fontWeight: '700', color: TEXT },
  dateSub: { fontSize: 11.5, color: MUTE, marginTop: 1 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 11, borderRadius: 9, borderWidth: 1, borderColor: LINE },
  searchInput: { flex: 1, fontSize: 13.5, color: TEXT },
  row: { paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
  rowLine: { borderTopWidth: 1, borderTopColor: '#F1F3F7' },
  who: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 13.5, fontWeight: '600', color: TEXT },
  marks: { flexDirection: 'row', gap: 6 },
  mark: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 38, borderRadius: 8, borderWidth: 1, borderColor: '#E2E5EC', backgroundColor: '#fff', paddingHorizontal: 4 },
  ring: { width: 11, height: 11, borderRadius: 6, borderWidth: 1.5 },
  markText: { fontSize: 13, color: '#334155' },
  saveBar: { padding: 14, borderTopWidth: 1, borderTopColor: '#F1F3F7' },
  recent: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
});
