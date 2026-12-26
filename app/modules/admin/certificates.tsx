/**
 * Certificates for the office on the phone (Dec 2026) — the school admin, and
 * a teacher whose designation administers the module.
 *
 *   Overview   the figures (each opens the register filtered to what it
 *              counts), issues by month, categories, the latest, templates
 *   Register   every certificate of the year in view: search, who, category,
 *              sort; tap one to open it (share, revoke, reinstate, reissue);
 *              press and hold to tick several and share them as one PDF
 *   Issue      the web's four steps (components/certificate/IssueFlow)
 *
 * Templates are designed — and the module's settings kept — on the web, where
 * a mouse is. Links: ?tab=overview|register|issue, &open=<certificate>,
 * &q= &kind= &status= &batch= for the register, &for=student|employee
 * &person=<user> or &template=<id> to start issuing.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Spacing } from '@/constants/theme';
import ModuleDisabled from '@/components/ModuleDisabled';
import { Empty, LoaderView, SearchBar, Select, SegTabs, unwrap, MODULE_BLOCKED_CODES } from '@/components/ui/kit';
import { certOverview, certRegister, certsPdf } from '@/api/certificates.api';
import CertSheet from '@/components/certificate/CertSheet';
import IssueFlow, { IssuePreset } from '@/components/certificate/IssueFlow';
import {
  Btn, Chip, Note, Mark, CertStatus, CategoryChip, TINT, KIND, CATEGORY_LABEL, categoryTint,
  fmtDay, whoLine, plural, count, sharePdf, errText,
} from '@/components/certificate/parts';

const TABS = [{ key: 'overview', label: 'Overview' }, { key: 'register', label: 'Register' }, { key: 'issue', label: 'Issue' }];
const WHO = [
  { key: 'all', label: 'All' }, { key: 'student', label: 'Students' }, { key: 'teacher', label: 'Teachers' },
  { key: 'staff', label: 'Staff' }, { key: 'revoked', label: 'Revoked' },
];
const SORTS = [
  { value: '', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name A–Z' }, { value: 'number', label: 'Number' },
];
const LIMIT = 20;
const one = (v?: string | string[]) => (Array.isArray(v) ? v[v.length - 1] : v) || '';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ── Overview ────────────────────────────────────────────────────────────── */

function Tile({ icon, tint, label, value, caption, onPress, full }: any) {
  return (
    <TouchableOpacity style={[s.tile, full && s.tileFull]} onPress={onPress} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}>
      <View style={[s.tileMark, { backgroundColor: tint.bg }]}><Ionicons name={icon} size={18} color={tint.fg} /></View>
      <Text style={s.tileLabel} numberOfLines={1}>{label}</Text>
      <Text style={s.tileValue}>{count(value)}</Text>
      {caption ? <Text style={s.tileCap} numberOfLines={1}>{caption}</Text> : null}
    </TouchableOpacity>
  );
}

function Panel({ title, sub, icon, children }: { title: string; sub?: string; icon: string; children: React.ReactNode }) {
  return (
    <View style={s.panel}>
      <View style={s.panelHead}>
        <View style={s.panelIcon}><Ionicons name={icon as any} size={15} color={Colors.primary} /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.panelTitle}>{title}</Text>
          {sub ? <Text style={s.panelSub}>{sub}</Text> : null}
        </View>
      </View>
      {children}
    </View>
  );
}

function CertRow({ c, onPress, onLongPress, ticked, selecting }: { c: any; onPress: () => void; onLongPress?: () => void; ticked?: boolean; selecting?: boolean }) {
  const k = KIND[c.recipientKind] || KIND.student;
  return (
    <TouchableOpacity style={[s.row, ticked && s.rowOn]} onPress={onPress} onLongPress={onLongPress} delayLongPress={350} activeOpacity={0.85}
      accessibilityRole={selecting ? 'checkbox' : 'button'} accessibilityState={selecting ? { checked: !!ticked } : undefined}
      accessibilityLabel={`${c.title}, ${c.recipientName}, ${c.number}`}>
      {selecting ? (
        <View style={[s.tick, ticked && s.tickOn]}>{ticked ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}</View>
      ) : (
        <Mark icon="ribbon" tint={c.status === 'revoked' ? TINT.red : TINT[k.tone]} size={38} />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.rowName} numberOfLines={1}>{c.recipientName}</Text>
        <Text style={s.rowLine} numberOfLines={1}>{c.title} · {whoLine(c)}</Text>
        <View style={s.rowMeta}>
          <Text style={s.rowNo} numberOfLines={1}>{c.number}</Text>
          <Text style={s.rowDate}>{fmtDay(c.issuedAt)}</Text>
        </View>
      </View>
      <CertStatus c={c} />
    </TouchableOpacity>
  );
}

function Overview({ d, go, open, issueFrom }: { d: any; go: (q: Record<string, string>) => void; open: (id: string) => void; issueFrom: (id: string) => void }) {
  const t = d.totals || {};
  const months = (d.months || []).slice(-12);
  const max = Math.max(1, ...months.map((m: any) => m.n));
  const catMax = Math.max(1, ...(d.categories || []).map((c: any) => c.n));
  return (
    <>
      {/* Five figures: two across, the fifth the full width. */}
      <View style={s.tiles}>
        <Tile icon="ribbon" tint={TINT.violet} label="Issued" value={t.issued} caption={t.people ? `To ${plural(t.people, 'person', 'people')}` : 'Valid certificates'} onPress={() => go({ kind: 'all' })} />
        <Tile icon="school" tint={TINT.indigo} label="To students" value={t.students} onPress={() => go({ kind: 'student' })} />
        <Tile icon="people" tint={TINT.emerald} label="To teachers" value={t.teachers} onPress={() => go({ kind: 'teacher' })} />
        <Tile icon="briefcase" tint={TINT.amber} label="To staff" value={t.staff} onPress={() => go({ kind: 'staff' })} />
        <Tile icon="ban" tint={TINT.red} label="Revoked" value={t.revoked} caption="No longer verify" onPress={() => go({ kind: 'revoked' })} full />
      </View>

      <Panel title="Issued by month" sub="The year in view" icon="bar-chart">
        {!months.length ? <Text style={s.quiet}>Nothing issued yet — issues by month appear here.</Text> : (
          <View style={s.bars}>
            {months.map((m: any) => {
              const [y, mm] = String(m.m).split('-');
              return (
                <View key={m.m} style={s.barCol} accessibilityLabel={`${MONTHS[Number(mm) - 1]} ${y}: ${m.n}`}>
                  <Text style={s.barN}>{m.n}</Text>
                  <View style={s.barTrack}><View style={[s.barFill, { height: `${Math.max(6, (m.n / max) * 100)}%` }]} /></View>
                  <Text style={s.barM}>{MONTHS[Number(mm) - 1]}</Text>
                </View>
              );
            })}
          </View>
        )}
      </Panel>

      {(d.categories || []).length ? (
        <Panel title="By category" icon="pricetags">
          {d.categories.map((c: any) => {
            const tint = categoryTint(c.category);
            return (
              <TouchableOpacity key={c.category} style={s.meter} onPress={() => go({ kind: 'all', category: c.category })} accessibilityRole="button">
                <View style={s.meterHead}>
                  <Text style={s.meterLabel}>{CATEGORY_LABEL[c.category] || c.category}</Text>
                  <Text style={s.meterN}>{count(c.n)}</Text>
                </View>
                <View style={s.meterTrack}><View style={[s.meterFill, { width: `${(c.n / catMax) * 100}%`, backgroundColor: tint.fg }]} /></View>
              </TouchableOpacity>
            );
          })}
        </Panel>
      ) : null}

      <Panel title="Latest certificates" icon="time">
        {!(d.recent || []).length ? <Text style={s.quiet}>None issued yet.</Text> : d.recent.map((c: any) => <CertRow key={c._id} c={c} onPress={() => open(c._id)} />)}
      </Panel>

      <Panel title="Templates" sub={`${plural(t.templates || 0, 'published')}${t.drafts ? ` · ${plural(t.drafts, 'draft')}` : ''} — designed on the web`} icon="color-palette">
        {!(d.templates || []).length ? <Text style={s.quiet}>No templates yet. Design one on the web, under Certificates › Templates.</Text> : d.templates.map((x: any) => (
          <View key={x._id} style={s.tplRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.rowName} numberOfLines={1}>{x.name}</Text>
              <View style={[s.rowMeta, { marginTop: 4 }]}>
                {x.status === 'published' ? <Chip label={`v${x.version}`} tint={TINT.green} /> : <Chip label="Draft" tint={TINT.amber} />}
                <CategoryChip category={x.category} />
                <Text style={s.rowDate}>{plural(x.issuedCount || 0, 'issued', 'issued')}</Text>
              </View>
            </View>
            {x.versionId ? <Btn label="Issue" icon="ribbon" onPress={() => issueFrom(x._id)} /> : null}
          </View>
        ))}
      </Panel>
    </>
  );
}

/* ── Register ────────────────────────────────────────────────────────────── */

function Register({ start, open, version }: { start: Record<string, string>; open: (id: string) => void; version: number }) {
  const [who, setWho] = useState(start.kind || 'all');
  const [q, setQ] = useState(start.q || '');
  const [dq, setDq] = useState(start.q || '');
  const [category, setCategory] = useState(start.category || '');
  const [batch, setBatch] = useState(start.batch || '');
  const [sort, setSort] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [sel, setSel] = useState<Map<string, any>>(new Map());
  const [sharing, setSharing] = useState(false);
  const ask = useRef(0);

  // A link (a tile, a batch just issued) starts the register again.
  useEffect(() => {
    setWho(start.kind || 'all'); setQ(start.q || ''); setDq(start.q || ''); setCategory(start.category || ''); setBatch(start.batch || ''); setSort('');
  }, [start]);
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 300); return () => clearTimeout(t); }, [q]);

  const query = useMemo(() => ({
    kind: ['student', 'teacher', 'staff'].includes(who) ? who : undefined, status: who === 'revoked' ? 'revoked' : undefined,
    q: dq || undefined, category: category || undefined, batch: batch || undefined, sort: sort || undefined, limit: LIMIT,
  }), [who, dq, category, batch, sort]);

  const load = useCallback(async (p: number) => {
    const n = ++ask.current;
    if (p === 1) setLoading(true); else setMore(true);
    try {
      const d = unwrap(await certRegister({ ...query, page: p }));
      if (n !== ask.current) return;
      setRows((r) => (p === 1 ? d.rows : [...r, ...d.rows]));
      setTotal(d.total); setPage(d.page); setPages(d.pages); setError('');
    } catch (err: any) { if (n === ask.current) setError(errText(err, 'The register could not be loaded')); }
    if (n === ask.current) { setLoading(false); setMore(false); }
  }, [query]);
  useEffect(() => { load(1); }, [load, version]);
  useEffect(() => { setSel(new Map()); }, [who, category, batch]);

  const filtered = !!(q || category || batch || sort);
  const selecting = sel.size > 0;
  const toggle = (c: any) => setSel((m) => { const n = new Map(m); if (n.has(c._id)) n.delete(c._id); else n.set(c._id, c); return n; });
  const shareMany = async () => {
    setSharing(true);
    await sharePdf(() => certsPdf([...sel.keys()]), `certificates-${new Date().toISOString().slice(0, 10)}-${sel.size}.pdf`, 'They could not be opened');
    setSharing(false);
  };

  return (
    <View>
      <SearchBar value={q} onChange={setQ} placeholder="Search name, number or title" />
      <View style={s.whoRow}>
        {WHO.map((w) => {
          const on = who === w.key;
          return (
            <TouchableOpacity key={w.key} onPress={() => setWho(w.key)} style={[s.whoChip, on && s.whoChipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Text style={[s.whoText, on && { color: '#fff' }]} numberOfLines={1}>{w.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <View style={s.two}>
        <View style={{ flex: 1 }}>
          <Select label="Category" value={category} placeholder="Every category"
            options={[{ value: '', label: 'Every category' }, ...Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))]} onChange={setCategory} />
        </View>
        <View style={{ flex: 1 }}>
          <Select label="Sort" value={sort} options={SORTS} onChange={setSort} />
        </View>
      </View>
      {batch ? <Note tint={TINT.indigo} icon="layers">Showing one batch — the certificates issued together.</Note> : null}
      <View style={s.listHead}>
        <Text style={s.listCount}>{loading && !rows.length ? 'Loading…' : plural(total, 'certificate')}</Text>
        {filtered ? (
          <TouchableOpacity onPress={() => { setQ(''); setCategory(''); setBatch(''); setSort(''); }} style={s.clear} accessibilityRole="button">
            <Ionicons name="close" size={14} color={Colors.primary} /><Text style={s.clearText}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {!selecting && rows.length > 1 ? <Text style={s.tip}>Press and hold a certificate to tick several.</Text> : null}

      {selecting ? (
        <View style={s.selBar}>
          <Text style={s.selText}>{count(sel.size)} selected</Text>
          <Btn label="Share as one PDF" icon="share-outline" kind="solid" busy={sharing} onPress={shareMany} />
          <TouchableOpacity onPress={() => setSel(new Map())} style={s.selClear} accessibilityRole="button" accessibilityLabel="Clear the selection">
            <Ionicons name="close" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      ) : null}

      {loading && !rows.length ? <LoaderView /> : error && !rows.length ? (
        <View style={{ alignItems: 'center' }}><Empty icon="cloud-offline-outline" text={error} /><Btn label="Try again" icon="refresh" onPress={() => load(1)} /></View>
      ) : !rows.length ? (
        <Empty icon="ribbon-outline" text={filtered ? 'Nothing matches — try another search or filter.' : who === 'revoked' ? 'No certificate has been revoked.' : 'No certificates in this year yet.'} />
      ) : (
        <>
          {rows.map((c) => (
            <CertRow key={c._id} c={c} selecting={selecting} ticked={sel.has(c._id)}
              onPress={() => (selecting ? toggle(c) : open(c._id))} onLongPress={() => toggle(c)} />
          ))}
          {page < pages ? (
            <TouchableOpacity style={s.moreBtn} onPress={() => load(page + 1)} disabled={more} accessibilityRole="button">
              {more ? <ActivityIndicator color={Colors.primary} size="small" /> : <Text style={s.moreText}>Show more ({count(rows.length)} of {count(total)})</Text>}
            </TouchableOpacity>
          ) : null}
        </>
      )}
    </View>
  );
}

/* ── The screen ──────────────────────────────────────────────────────────── */

export default function AdminCertificates() {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const firstTab = one(params.tab);
  const linkedIssue = !!(one(params.for) || one(params.template));
  const [tab, setTab] = useState(TABS.some((t) => t.key === firstTab) ? firstTab : linkedIssue ? 'issue' : 'overview');
  const [d, setD] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(one(params.open) || null);
  const [start, setStart] = useState<Record<string, string>>(() => ({
    kind: one(params.status) === 'revoked' ? 'revoked' : one(params.kind) || 'all', q: one(params.q), batch: one(params.batch), category: one(params.category),
  }));
  const [preset, setPreset] = useState<IssuePreset | null>(() => {
    const type = one(params.for);
    const template = one(params.template);
    if (type === 'student' || type === 'employee') return { type, person: one(params.person) || undefined };
    return template ? { template } : null;
  });
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      setD(unwrap(await certOverview()));
      setError('');
    } catch (err: any) {
      if (MODULE_BLOCKED_CODES.includes(err?.data?.code)) setDisabled(true);
      else setError(errText(err, 'Certificates could not be loaded'));
    } finally { setLoading(false); setRefreshing(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const changed = () => { setVersion((n) => n + 1); load(); };
  const go = (q: Record<string, string>) => { setStart({ kind: 'all', q: '', batch: '', category: '', ...q }); setTab('register'); };

  if (disabled) return (<><Stack.Screen options={{ title: 'Certificates' }} /><ModuleDisabled /></>);

  return (
    <>
      <Stack.Screen options={{ title: 'Certificates' }} />
      <ScrollView style={s.screen} contentContainerStyle={s.body} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); changed(); }} tintColor={Colors.primary} />}>
        <SegTabs tabs={TABS} active={tab} onChange={setTab} />

        {tab === 'overview' ? (
          loading && !d ? <LoaderView /> : !d && error ? (
            <View style={{ alignItems: 'center' }}><Empty icon="cloud-offline-outline" text={error} /><Btn label="Try again" icon="refresh" onPress={() => { setLoading(true); load(); }} /></View>
          ) : d ? (
            <>
              <Overview d={d} go={go} open={setOpenId} issueFrom={(id) => { setPreset({ template: id }); setTab('issue'); }} />
              <Note tint={TINT.slate} icon="desktop-outline">Templates are designed, and signatures, seal and numbering set, on the web — under Certificates.</Note>
            </>
          ) : null
        ) : null}

        {/* Mounted once opened, so a half-made batch survives a look at the register. */}
        <View style={tab === 'register' ? undefined : s.hidden}>
          <Register start={start} open={setOpenId} version={version} />
        </View>
        <View style={tab === 'issue' ? undefined : s.hidden}>
          <IssueFlow preset={preset} onIssued={changed} onSeeBatch={(batch) => go({ batch })} />
        </View>
      </ScrollView>
      <CertSheet id={openId} onClose={() => setOpenId(null)} onChanged={changed} />
    </>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background },
  body: { padding: Spacing.md, paddingBottom: 110 },
  hidden: { display: 'none' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 },
  tile: { flexBasis: '47%', flexGrow: 1, padding: 12, borderRadius: 16, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, minHeight: 104 },
  tileFull: { flexBasis: '100%' },
  tileMark: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { marginTop: 8, fontSize: 12, fontWeight: '700', color: Colors.textSecondary },
  tileValue: { marginTop: 2, fontSize: 24, fontWeight: '900', color: Colors.text },
  tileCap: { marginTop: 1, fontSize: 11.5, color: Colors.textSecondary },
  panel: { padding: 14, borderRadius: 16, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginBottom: 12 },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  panelIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center' },
  panelTitle: { fontSize: 15, fontWeight: '800', color: Colors.text },
  panelSub: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 1 },
  quiet: { fontSize: 13, color: Colors.textSecondary, paddingVertical: 6 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 140 },
  barCol: { flex: 1, alignItems: 'center', height: '100%' },
  barN: { fontSize: 10.5, fontWeight: '700', color: Colors.textSecondary, marginBottom: 3 },
  barTrack: { flex: 1, width: '100%', maxWidth: 26, justifyContent: 'flex-end', borderRadius: 6, backgroundColor: '#F1EDFB', overflow: 'hidden' },
  barFill: { width: '100%', borderRadius: 6, backgroundColor: '#7C3AED' },
  barM: { marginTop: 4, fontSize: 10.5, color: Colors.textSecondary },
  meter: { paddingVertical: 7, minHeight: 44, justifyContent: 'center' },
  meterHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 5 },
  meterLabel: { fontSize: 13, fontWeight: '600', color: Colors.text },
  meterN: { fontSize: 13, fontWeight: '800', color: Colors.text },
  meterTrack: { height: 8, borderRadius: 4, backgroundColor: '#F1EDFB', overflow: 'hidden' },
  meterFill: { height: '100%', borderRadius: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, marginTop: 8, minHeight: 64 },
  rowOn: { borderColor: Colors.primary, backgroundColor: '#F7F5FF' },
  rowName: { fontSize: 14, fontWeight: '800', color: Colors.text },
  rowLine: { marginTop: 1, fontSize: 12.5, color: Colors.text },
  rowMeta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 3 },
  rowNo: { fontSize: 11.5, fontWeight: '700', color: Colors.textSecondary, letterSpacing: 0.3 },
  rowDate: { fontSize: 11.5, color: Colors.textSecondary },
  tplRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border },
  // Five equal parts of one row — five chips at their own widths wrap on a 390pt phone.
  whoRow: { flexDirection: 'row', gap: 4, padding: 4, marginTop: 10, marginBottom: 4, borderRadius: 12, backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border },
  whoChip: { flex: 1, minHeight: 38, paddingHorizontal: 2, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  whoChipOn: { backgroundColor: Colors.primary },
  whoText: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },
  two: { flexDirection: 'row', gap: 10, marginTop: 6 },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 36 },
  listCount: { fontSize: 13, fontWeight: '800', color: Colors.text },
  clear: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingHorizontal: 8 },
  clearText: { fontSize: 12.5, fontWeight: '700', color: Colors.primary },
  tip: { fontSize: 11.5, color: Colors.textLight, marginBottom: 2 },
  selBar: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, paddingLeft: 14, borderRadius: 14, backgroundColor: '#1D1A54', marginTop: 6 },
  selText: { flex: 1, fontSize: 13.5, fontWeight: '800', color: '#fff' },
  selClear: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' },
  tick: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: '#C4B5FD', alignItems: 'center', justifyContent: 'center', marginHorizontal: 7 },
  tickOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  moreBtn: { marginTop: 12, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.surface },
  moreText: { fontSize: 13, fontWeight: '700', color: Colors.primary },
});
