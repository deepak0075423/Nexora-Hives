/**
 * Super Admin → Storage → Schools, on the phone (Dec 2026).
 *
 * What each school keeps: how many files, how much room they take, and where
 * they are. Every school is listed, also one that has kept nothing yet — its
 * folder is made with its first file. Files that belong to no school (the
 * platform's own), files left by a school that was deleted, and older files
 * that no record names ("unclaimed") have a row too.
 *
 * A row opens the school's folders; from there, its files. The same list as
 * the web's (school-frontend src/pages/super-admin/storage/Schools.jsx).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Image, StyleSheet, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as api from '@/api/superadmin.api';
import { Colors, Radius } from '@/constants/theme';
import { SearchBar } from '@/components/ui/kit';
import { schoolLogoUrl } from '@/utils/branding';
import {
  Screen, Lead, Pill, Facts, Fact, Btn, Acts, Blank, Muted, Sheet, Pick, Mark, Group, Attention,
  useLoad, useReloadOnReturn, bytes, count, plural, day, mono, TINT, type Tone,
} from '@/components/storage/parts';

const FILES = '/modules/super/storage-files';
const PAGE = 20;

const SORTS = [
  { value: 'size', label: 'Largest first' },
  { value: 'files', label: 'Most files first' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'recent', label: 'Latest upload first' },
];
const ORDER: Record<string, (a: any, b: any) => number> = {
  size: (a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name),
  files: (a, b) => b.files - a.files || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name),
  recent: (a, b) => String(b.lastUpload || '').localeCompare(String(a.lastUpload || '')) || a.name.localeCompare(b.name),
};

const TINT_OF: Record<string, Tone> = { Students: 'indigo', Teachers: 'green', Documents: 'blue', Assignments: 'violet', Other_Files: 'slate' };
const GLYPH: Record<string, any> = {
  Students: 'school-outline', Teachers: 'people-outline', Documents: 'document-text-outline',
  Assignments: 'clipboard-outline', Other_Files: 'documents-outline',
};

/** A school's logo, or the mark of what the row is when it is not a school. */
function SchoolMark({ s, size = 40 }: { s: any; size?: number }) {
  const [broken, setBroken] = useState(false);
  const logo = s.kind === 'school' ? schoolLogoUrl(s) : null;
  if (logo && !broken) {
    return <Image source={{ uri: logo }} onError={() => setBroken(true)} style={{ width: size, height: size, borderRadius: 10, backgroundColor: '#F1F5F9' }} resizeMode="contain" />;
  }
  if (s.kind === 'school') return <Mark icon="business-outline" tone="indigo" size={size} />;
  return <Mark icon={s.kind === 'platform' ? 'layers-outline' : 'archive-outline'} tone={s.kind === 'platform' ? 'indigo' : 'slate'} size={size} />;
}

/** Where a school's files are: all in one place, or how many in each. */
function Kept({ s }: { s: any }) {
  if (!s.files) return null;
  if (s.inZata && s.onServer) return <Pill tone="violet">{`${count(s.inZata)} in Zata · ${count(s.onServer)} here`}</Pill>;
  return <Pill tone={s.inZata ? 'blue' : 'slate'}>{s.inZata ? 'Zata' : 'This server'}</Pill>;
}

function Flag({ s }: { s: any }) {
  if (s.kind === 'platform') return <Pill tone="indigo">Platform</Pill>;
  if (s.kind === 'deleted') return <Pill tone="amber">School deleted</Pill>;
  if (s.kind === 'unclaimed') return <Pill tone="amber">No record names them</Pill>;
  if (s.kind === 'school' && s.isActive === false) return <Pill tone="slate">Inactive</Pill>;
  return null;
}

export default function StorageSchoolsScreen() {
  const router = useRouter();
  const { data, loading, error, refetch, reload } = useLoad<any[]>(api.getStorageSchools);
  useReloadOnReturn(reload);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('size');
  const [shown, setShown] = useState(PAGE);
  const [viewing, setViewing] = useState<any>(null);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (Array.isArray(data) ? data : [])
      .filter((s) => !term || String(s.name).toLowerCase().includes(term) || String(s.folder || '').toLowerCase().includes(term) || String(s.code || '').toLowerCase().includes(term))
      .sort(ORDER[sort] || ORDER.size);
  }, [data, search, sort]);
  useEffect(() => { setShown(PAGE); }, [search, sort]);
  // The list also holds what is no school's: the platform's files, unclaimed ones, a deleted school's folder.
  const schoolRows = rows.filter((s) => s.kind === 'school').length;
  const otherRows = rows.length - schoolRows;
  const counted = [schoolRows || !otherRows ? plural(schoolRows, 'school') : '', otherRows ? plural(otherRows, 'other folder') : ''].filter(Boolean).join(' · ');

  /** The files of a school (or of the platform, a deleted school, the unclaimed ones), a folder of them when one is named. */
  const openFiles = (s: any, category?: string) => {
    setViewing(null);
    router.push({ pathname: FILES, params: { school: String(s._id), ...(category ? { category } : {}) } } as any);
  };

  return (
    <Screen title="Storage — Schools" tab="schools" loading={!data && loading} error={!data ? error : ''} onRetry={refetch} onRefresh={reload}>
      <Lead title="Schools">
        What each school keeps, and where. A school reaches only its own folder; the files that belong to no school are the platform’s, and older ones that no record names are kept as unclaimed.
      </Lead>

      <SearchBar value={search} onChange={setSearch} placeholder="Search by school or folder name…" />
      <Acts style={{ marginBottom: 12 }}>
        <View style={{ flex: 1, minWidth: 150 }}><Pick label="Order" value={sort} onChange={setSort} options={SORTS} /></View>
        {search ? <Btn icon="close" onPress={() => setSearch('')}>Clear</Btn> : null}
      </Acts>
      <Muted>{counted}</Muted>
      <View style={{ height: 8 }} />

      {!rows.length ? (
        <Blank icon="business-outline" title={search ? 'No school matches that' : 'No schools yet'}
          body={search ? 'Try a shorter name.' : 'Schools appear here once they are added.'} />
      ) : rows.slice(0, shown).map((s) => (
        <TouchableOpacity key={String(s._id)} style={st.row} activeOpacity={0.75} onPress={() => setViewing(s)}
          accessibilityRole="button" accessibilityLabel={`${s.name}: folders`}>
          <View style={st.rowTop}>
            <SchoolMark s={s} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.name} numberOfLines={2}>{s.name}</Text>
              <Text style={[st.folder, s.folder ? mono : null]} numberOfLines={1}>{s.folder ? `${s.folder}/` : 'Folder made with its first file'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={Colors.textLight} />
          </View>
          <View style={st.meta}>
            <Text style={st.figure}>{s.files ? `${plural(s.files, 'file')} · ${bytes(s.bytes)}` : 'No files yet'}</Text>
            <Kept s={s} />
            <Flag s={s} />
            {s.lastUpload ? <Text style={st.last}>Last upload {day(s.lastUpload)}</Text> : null}
          </View>
        </TouchableOpacity>
      ))}
      {rows.length > shown ? <Btn block onPress={() => setShown((n) => n + PAGE)}>{`Show more (${count(Math.min(shown, rows.length))} of ${count(rows.length)})`}</Btn> : null}

      <Sheet visible={!!viewing} icon="folder-open-outline" tone="indigo" onClose={() => setViewing(null)}
        title={viewing?.name || 'School folders'}
        subtitle={viewing ? (viewing.files ? `${plural(viewing.files, 'file')} · ${bytes(viewing.bytes)}` : 'No files yet') : undefined}
        footer={viewing ? (
          <>
            <Btn block onPress={() => setViewing(null)}>Close</Btn>
            <Btn block kind="primary" icon="documents-outline" disabled={!viewing.files} onPress={() => openFiles(viewing)}>See the files</Btn>
          </>
        ) : undefined}>
        {viewing ? (
          <>
            {viewing.kind === 'unclaimed' ? (
              <Attention icon="information-circle-outline" tint="blue" title="Older files that no record points to any more">
                Left behind when an upload was replaced or its record was deleted. No page shows them and only the Super Admin can manage them. Delete the ones that should not be kept.
              </Attention>
            ) : null}
            <Acts><Kept s={viewing} /><Flag s={viewing} /></Acts>
            <Group>Folder</Group>
            <Facts>
              <Fact k="Name" v={viewing.folder ? <Text style={[st.factMono, mono]}>{`${viewing.folder}/`}</Text> : 'Made with its first file'} />
              <Fact k="In Zata" v={viewing.files ? plural(viewing.inZata, 'file') : undefined} />
              <Fact k="On this server" v={viewing.files ? plural(viewing.onServer, 'file') : undefined} />
              <Fact k="Last upload" v={day(viewing.lastUpload) || undefined} />
            </Facts>
            <Group>Inside it</Group>
            <View style={{ marginTop: 6 }}>
              {(viewing.categories || []).map((cat: any) => {
                const t = TINT[TINT_OF[cat.key] || 'slate'];
                const Wrap: any = cat.files ? TouchableOpacity : View;
                return (
                  <Wrap key={cat.key} style={st.cat} activeOpacity={0.75} onPress={cat.files ? () => openFiles(viewing, cat.key) : undefined}
                    accessibilityRole={cat.files ? 'button' : undefined} accessibilityLabel={cat.files ? `${cat.label}: ${plural(cat.files, 'file')}` : undefined}>
                    <View style={[st.catIcon, { backgroundColor: t.soft }]}><Ionicons name={GLYPH[cat.key] || 'folder-outline'} size={17} color={t.fg} /></View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={st.catName}>{cat.label}</Text>
                      <Text style={st.catSub}>{cat.files ? `${plural(cat.files, 'file')} · ${bytes(cat.bytes)}` : 'Empty'}</Text>
                    </View>
                    {cat.files ? <Ionicons name="chevron-forward" size={16} color={Colors.textLight} /> : null}
                  </Wrap>
                );
              })}
            </View>
          </>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { backgroundColor: '#fff', borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border, padding: 12, marginBottom: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  name: { fontSize: 14, fontWeight: '700', color: Colors.text, lineHeight: 19 },
  folder: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: Colors.divider },
  figure: { fontSize: 12.5, fontWeight: '700', color: Colors.text },
  last: { fontSize: 11.5, color: Colors.textSecondary },
  factMono: { alignSelf: 'stretch', fontSize: 12, fontWeight: '600', color: Colors.text, textAlign: 'right' },
  cat: {
    flexDirection: 'row', alignItems: 'center', gap: 11, padding: 11, marginBottom: 8,
    backgroundColor: '#fff', borderWidth: 1, borderColor: Colors.border, borderRadius: 12,
  },
  catIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  catName: { fontSize: 13.5, fontWeight: '700', color: Colors.text },
  catSub: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 1 },
});
