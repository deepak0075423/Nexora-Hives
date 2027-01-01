/**
 * Super Admin → Storage → Files, on the phone (Dec 2026).
 *
 * Every file the platform keeps, across all schools: which school it belongs
 * to, the folder it is in, how big it is and where it is kept. A file can be
 * looked at, opened or deleted here; the server checks the Super Admin role on
 * each of those, and a school's own people never reach this screen.
 *
 * The same list as the web's (school-frontend src/pages/super-admin/storage/
 * Files.jsx), with the same filters — applied as they are picked, searched as
 * it is typed. A figure on Configuration or a folder on Schools opens this
 * list already narrowed. Filtering, ordering and paging are the server's; the
 * screen holds the pages it has fetched.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Image, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as api from '@/api/superadmin.api';
import { Colors, Radius } from '@/constants/theme';
import { SearchBar } from '@/components/ui/kit';
import { openStoredFile, useStoredPicture } from '@/components/storage/files';
import {
  Screen, Lead, Facts, Fact, Btn, Acts, Blank, Muted, Sheet, Pick, FileMark, WhereBadge, Group, Attention, Ask,
  useLoad, useDebounced, useToast, fileGlyph, isPicture, bytes, count, plural, day, dayTime, errText, reason, roleWord, sectionWord, mono, BRAND,
} from '@/components/storage/parts';

const LIMIT = 25;
const PREVIEW_UP_TO = 8 * 1024 * 1024;

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'largest', label: 'Largest first' },
  { value: 'smallest', label: 'Smallest first' },
  { value: 'name', label: 'Name (A–Z)' },
];
const WHERES = [
  { value: '', label: 'Kept anywhere' },
  { value: 'zata', label: 'In Zata' },
  { value: 'local', label: 'On this server' },
  { value: 'waiting', label: 'Waiting to be filed' },
];

const ownerWord = (r: any) => (r.school ? r.school.name : r.owner === 'unclaimed' ? 'Unclaimed' : 'Platform');
const folderWord = (r: any) => [r.categoryLabel, sectionWord(r.section)].filter(Boolean).join(' › ');

/** The picture itself, shown in the file's sheet. A very large one is opened instead. */
function Preview({ file }: { file: any }) {
  const big = Number(file.size) > PREVIEW_UP_TO;
  const pic = useStoredPicture(big ? null : file._id);
  const [ready, setReady] = useState(false);
  if (big) return <Muted>A large picture — open it to see it.</Muted>;
  return (
    <View style={st.preview}>
      {pic.source ? (
        <Image source={pic.source} style={st.previewImg} resizeMode="contain" accessibilityLabel={file.name}
          onLoad={() => setReady(true)} onError={pic.onError} />
      ) : null}
      {!ready && !pic.failed ? <View style={st.previewWait}><ActivityIndicator color={BRAND} /></View> : null}
      {pic.failed ? <View style={st.previewWait}><Text style={st.previewFail}>{pic.failed}</Text></View> : null}
    </View>
  );
}

export default function StorageFilesScreen() {
  const p = useLocalSearchParams<{ school?: string; category?: string; where?: string; kind?: string }>();
  const insets = useSafeAreaInsets();
  const toast = useToast();

  // ── What is being looked for ───────────────────────────────────────────
  const [search, setSearch] = useState('');
  const term = useDebounced(search).trim();
  const [school, setSchool] = useState(String(p.school || ''));
  const [category, setCategory] = useState(String(p.category || ''));
  const [where, setWhere] = useState(String(p.where || ''));
  const [kind, setKind] = useState(String(p.kind || ''));
  const [sort, setSort] = useState('newest');
  const [more, setMore] = useState(!!(p.where || p.kind));

  // ── The pages fetched so far ───────────────────────────────────────────
  const [rows, setRows] = useState<any[]>([]);
  const [meta, setMeta] = useState<any>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const asked = useRef(0);
  const load = async (pg = 1) => {
    const mine = ++asked.current;
    setLoading(true); setError('');
    try {
      const r: any = await api.getStorageFiles({
        q: term || undefined, school: school || undefined, category: category || undefined,
        where: where || undefined, kind: kind || undefined, sort, page: pg, limit: LIMIT,
      });
      // An answer to an older question (a filter picked since) is dropped.
      if (mine !== asked.current) return;
      const list: any[] = Array.isArray(r?.data) ? r.data : [];
      setRows((old) => {
        if (pg === 1) return list;
        const have = new Set(old.map((x) => x._id));
        return [...old, ...list.filter((x) => !have.has(x._id))];
      });
      setMeta(r); setPage(pg);
    } catch (e) {
      if (mine === asked.current) setError(errText(e));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  };
  useEffect(() => { load(1); }, [term, school, category, where, kind, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the filters offer: the schools that keep files, and the folders and kinds the server names.
  const { data: schools } = useLoad<any[]>(api.getStorageSchools);
  const { data: overview } = useLoad<any>(api.getStorage);
  const schoolOptions = useMemo(() => [
    { value: '', label: 'All schools' },
    ...(Array.isArray(schools) ? schools : [])
      .filter((s) => s.files > 0 || String(s._id) === school)
      .sort((a, b) => (a.kind === 'school' ? 0 : 1) - (b.kind === 'school' ? 0 : 1) || String(a.name).localeCompare(String(b.name)))
      .map((s) => ({ value: String(s._id), label: s.kind === 'deleted' ? `${s.name} (${s.folder})` : s.name })),
  ], [schools, school]);
  const categories = [{ value: '', label: 'All folders' }, ...((overview?.categories || []) as any[]).map((c) => ({ value: c.key, label: c.label }))];
  const kinds = [{ value: '', label: 'All kinds' }, ...((overview?.kinds || []) as any[]).map((k) => ({ value: k.key, label: k.label }))];

  const hidden = [where, kind, sort !== 'newest' ? sort : ''].filter(Boolean).length;
  const anySet = !!search || !!school || !!category || !!where || !!kind || sort !== 'newest';
  const clear = () => { setSearch(''); setSchool(''); setCategory(''); setWhere(''); setKind(''); setSort('newest'); };

  // ── Several at once ────────────────────────────────────────────────────
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const startSelecting = (r?: any) => { setSelecting(true); setPicked(r ? [r._id] : []); };
  const stopSelecting = () => { setSelecting(false); setPicked([]); };
  const toggle = (r: any) => setPicked((x) => (x.includes(r._id) ? x.filter((id) => id !== r._id) : [...x, r._id]));
  const allPicked = rows.length > 0 && rows.every((r) => picked.includes(r._id));
  // A tick is for a row on screen: one that a new filter took away is let go.
  useEffect(() => { setPicked((x) => x.filter((id) => rows.some((r) => r._id === id))); }, [rows]);

  // ── One file: look at it, open it, delete it ───────────────────────────
  const [viewing, setViewing] = useState<any>(null);
  const [ask, setAsk] = useState<{ files: any[] } | null>(null);
  const [busy, setBusy] = useState('');
  const [openProblem, setOpenProblem] = useState('');
  const show = (r: any) => { setOpenProblem(''); setViewing(r); };

  const open = async (file: any) => {
    setBusy('open'); setOpenProblem('');
    try { await openStoredFile(file); } catch (e) { setOpenProblem(errText(e)); } finally { setBusy(''); }
  };

  const remove = async () => {
    const files = ask?.files || [];
    if (!files.length) return;
    setBusy('delete');
    try {
      const res: any = files.length === 1
        ? await api.deleteStorageFile(files[0]._id)
        : await api.deleteStorageFiles(files.map((x) => x._id));
      setAsk(null); setViewing(null); stopSelecting();
      toast.ok(res?.message || `${plural(files.length, 'file')} deleted`);
      load(1);
    } catch (e) {
      // Said where it can be seen: beside the file when its sheet is open, as a message otherwise.
      setAsk(null);
      if (viewing) setOpenProblem(errText(e)); else toast.bad(errText(e));
    } finally { setBusy(''); }
  };

  const asked_ = ask?.files || [];
  const question = (
    <Ask visible={!!ask} danger busy={busy === 'delete'} onClose={() => setAsk(null)} onConfirm={remove}
      title={asked_.length === 1 ? 'Delete this file' : `Delete ${plural(asked_.length, 'file')}`}
      confirmLabel={asked_.length === 1 ? 'Delete file' : `Delete ${plural(asked_.length, 'file')}`}
      message={asked_.length === 1
        ? `“${asked_[0].name}” is removed for good from ${asked_[0].where === 'zata' ? 'Zata' : 'this server'}. Whatever points at it — a profile, a document, a receipt — will show a missing file. This cannot be undone.`
        : `${plural(asked_.length, 'file')} are removed for good. Whatever points at them — a profile, a document, a receipt — will show a missing file. This cannot be undone.`} />
  );

  const total = Number(meta?.total || 0);
  const pages = Number(meta?.pages || 1);
  const first = loading && !rows.length && !meta;
  const [glyph, tone] = viewing ? fileGlyph(viewing.mime, viewing.name) : ['document-outline', 'slate' as const];

  return (
    <Screen title="Storage — Files" tab="files" loading={first} error={!rows.length && !meta ? error : ''} onRetry={() => load(1)} onRefresh={() => load(1)} toast={toast.node}
      bar={selecting ? (
        <View style={[st.bar, { paddingBottom: 10 + insets.bottom }]}>
          <Text style={st.barText} accessibilityLiveRegion="polite">{`${count(picked.length)} selected`}</Text>
          <Btn onPress={() => setPicked(allPicked ? [] : rows.map((r) => r._id))}>{allPicked ? 'None' : 'All'}</Btn>
          <Btn onPress={stopSelecting}>Cancel</Btn>
          <Btn kind="danger" icon="trash-outline" disabled={!picked.length} onPress={() => setAsk({ files: rows.filter((r) => picked.includes(r._id)) })}>Delete</Btn>
        </View>
      ) : undefined}>
      <Lead title="Files">
        Every file kept for every school. Deleting one here removes it for good — the record that points at it will show a missing file.
      </Lead>

      <SearchBar value={search} onChange={setSearch} placeholder="Search by file name…" />
      <Acts>
        <View style={st.pick}><Pick label="School" value={school} onChange={setSchool} options={schoolOptions} /></View>
        <View style={st.pick}><Pick label="Folder" value={category} onChange={setCategory} options={categories} /></View>
      </Acts>
      {more ? (
        <>
          <View style={{ height: 8 }} />
          <Acts>
            <View style={st.pick}><Pick label="Kept in" value={where} onChange={setWhere} options={WHERES} /></View>
            <View style={st.pick}><Pick label="Kind" value={kind} onChange={setKind} options={kinds} /></View>
          </Acts>
          <View style={{ height: 8 }} />
          <Acts><View style={st.pick}><Pick label="Order" value={sort} onChange={setSort} options={SORTS} /></View></Acts>
        </>
      ) : null}
      <View style={{ height: 10 }} />
      <Acts>
        <Btn icon="options-outline" onPress={() => setMore((v) => !v)}>{more ? 'Fewer filters' : `More filters${hidden ? ` (${hidden})` : ''}`}</Btn>
        {anySet ? <Btn icon="close" onPress={clear}>Clear</Btn> : null}
        {rows.length && !selecting ? <Btn icon="checkbox-outline" onPress={() => startSelecting()}>Select</Btn> : null}
      </Acts>
      <View style={st.countLine}>
        <Muted>{meta ? `${plural(total, 'file')}${total ? ` · ${bytes(meta.bytes)}` : ''}` : ' '}</Muted>
        {loading && rows.length ? <ActivityIndicator size="small" color={BRAND} /> : null}
      </View>

      {error && rows.length ? <Attention tone="bad" icon="alert-circle-outline" tint="red" title="The list could not be refreshed" actions={<Btn onPress={() => load(1)}>Try again</Btn>}>{error}</Attention> : null}

      {!loading && !rows.length && !error ? (
        <Blank icon="documents-outline" title={anySet ? 'No file matches that' : 'No files yet'}
          body={anySet ? 'Try fewer filters.' : 'Files appear here as schools upload them.'}
          action={anySet ? <Btn onPress={clear}>Clear the filters</Btn> : undefined} />
      ) : rows.map((r) => {
        const on = picked.includes(r._id);
        return (
          <TouchableOpacity key={r._id} style={[st.row, on && st.rowOn]} activeOpacity={0.75}
            onPress={() => (selecting ? toggle(r) : show(r))} onLongPress={() => (selecting ? toggle(r) : startSelecting(r))}
            accessibilityRole={selecting ? 'checkbox' : 'button'} aria-checked={selecting ? on : undefined}
            accessibilityLabel={selecting ? r.name : `${r.name}: details`}>
            <View style={st.rowTop}>
              {selecting
                ? <View style={[st.tick, on && st.tickOn]}>{on ? <Ionicons name="checkmark" size={15} color="#fff" /> : null}</View>
                : <FileMark mime={r.mime} name={r.name} />}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.name} numberOfLines={1} ellipsizeMode="middle">{r.name}</Text>
                <Text style={st.sub} numberOfLines={1}>{`${r.kindLabel} · ${bytes(r.size)}`}</Text>
              </View>
              <WhereBadge where={r.where} />
            </View>
            <View style={st.meta}>
              <Text style={st.owner} numberOfLines={1}>{`${ownerWord(r)} · ${folderWord(r)}`}</Text>
              <Text style={st.when} numberOfLines={1}>{`${day(r.uploadedAt)}${r.uploadedBy?.name ? ` · ${r.uploadedBy.name}` : ''}`}</Text>
            </View>
          </TouchableOpacity>
        );
      })}
      {meta && page < pages && rows.length ? (
        <Btn block onPress={() => load(page + 1)} disabled={loading}>{loading ? 'Loading…' : `Show more (${count(rows.length)} of ${count(total)})`}</Btn>
      ) : null}

      <Sheet visible={!!viewing} icon={glyph} tone={tone} busy={busy === 'delete'} onClose={() => setViewing(null)}
        title={viewing?.name || 'File'}
        subtitle={viewing ? `${bytes(viewing.size)} · ${viewing.kindLabel}` : undefined}
        footer={viewing ? (
          <>
            <Btn block kind="danger" icon="trash-outline" disabled={!!busy} onPress={() => setAsk({ files: [viewing] })}>Delete</Btn>
            <Btn block kind="primary" icon="open-outline" disabled={!!busy} onPress={() => open(viewing)}>{busy === 'open' ? 'Opening…' : 'Open'}</Btn>
          </>
        ) : undefined}>
        {viewing ? (
          <>
            <Acts><WhereBadge where={viewing.where} /></Acts>
            <View style={{ height: 10 }} />
            {openProblem ? <Attention tone="bad" icon="alert-circle-outline" tint="red" title="That did not work">{openProblem}</Attention> : null}
            {viewing.where === 'waiting' ? (
              <Attention tone="warn" icon="time-outline" tint="amber" title="Not filed yet">
                {`${viewing.error ? `${reason(viewing.error)}. ` : ''}It is safe on this server, opens normally, and is tried again every few minutes.`}
              </Attention>
            ) : null}
            {isPicture(viewing.mime) ? <Preview key={viewing._id} file={viewing} /> : null}
            <Group>Belongs to</Group>
            <Facts>
              <Fact k="School" v={viewing.school ? viewing.school.name
                : viewing.owner === 'unclaimed' ? 'Unclaimed — an older file that no record names' : 'The platform (no school)'} />
              <Fact k="Folder" v={folderWord(viewing)} />
              <Fact k="Kind" v={viewing.kindLabel} />
            </Facts>
            <Group>File</Group>
            <Facts>
              <Fact k="Size" v={bytes(viewing.size)} />
              <Fact k="Type" v={viewing.mime || undefined} />
              <Fact k="Uploaded" v={dayTime(viewing.uploadedAt) || undefined} />
              <Fact k="Uploaded by" v={viewing.uploadedBy ? [viewing.uploadedBy.name, roleWord(viewing.uploadedBy.role)].filter(Boolean).join(' · ') : undefined} />
            </Facts>
            <Group>Where it is</Group>
            <Facts>
              <Fact k="Kept in" v={viewing.where === 'zata' ? (viewing.earlier ? `Zata — the earlier bucket ${viewing.bucket}` : 'Zata') : 'This server'} />
              <Fact k="Path" v={<Text style={[st.path, mono]} selectable>{viewing.path}</Text>} />
              <Fact k="Address in the app" v={<Text style={[st.path, mono]} selectable>{viewing.address}</Text>} />
            </Facts>
            {/* Asked from inside the sheet: a second popup opens over the first only from within it. */}
            {question}
          </>
        ) : null}
      </Sheet>
      {viewing ? null : question}
    </Screen>
  );
}

const st = StyleSheet.create({
  pick: { flex: 1, minWidth: 140 },
  countLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, marginBottom: 8, minHeight: 18 },

  row: { backgroundColor: '#fff', borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border, padding: 12, marginBottom: 10 },
  rowOn: { borderColor: BRAND, backgroundColor: '#F5F5FF' },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  name: { fontSize: 13.5, fontWeight: '700', color: Colors.text },
  sub: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 2 },
  meta: { marginTop: 9, paddingTop: 9, borderTopWidth: 1, borderTopColor: Colors.divider, gap: 2 },
  owner: { fontSize: 12, fontWeight: '600', color: Colors.text },
  when: { fontSize: 11.5, color: Colors.textSecondary },
  tick: { width: 38, height: 38, borderRadius: 10, borderWidth: 1.5, borderColor: Colors.border, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: BRAND, borderColor: BRAND },

  bar: {
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingTop: 10,
    backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: Colors.border,
  },
  barText: { flex: 1, minWidth: 90, fontSize: 13.5, fontWeight: '700', color: Colors.text },

  preview: { height: 240, borderRadius: 12, borderWidth: 1, borderColor: Colors.divider, backgroundColor: '#F8FAFC', overflow: 'hidden', marginBottom: 4 },
  previewImg: { width: '100%', height: '100%' },
  previewWait: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 16 },
  previewFail: { fontSize: 12.5, color: Colors.textSecondary, textAlign: 'center' },
  // As wide as its column, so a long path breaks onto the next line instead of running out of it.
  path: { alignSelf: 'stretch', fontSize: 11.5, fontWeight: '600', color: Colors.text, textAlign: 'right' },
});
