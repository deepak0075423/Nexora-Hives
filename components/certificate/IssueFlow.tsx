/**
 * Issue certificates on the phone (Dec 2026) — the web's four steps:
 *
 *   1 Template   a published template for students, or for teachers and staff
 *   2 People     students of a year (class, section, search) or teachers and
 *                staff; who already holds this certificate is marked
 *   3 Details    the title, and what the design asks to be typed in — the same
 *                for the whole batch, or for each person
 *   4 Issue      a last check (already held, signatures or seal not set,
 *                photos missing), a preview of the first few, then issue
 *
 * The server does every rule (services/certificate/issue.js); the typed-in
 * fields come with the template's published version (`inputs`).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '@/constants/theme';
import { TextInput } from '@/components/ui/TextInput';
import { Empty, LoaderView, SearchBar, Select, unwrap } from '@/components/ui/kit';
import { Steps } from '@/components/payroll/parts';
import {
  certTemplates, certTemplate, certVersion, certClasses, certPeople, checkIssue, previewIssue, issueCerts, certsPdf,
} from '@/api/certificates.api';
import {
  Btn, Note, Chip, CategoryChip, TINT, KIND, plural, count, sharePdf, errText, say,
} from './parts';

const STEPS = ['Template', 'People', 'Details', 'Issue'];
const PAGE = 60;

export type IssuePreset = { type?: 'student' | 'employee'; person?: string; template?: string };

function Tick({ on }: { on: boolean }) {
  return (
    <View style={[s.tick, on && s.tickOn]}>
      {on ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
    </View>
  );
}

/** A labelled box for one typed-in value. */
function Field({ f, value, onChange, required }: { f: any; value: string; onChange: (v: string) => void; required?: boolean }) {
  const date = f.type === 'date';
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{f.label}{date ? ' (YYYY-MM-DD)' : ''}{required ? <Text style={{ color: Colors.danger }}> *</Text> : null}</Text>
      <TextInput style={[s.input, f.type === 'textarea' && s.area]} value={value} onChangeText={onChange}
        placeholder={f.default || ''} placeholderTextColor={Colors.textLight} maxLength={1000}
        multiline={f.type === 'textarea'} text={date ? 'date' : 'any'} />
    </View>
  );
}

/* ── 1 Template ──────────────────────────────────────────────────────────── */

function TemplateStep({ type, setType, template, setTemplate }: any) {
  const [list, setList] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setList(null); setError('');
    certTemplates({ issuable: '1', audience: type, designs: '0' })
      .then((r) => { if (live) setList((unwrap(r)?.templates || []).filter((t: any) => t.status === 'published')); })
      .catch((err) => { if (live) { setList([]); setError(errText(err, 'The templates could not be loaded')); } });
    return () => { live = false; };
  }, [type]);
  return (
    <View>
      <View style={s.seg}>
        {[{ k: 'student', label: 'Students', icon: 'school' }, { k: 'employee', label: 'Teachers & staff', icon: 'briefcase' }].map((o) => {
          const on = type === o.k;
          return (
            <TouchableOpacity key={o.k} style={[s.segBtn, on && s.segOn]} onPress={() => { if (!on) { setType(o.k); setTemplate(null); } }}
              accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Ionicons name={o.icon as any} size={15} color={on ? '#fff' : Colors.textSecondary} />
              <Text style={[s.segText, on && { color: '#fff' }]}>{o.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <Text style={s.hint}>Only published templates can be issued. Templates are designed on the web, under Certificates › Templates.</Text>
      {!list ? <LoaderView /> : error ? <Note tint={TINT.red}>{error}</Note> : !list.length ? (
        <Empty icon="ribbon-outline" text={`No published templates for ${type === 'student' ? 'students' : 'teachers and staff'} yet. Design one, or publish a draft, on the web.`} />
      ) : list.map((t) => {
        const on = template?._id === t._id;
        return (
          <TouchableOpacity key={t._id} style={[s.tpl, on && s.tplOn]} onPress={() => setTemplate(t)} activeOpacity={0.85}
            accessibilityRole="radio" accessibilityState={{ checked: on }}>
            <View style={s.tplSeal}><Ionicons name="ribbon" size={20} color="#92400E" /></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.tplName} numberOfLines={1}>{t.name}</Text>
              <Text style={s.tplSub} numberOfLines={2}>{t.title} · v{t.version}{t.changed ? ' · newer draft not published' : ''}</Text>
              <View style={s.chips}>
                <CategoryChip category={t.category} />
                {t.audience === 'all' ? <Chip label="Everyone" tint={TINT.slate} /> : null}
              </View>
            </View>
            {on ? <Ionicons name="checkmark-circle" size={24} color={Colors.primary} /> : <View style={s.radio} />}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/* ── 2 People ────────────────────────────────────────────────────────────── */

function PeopleStep({ type, template, year, setYear, chosen, setChosen }: any) {
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [kind, setKind] = useState('');
  const [onlyNew, setOnlyNew] = useState(false);
  const [cdata, setCdata] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [limit, setLimit] = useState(PAGE);
  const ask = useRef(0);

  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    if (type !== 'student') return;
    certClasses(year || undefined).then((r) => {
      const d = unwrap(r);
      setCdata(d);
      if (!year && d?.year?._id) setYear(d.year._id);
    }).catch(() => setCdata({ classes: [], years: [] }));
  }, [type, year]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const n = ++ask.current;
    certPeople({
      type, template: template._id, year: type === 'student' ? (year || undefined) : undefined,
      classId: classId || undefined, sectionId: sectionId || undefined, kind: type === 'employee' ? (kind || undefined) : undefined, q: dq || undefined,
    }).then((r) => { if (n === ask.current) setData(unwrap(r)); })
      .catch((err) => { if (n === ask.current) { setData({ people: [] }); say('The people could not be loaded', errText(err)); } });
    setLimit(PAGE);
  }, [type, template._id, year, classId, sectionId, kind, dq]);

  const all: any[] = data?.people || [];
  const people = all.filter((p) => !onlyNew || !p.held);
  const heldCount = all.filter((p) => p.held).length;
  const classes: any[] = cdata?.classes || [];
  const sections: any[] = classes.find((c) => c._id === classId)?.sections || [];
  const everyone = people.length > 0 && people.every((p) => chosen.has(p._id));
  const filtered = !!(q || classId || sectionId || kind || onlyNew);
  const toggle = (p: any) => setChosen((m: Map<string, any>) => { const n = new Map(m); if (n.has(p._id)) n.delete(p._id); else n.set(p._id, p); return n; });
  const toggleAll = () => setChosen((m: Map<string, any>) => { const n = new Map(m); if (everyone) people.forEach((p) => n.delete(p._id)); else people.forEach((p) => n.set(p._id, p)); return n; });

  return (
    <View>
      <SearchBar value={q} onChange={setQ} placeholder={type === 'student' ? 'Search name or admission no.' : 'Search name or employee ID'} />
      <View style={{ height: 8 }} />
      {type === 'student' ? (
        <>
          <Select label="Academic year" value={year || cdata?.year?._id || ''} options={(cdata?.years || []).map((y: any) => ({ value: y._id, label: y.yearName }))}
            onChange={(v) => { setYear(v); setClassId(''); setSectionId(''); setChosen(new Map()); }} />
          <View style={s.two}>
            <View style={{ flex: 1 }}>
              <Select label="Class" value={classId} placeholder="All classes"
                options={[{ value: '', label: 'All classes' }, ...classes.map((c) => ({ value: c._id, label: c.className }))]}
                onChange={(v) => { setClassId(v); setSectionId(''); }} />
            </View>
            <View style={{ flex: 1, opacity: classId ? 1 : 0.5 }} pointerEvents={classId ? 'auto' : 'none'}>
              <Select label="Section" value={sectionId} placeholder="All sections"
                options={[{ value: '', label: 'All sections' }, ...sections.map((x) => ({ value: x._id, label: `Section ${x.sectionName}` }))]}
                onChange={setSectionId} />
            </View>
          </View>
        </>
      ) : (
        <Select label="Who" value={kind} placeholder="Teachers and staff"
          options={[{ value: '', label: 'Teachers and staff' }, { value: 'teacher', label: 'Teachers' }, { value: 'staff', label: 'Non-teaching staff' }]}
          onChange={setKind} />
      )}
      <View style={s.rowBetween}>
        {heldCount ? (
          <TouchableOpacity style={s.only} onPress={() => setOnlyNew((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: onlyNew }}>
            <Tick on={onlyNew} /><Text style={s.onlyText}>Hide those who have it</Text>
          </TouchableOpacity>
        ) : <View />}
        {filtered ? (
          <TouchableOpacity onPress={() => { setQ(''); setClassId(''); setSectionId(''); setKind(''); setOnlyNew(false); }} style={s.clear} accessibilityRole="button">
            <Ionicons name="close" size={14} color={Colors.primary} /><Text style={s.clearText}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={s.pickHead}>
        <TouchableOpacity style={s.pickAll} onPress={toggleAll} disabled={!people.length} accessibilityRole="checkbox" accessibilityState={{ checked: everyone }}>
          <Tick on={everyone} />
          <Text style={s.pickAllText}>{people.length ? `Choose all ${count(people.length)} shown` : 'Nobody shown'}</Text>
        </TouchableOpacity>
        <Text style={s.pickCount}>{plural(chosen.size, 'person', 'people')} chosen</Text>
      </View>
      {chosen.size ? <Btn label="Clear choice" kind="ghost" onPress={() => setChosen(new Map())} /> : null}

      {!data ? <LoaderView /> : !people.length ? (
        <Empty icon="people-outline" text={filtered ? 'Nobody matches — try another search or filter.' : type === 'student' ? 'No students in this year. They appear once placed in a class of the year.' : 'No teachers or staff yet.'} />
      ) : (
        <>
          {people.slice(0, limit).map((p) => {
            const on = chosen.has(p._id);
            const k = KIND[p.kind] || KIND.student;
            return (
              <TouchableOpacity key={p._id} style={[s.person, on && s.personOn, !p.isActive && { opacity: 0.6 }]} onPress={() => toggle(p)} activeOpacity={0.85}
                accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Choose ${p.name}`}>
                <Tick on={on} />
                <View style={[s.avatar, { backgroundColor: TINT[k.tone].bg }]}>
                  <Text style={[s.avatarText, { color: TINT[k.tone].fg }]}>{String(p.name || '?').trim().split(/\s+/).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase()}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.personName} numberOfLines={1}>{p.name}</Text>
                  <Text style={s.personLine} numberOfLines={1}>
                    {[p.line, type === 'student' ? (p.rollNumber ? `Roll ${p.rollNumber}` : '') : (p.employeeId || ''), type === 'student' ? p.admissionNumber : ''].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                {p.held ? <Chip label={`Has it${p.held > 1 ? ` ×${p.held}` : ''}`} tint={TINT.amber} /> : null}
                {!p.isActive ? <Chip label="Account off" tint={TINT.slate} /> : null}
              </TouchableOpacity>
            );
          })}
          {people.length > limit ? <Btn label={`Show more (${count(people.length - limit)} left)`} kind="ghost" onPress={() => setLimit((n) => n + PAGE)} /> : null}
        </>
      )}
    </View>
  );
}

/* ── 3 Details ───────────────────────────────────────────────────────────── */

function DetailsStep({ inputs, title, setTitle, values, setValues, perPerson, setPerPerson, people, templateTitle }: any) {
  const batch = inputs.filter((f: any) => !f.perRecipient);
  const each = inputs.filter((f: any) => f.perRecipient);
  const many = people.length > 1;
  // With the batch box hidden (one person), a batch value typed earlier still shows as the grey fallback.
  const shown = (f: any) => (many || !values[f.key] ? f : { ...f, default: values[f.key] });
  return (
    <View>
      <View style={{ marginBottom: 12 }}>
        <Text style={s.label}>Certificate title <Text style={{ color: Colors.danger }}>*</Text></Text>
        <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder={templateTitle} placeholderTextColor={Colors.textLight} maxLength={120} text="any" />
        <Text style={s.hint}>Prints wherever the design has the title field.</Text>
      </View>
      {batch.map((f: any) => (
        <Field key={f.key} f={f} required={f.required} value={values[f.key] ?? ''} onChange={(v) => setValues((x: any) => ({ ...x, [f.key]: v }))} />
      ))}
      {!inputs.length ? <Note tint={TINT.slate} icon="information-circle">This design has nothing to type in — every detail comes from each person’s record and the school’s settings.</Note> : null}
      {batch.length ? <Text style={[s.hint, { marginTop: -4, marginBottom: 12 }]}>These are the same for everyone in this batch.</Text> : null}
      {each.length ? (
        <View style={{ marginTop: 4 }}>
          <Text style={s.h3}>For each person</Text>
          <Text style={s.hint}>
            {many ? `Left empty, a person gets the value under “For anyone left empty”${each.some((f: any) => f.default) ? ' or the default' : ''}.` : (each.some((f: any) => f.default) ? 'Left empty, the default shown in grey is used.' : 'Typed in for this person only.')}
          </Text>
          {people.map((p: any) => (
            <View key={p._id} style={s.eachCard}>
              <Text style={s.personName} numberOfLines={1}>{p.name}</Text>
              {p.line ? <Text style={[s.personLine, { marginBottom: 8 }]} numberOfLines={1}>{p.line}</Text> : null}
              {each.map((f: any) => (
                <Field key={f.key} f={shown(f)} required={f.required} value={perPerson[p._id]?.[f.key] ?? ''}
                  onChange={(v) => setPerPerson((x: any) => ({ ...x, [p._id]: { ...(x[p._id] || {}), [f.key]: v } }))} />
              ))}
            </View>
          ))}
          {/* One person: the batch box would only repeat their own fields. */}
          {many ? (
            <View style={[s.eachCard, { backgroundColor: Colors.surfaceAlt }]}>
              <Text style={[s.personName, { marginBottom: 8 }]}>For anyone left empty</Text>
              {each.map((f: any) => (
                <Field key={f.key} f={f} value={values[f.key] ?? ''} onChange={(v) => setValues((x: any) => ({ ...x, [f.key]: v }))} />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/* ── 4 Check and issue ───────────────────────────────────────────────────── */

function IssueStep({ type, check, checking, onPreview, previewing, onIssue, issuing, result, onAgain, onSeeBatch, template }: any) {
  const [sharing, setSharing] = useState(false);
  if (result) {
    const shareAll = async () => {
      setSharing(true);
      await sharePdf(() => certsPdf(result.ids), `${String(template?.title || 'certificates').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${result.issued}.pdf`, 'They could not be opened');
      setSharing(false);
    };
    return (
      <View style={s.done}>
        <Ionicons name="checkmark-circle" size={56} color={Colors.success} />
        <Text style={s.doneTitle}>{plural(result.issued, 'certificate')} issued</Text>
        <Text style={s.doneText}>
          Numbered {result.numbers[0]}{result.numbers.length > 1 ? ` to ${result.numbers[result.numbers.length - 1]}` : ''}. Each holder can open and share theirs from their Certificates screen{type === 'student' ? ' — and their parents too' : ''}, and it is in their profile.
        </Text>
        <View style={s.doneActs}>
          <Btn label="Share all as one PDF" icon="share-outline" kind="solid" busy={sharing} onPress={shareAll} />
          <Btn label="See them in the register" icon="list" onPress={() => onSeeBatch(result.batch)} />
          <Btn label="Issue more" icon="add" kind="ghost" onPress={onAgain} />
        </View>
      </View>
    );
  }
  if (checking || !check) return <View style={{ paddingVertical: 30, alignItems: 'center', gap: 10 }}><ActivityIndicator color={Colors.primary} /><Text style={s.hint}>Checking…</Text></View>;
  return (
    <View>
      <View style={s.plan}>
        <Text style={s.planBig}>{count(check.count)}</Text>
        <Text style={s.planText}>{check.count === 1 ? 'certificate' : 'certificates'} — {check.title}</Text>
        <Text style={s.planSide}>Template {check.template.name} · version {check.template.version}</Text>
      </View>
      {check.alreadyHeld.length ? (
        <Note tint={TINT.amber} icon="warning">
          {plural(check.alreadyHeld.length, 'person already holds', 'people already hold')} this certificate — they will get another: {check.alreadyHeld.slice(0, 8).map((p: any) => p.name).join(', ')}{check.alreadyHeld.length > 8 ? ` and ${check.alreadyHeld.length - 8} more` : ''}.
        </Note>
      ) : null}
      {check.notSet.length ? <Note tint={TINT.amber} icon="warning">Not set yet: {check.notSet.join('; ')}. The design leaves that space empty until it is.</Note> : null}
      {check.withoutPhoto ? <Note tint={TINT.amber} icon="person">{plural(check.withoutPhoto, 'person has', 'people have')} no photo — their photo space stays empty.</Note> : null}
      {!check.alreadyHeld.length && !check.notSet.length && !check.withoutPhoto ? <Note tint={TINT.green} icon="checkmark-circle">Everything the design needs is in place.</Note> : null}
      <View style={{ gap: 8, marginTop: 6 }}>
        <Btn label={`Preview the first ${Math.min(3, check.count)}`} icon="eye-outline" busy={previewing} onPress={onPreview} />
        <Btn label={`Issue ${plural(check.count, 'certificate')}`} icon="ribbon" kind="solid" busy={issuing} onPress={onIssue} />
      </View>
    </View>
  );
}

/* ── The flow ────────────────────────────────────────────────────────────── */

export default function IssueFlow({ preset, onSeeBatch, onIssued }: { preset?: IssuePreset | null; onSeeBatch: (batch: string) => void; onIssued?: () => void }) {
  const [step, setStep] = useState(0);
  const [type, setType] = useState<'student' | 'employee'>('student');
  const [template, setTemplate] = useState<any>(null);
  const [version, setVersion] = useState<any>(null);
  const [year, setYear] = useState('');
  const [chosen, setChosen] = useState<Map<string, any>>(new Map());
  const [title, setTitle] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [perPerson, setPerPerson] = useState<Record<string, Record<string, string>>>({});
  const [check, setCheck] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [result, setResult] = useState<any>(null);

  // From a profile's "Issue a certificate" (for + person) or a template's "Issue" (template).
  useEffect(() => {
    if (!preset) return;
    if (preset.type) { setType(preset.type); setTemplate(null); setStep(0); setResult(null); setCheck(null); }
    if (preset.person && preset.type) {
      certPeople({ type: preset.type, ids: preset.person }).then((r) => {
        const p = unwrap(r)?.people?.[0];
        setChosen(p ? new Map([[p._id, p]]) : new Map());
      }).catch(() => {});
    }
    if (preset.template) {
      certTemplate(preset.template).then((r) => {
        const t = unwrap(r);
        if (!t?.versionId || t.status === 'archived') { say('That template is not published'); return; }
        setType(t.audience === 'employee' ? 'employee' : 'student');
        setTemplate(t); setStep(1); setResult(null); setCheck(null);
      }).catch(() => {});
    }
  }, [preset]);

  // The published version: what is issued, and what it asks to be typed in.
  useEffect(() => {
    setVersion(null);
    if (!template?.versionId) return;
    certVersion(template._id, template.version).then((r) => setVersion(unwrap(r))).catch(() => setVersion({ inputs: [] }));
    setTitle(template.title || '');
    setValues({}); setPerPerson({});
  }, [template?._id, template?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const inputs: any[] = version?.inputs || [];
  const people = [...chosen.values()];
  const body = useMemo(() => {
    const vals: Record<string, string> = {};
    for (const f of inputs) if (values[f.key] !== undefined) vals[f.key] = values[f.key];
    const per: Record<string, any> = {};
    for (const p of people) if (perPerson[p._id]) per[p._id] = perPerson[p._id];
    return { template: template?._id, type, people: people.map((p) => p._id), year: type === 'student' ? year || undefined : undefined, title: title.trim() || undefined, values: vals, perPerson: per };
  }, [template, type, chosen, year, title, values, perPerson, inputs]); // eslint-disable-line react-hooks/exhaustive-deps

  const missing = () => {
    if (!title.trim()) return 'Give the certificate a title';
    for (const f of inputs) {
      if (!f.required) continue;
      if (f.perRecipient) {
        const without = people.filter((p) => !String(perPerson[p._id]?.[f.key] || values[f.key] || f.default || '').trim());
        if (without.length) return `${f.label} is needed for ${without.length === 1 ? without[0].name : `${without.length} people`}`;
      } else if (!String(values[f.key] || f.default || '').trim()) return `${f.label} is needed`;
    }
    return '';
  };

  const next = async () => {
    if (step === 0) { if (!template) { say('Choose a template'); return; } setStep(1); return; }
    if (step === 1) {
      if (!chosen.size) { say(`Choose the ${type === 'student' ? 'students' : 'people'}`); return; }
      if (chosen.size > 500) { say('Up to 500 at a time'); return; }
      setStep(2); return;
    }
    if (step === 2) {
      const m = missing();
      if (m) { say(m); return; }
      setStep(3); setChecking(true); setCheck(null);
      try { setCheck(unwrap(await checkIssue(body))); } catch (err: any) { say('The batch could not be checked', errText(err)); setStep(2); }
      setChecking(false);
    }
  };

  const preview = async () => {
    setPreviewing(true);
    await sharePdf(() => previewIssue(body), 'certificate-preview.pdf', 'The preview could not be made');
    setPreviewing(false);
  };
  const issue = async () => {
    setIssuing(true);
    try {
      const r: any = await issueCerts(body);
      setResult(unwrap(r));
      onIssued?.();
    } catch (err: any) { say('The certificates could not be issued', errText(err)); }
    setIssuing(false);
  };
  const again = () => { setResult(null); setCheck(null); setChosen(new Map()); setPerPerson({}); setStep(1); };

  return (
    <View>
      <Steps step={step + 1} labels={STEPS} />
      {template && step > 0 ? (
        <View style={s.summary}>
          <View style={s.tplSeal}><Ionicons name="ribbon" size={18} color="#92400E" /></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.tplName} numberOfLines={1}>{template.name}</Text>
            <Text style={s.tplSub} numberOfLines={1}>{type === 'student' ? 'Students' : 'Teachers & staff'}{chosen.size ? ` · ${plural(chosen.size, 'person', 'people')}` : ''}</Text>
          </View>
        </View>
      ) : null}
      {step === 0 ? <TemplateStep type={type} setType={(t: any) => { setType(t); setChosen(new Map()); }} template={template} setTemplate={setTemplate} /> : null}
      {step === 1 && template ? <PeopleStep type={type} template={template} year={year} setYear={setYear} chosen={chosen} setChosen={setChosen} /> : null}
      {step === 2 ? (!version ? <LoaderView /> : (
        <DetailsStep inputs={inputs} title={title} setTitle={setTitle} values={values} setValues={setValues}
          perPerson={perPerson} setPerPerson={setPerPerson} people={people} templateTitle={template?.title} />
      )) : null}
      {step === 3 ? (
        <IssueStep type={type} check={check} checking={checking} onPreview={preview} previewing={previewing} onIssue={issue} issuing={issuing}
          result={result} onAgain={again} onSeeBatch={onSeeBatch} template={template} />
      ) : null}

      {!result ? (
        <View style={s.foot}>
          {step > 0 ? <Btn label="Back" icon="arrow-back" onPress={() => setStep(step - 1)} flex /> : null}
          {step < 3 ? (
            <Btn label={step === 2 ? 'Check' : step === 1 && chosen.size ? `Next · ${count(chosen.size)}` : 'Next'} icon="arrow-forward" kind="solid" onPress={next} flex
              disabled={(step === 0 && !template) || (step === 1 && !chosen.size)} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  seg: { flexDirection: 'row', gap: 6, padding: 4, borderRadius: 12, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginTop: 4 },
  segBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, borderRadius: 9 },
  segOn: { backgroundColor: Colors.primary },
  segText: { fontSize: 13, fontWeight: '700', color: Colors.textSecondary },
  hint: { fontSize: 12, color: Colors.textSecondary, lineHeight: 17, marginTop: 6, marginBottom: 6 },
  h3: { fontSize: 14.5, fontWeight: '800', color: Colors.text },
  tpl: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginTop: 8 },
  tplOn: { borderColor: Colors.primary, borderWidth: 2, padding: 11 },
  tplSeal: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#FEF3C7', borderWidth: 2, borderColor: '#F59E0B', alignItems: 'center', justifyContent: 'center' },
  tplName: { fontSize: 14.5, fontWeight: '800', color: Colors.text },
  tplSub: { marginTop: 2, fontSize: 12, color: Colors.textSecondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: Colors.border },
  two: { flexDirection: 'row', gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 36 },
  only: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  onlyText: { fontSize: 13, fontWeight: '600', color: Colors.text },
  clear: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingHorizontal: 8 },
  clearText: { fontSize: 12.5, fontWeight: '700', color: Colors.primary },
  pickHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: Colors.divider, marginTop: 4 },
  pickAll: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  pickAllText: { fontSize: 13, fontWeight: '600', color: Colors.text, flexShrink: 1 },
  pickCount: { fontSize: 13, fontWeight: '800', color: Colors.primary },
  tick: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#C4B5FD', alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface },
  tickOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginTop: 6, minHeight: 56 },
  personOn: { borderColor: Colors.primary, backgroundColor: '#F7F5FF' },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 12, fontWeight: '800' },
  personName: { fontSize: 14, fontWeight: '700', color: Colors.text },
  personLine: { marginTop: 1, fontSize: 12, color: Colors.textSecondary },
  label: { fontSize: 12.5, fontWeight: '700', color: Colors.text, marginBottom: 6 },
  input: { minHeight: 44, borderWidth: 1, borderColor: Colors.border, borderRadius: 11, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: Colors.text, backgroundColor: Colors.surface },
  area: { minHeight: 80, textAlignVertical: 'top' },
  eachCard: { padding: 12, borderRadius: 14, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginTop: 10 },
  plan: { padding: 16, borderRadius: 16, backgroundColor: '#1D1A54', marginBottom: 12 },
  planBig: { fontSize: 34, fontWeight: '900', color: '#fff' },
  planText: { fontSize: 14, fontWeight: '700', color: '#E0E7FF' },
  planSide: { marginTop: 6, fontSize: 12, color: 'rgba(255,255,255,0.7)' },
  done: { alignItems: 'center', paddingVertical: 20, gap: 8 },
  doneTitle: { fontSize: 20, fontWeight: '900', color: Colors.text },
  doneText: { fontSize: 13, color: Colors.textSecondary, textAlign: 'center', lineHeight: 19 },
  doneActs: { alignSelf: 'stretch', gap: 8, marginTop: 10 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginBottom: 10 },
  foot: { flexDirection: 'row', gap: 8, marginTop: 16 },
});
