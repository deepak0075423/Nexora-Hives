/**
 * Super Admin → Storage → Configuration, on the phone (Dec 2026).
 *
 * Where every school's files are kept: in Zata once it is connected, on the
 * server until then. The same screen as the web's (school-frontend
 * src/pages/super-admin/storage/Configuration.jsx), reading the same answer:
 * four figures that open what they count, whatever needs attention with the
 * button that deals with it, the connection, and how files are laid out.
 *
 * The connection is proven before it is saved (a small file is written to the
 * bucket, read back and removed), and the keys typed here are sealed on the
 * server and never sent back — the screen only says that one is saved.
 *
 * Connecting changes where NEW files go. The files already kept stay where
 * they are and keep opening; moving them is its own, explicit step, shown
 * with its progress and a way to stop it.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import * as api from '@/api/superadmin.api';
import { Colors } from '@/constants/theme';
import {
  Screen, Lead, Tiles, Tile, Panel, Pill, Facts, Fact, Btn, Acts, Attention, Ask, Sheet, Field, Pick, Entry, Tree, Point, LinkText, Muted,
  useLoad, useReloadOnReturn, useToast, bytes, count, plural, dayTime, errText, hostOf, reason,
} from '@/components/storage/parts';

const CUSTOM = 'custom';
const FILES = '/modules/super/storage-files';
const SCHOOLS = '/modules/super/storage-schools';

type Form = { place: string; endpoint: string; bucket: string; prefix: string; region: string; accessKeyId: string; secretAccessKey: string };
type FieldName = 'endpoint' | 'bucket' | 'prefix' | 'accessKeyId' | 'secretAccessKey';
const FIELDS: FieldName[] = ['endpoint', 'bucket', 'prefix', 'accessKeyId', 'secretAccessKey'];

/** The form as the saved connection fills it. Keys are never sent back, so those two start empty. */
const formOf = (c: any): Form => {
  const regions: any[] = c?.regions || [];
  const known = regions.find((r) => r.endpoint === c?.endpoint);
  return {
    place: c?.endpoint ? (known ? known.key : CUSTOM) : (regions[0]?.key || CUSTOM),
    endpoint: c?.endpoint || regions[0]?.endpoint || '',
    bucket: c?.bucket || '',
    prefix: c?.prefix || '',
    region: c?.region || '',
    accessKeyId: '',
    secretAccessKey: '',
  };
};

const MOVE_WORDS: Record<string, { doing: string; done: string }> = {
  to_zata:  { doing: 'Moving files to Zata…', done: 'moved to Zata' },
  to_local: { doing: 'Bringing files back to this server…', done: 'brought back to this server' },
};

export default function StorageConfigurationScreen() {
  const router = useRouter();
  const toast = useToast();
  const { data: o, loading, error, refetch, reload } = useLoad<any>(api.getStorage);
  const c = o?.connection;
  useReloadOnReturn(reload);

  // ── The connection form (a sheet) ──────────────────────────────────────
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(formOf(null));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [refusal, setRefusal] = useState('');            // a refusal that names no field
  const [tested, setTested] = useState<any>(null);       // { ok, message, region }
  const [busy, setBusy] = useState('');                  // which button is working
  const [ask, setAsk] = useState<'' | 'disconnect' | 'remove' | 'to_zata' | 'to_local'>('');

  const openForm = () => { setForm(formOf(c)); setProblems({}); setRefusal(''); setTested(null); setEditing(true); };

  const set = (field: keyof Form) => (value: string) => {
    setTested(null); setRefusal('');
    setProblems((p) => (p[field] ? { ...p, [field]: '' } : p));
    setForm((f) => {
      // Another endpoint is another store, with its own signing word to find:
      // the one worked out for the saved endpoint does not carry over.
      if (field === 'place') {
        const region = (c?.regions || []).find((r: any) => r.key === value);
        return { ...f, place: value, endpoint: region ? region.endpoint : '', region: '' };
      }
      if (field === 'endpoint') return { ...f, endpoint: value, region: f.region === (c?.region || '') ? '' : f.region };
      return { ...f, [field]: value };
    });
  };

  const base = formOf(c);
  const dirty = !!c && ((['place', 'endpoint', 'bucket', 'prefix', 'region'] as (keyof Form)[]).some((k) => form[k].trim() !== base[k].trim())
    || !!form.accessKeyId.trim() || !!form.secretAccessKey.trim());
  const env: Record<string, boolean> = c?.fromEnv || {};
  const filesInBucket: number = o?.zata?.files || 0;
  // While files are in the bucket it cannot be swapped for another: they would be left behind.
  const locked = !!c?.configured && filesInBucket > 0;

  const body = () => ({
    endpoint: form.endpoint.trim(), bucket: form.bucket.trim(), prefix: form.prefix.trim(), region: form.region.trim(),
    ...(form.accessKeyId.trim() ? { accessKeyId: form.accessKeyId.trim() } : {}),
    ...(form.secretAccessKey.trim() ? { secretAccessKey: form.secretAccessKey.trim() } : {}),
  });
  const check = () => {
    const p: Record<string, string> = {};
    if (!env.endpoint && !form.endpoint.trim()) p.endpoint = 'Enter the endpoint — for example https://idr01.zata.ai';
    if (!env.bucket && !form.bucket.trim()) p.bucket = 'Enter the bucket name';
    if (!env.accessKeyId && !c?.accessKeySet && !form.accessKeyId.trim()) p.accessKeyId = 'Enter the access key';
    if (!env.secretAccessKey && !c?.secretSet && !form.secretAccessKey.trim()) p.secretAccessKey = 'Enter the secret key';
    setProblems(p); setRefusal('');
    return !Object.keys(p).length;
  };
  /** A refusal that names a field is shown under that field; any other beside the buttons — or, with the form shut, as a message. */
  const refused = (e: any, inForm: boolean) => {
    const field = e?.data?.field;
    if (inForm && field && FIELDS.includes(field)) setProblems((p) => ({ ...p, [field]: errText(e) }));
    else if (inForm) setRefusal(errText(e));
    else toast.bad(errText(e));
  };
  const run = async (name: string, work: () => Promise<void>, inForm = false) => {
    setBusy(name);
    try { await work(); } catch (e) { refused(e, inForm); } finally { setBusy(''); }
  };

  const test = () => check() && run('test', async () => {
    const r: any = await api.testStorage(body());
    setTested(r?.data ?? r);
  }, true);
  const connect = () => check() && run('connect', async () => {
    // Nothing changed on a connection that is only switched off: switch the saved one back on.
    const res: any = c?.configured && !c?.enabled && !dirty ? await api.reconnectStorage() : await api.connectStorage(body());
    setEditing(false); setTested(null);
    toast.ok(res?.message || 'Connected');
    reload();
  }, true);
  const simple = (name: string, call: () => Promise<any>, fallback: string) => run(name, async () => {
    const res: any = await call();
    setAsk('');
    toast.ok(res?.message || fallback);
    reload();
  }).finally(() => setAsk(''));
  const recheck = () => run('check', async () => {
    const res: any = await api.checkStorage();
    const r = res?.data ?? res;
    if (r?.ok) toast.ok('The connection is working'); else toast.bad(r?.message || 'The connection is not working');
    reload();
  });
  const organise = () => run('organise', async () => {
    const res: any = await api.organiseStorage();
    toast.ok(res?.message || 'Done');
    reload();
  });
  const retry = () => run('retry', async () => {
    const res: any = await api.retryStorage();
    toast.plain(res?.message || 'Done');
    reload();
  });

  // ── A move in hand: watched until it ends, while this screen is in front ─
  const job = o?.job;
  const live = !!(job?.running || o?.organising);
  useFocusEffect(useCallback(() => {
    if (!live) return undefined;
    const t = setInterval(reload, 2000);
    return () => clearInterval(t);
  }, [live, reload]));
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && job && !job.running && job.finishedAt) {
      const words = MOVE_WORDS[job.direction] || MOVE_WORDS.to_zata;
      if (job.cancelled) toast.plain(`Stopped — ${plural(job.done, 'file')} ${words.done}`);
      else if (job.failed) toast.bad(`${plural(job.failed, 'file')} could not be moved${job.error ? ` — ${reason(job.error)}` : ''}`);
      else toast.ok(`${plural(job.done, 'file')} ${words.done}`);
    }
    wasRunning.current = !!job?.running;
  }, [job]); // eslint-disable-line react-hooks/exhaustive-deps

  const startMove = (direction: 'to_zata' | 'to_local') => simple('move', () => api.moveStorage(direction), 'Started');
  const stopMove = () => run('stop', async () => { await api.cancelStorageMove(); reload(); });

  if (!o || !c) {
    return <Screen title="File storage" tab="configuration" loading={loading} error={error} onRetry={refetch} toast={toast.node} />;
  }

  const inZata = o.storingIn === 'zata';
  const words = MOVE_WORDS[job?.direction] || MOVE_WORDS.to_zata;
  const percent = job?.total ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0;
  const strayHere = inZata && o.local.files > 0;                         // connected, but older files are still on this server
  const strayThere = !c.enabled && c.configured && o.zata.files > 0;     // disconnected, but files are still in the bucket
  const lastFailed = job && !job.running && !job.stalled && job.failed > 0
    ? `Last time ${plural(job.failed, 'file')} could not be moved${job.error ? ` — ${reason(job.error)}` : ''}. ` : '';
  const dot = c.connected ? (c.lastCheckOk === false ? '#DC2626' : '#16A34A') : c.unreadable ? '#DC2626' : c.configured ? '#D97706' : '#94A3B8';
  // With keys that cannot be opened the server no longer counts the connection as set up — but its endpoint
  // and bucket are still known, and files may still be in it.
  const known = !!(c.configured || (c.unreadable && c.bucket));
  const regionLabel = (c.regions || []).find((r: any) => r.endpoint === c.endpoint)?.label || 'Other';
  const hint = (name: string, text: string) => (env[name] ? 'Set in the server’s environment.' : text);
  const formNote = Object.values(problems).find(Boolean) || refusal;
  // A connection in use is being changed ("Save changes"); anything else is being connected — a first time,
  // one that was switched off, or one whose saved keys can no longer be opened.
  const inUse = !!(c.enabled && c.configured);

  return (
    <Screen title="File storage" tab="configuration" onRefresh={reload} toast={toast.node}>
      <Lead title="File storage">
        Every upload in every module is kept through one service — in Zata when it is connected, on this server when it is not. Each school has its own folder.
      </Lead>

      <Tiles>
        <Tile icon="documents-outline" tone="indigo" value={count(o.totals.files)} label="Files kept" caption={`${bytes(o.totals.bytes)} in all`}
          onPress={() => router.push(FILES as any)} />
        <Tile icon="school-outline" tone="green" value={count(o.totals.schools)} label="Schools with files" caption="Each in its own folder"
          onPress={() => router.push(SCHOOLS as any)} />
        <Tile icon="server-outline" tone="amber" value={count(o.local.files)} label="On this server" caption={bytes(o.local.bytes)}
          onPress={() => router.push({ pathname: FILES, params: { where: 'local' } } as any)} />
        <Tile icon="cloud-outline" tone="blue" value={count(o.zata.files)} label="In Zata" caption={c.configured || o.zata.files ? bytes(o.zata.bytes) : 'Not connected'}
          onPress={() => router.push({ pathname: FILES, params: { where: 'zata' } } as any)} />
      </Tiles>

      {/* ── What needs attention ── */}
      {c.unreadable ? (
        <Attention tone="bad" icon="alert-circle-outline" tint="red" title="The saved keys can no longer be opened"
          actions={<Btn kind="primary" onPress={openForm}>Enter the keys again</Btn>}>
          The server’s sealing key (STORAGE_SECRETS_KEY, or JWT_SECRET) changed after they were saved. Enter the access key and the secret key again.
        </Attention>
      ) : null}

      {job?.running ? (
        <Attention icon="repeat-outline" tint="indigo" title={words.doing} percent={percent}
          actions={<Btn onPress={stopMove} disabled={job.cancelled || busy === 'stop'}>{job.cancelled || busy === 'stop' ? 'Stopping…' : 'Stop'}</Btn>}>
          {`${count(job.done)} of ${plural(job.total, 'file')} · ${bytes(job.bytes)} of ${bytes(job.totalBytes)}${job.failed ? ` · ${count(job.failed)} could not be moved` : ''}. Files keep opening while this runs.`}
        </Attention>
      ) : null}

      {job?.stalled ? (
        <Attention tone="warn" icon="alert-circle-outline" tint="amber" title="The move stopped before it finished"
          actions={<Btn kind="primary" onPress={() => startMove(job.direction)} disabled={busy === 'move'}>{busy === 'move' ? 'Starting…' : 'Continue'}</Btn>}>
          The server restarted while files were being moved. The rest are where they were — nothing is lost.
        </Attention>
      ) : null}

      {!job?.running && !job?.stalled && strayHere ? (
        <Attention icon="server-outline" tint="amber"
          title={`${plural(o.local.files, 'file')} (${bytes(o.local.bytes)}) ${o.local.files === 1 ? 'is' : 'are'} still on this server`}
          actions={<Btn kind="primary" onPress={() => setAsk('to_zata')}>Move to Zata</Btn>}>
          {`${lastFailed}They were kept before Zata was connected and keep opening from here. Moving them puts everything in one place.`}
        </Attention>
      ) : null}

      {!job?.running && !job?.stalled && strayThere ? (
        <Attention icon="cloud-outline" tint="blue"
          title={`${plural(o.zata.files, 'file')} (${bytes(o.zata.bytes)}) ${o.zata.files === 1 ? 'is' : 'are'} still in Zata`}
          actions={<Btn kind="primary" onPress={() => setAsk('to_local')}>Bring back to this server</Btn>}>
          {`${lastFailed}They keep opening from the bucket while the connection is kept. Bring them back before removing the connection.`}
        </Attention>
      ) : null}

      {o.waiting.files > 0 ? (
        <Attention tone="warn" icon="time-outline" tint="amber"
          title={`${plural(o.waiting.files, 'file')} ${o.waiting.files === 1 ? 'is' : 'are'} waiting to be filed`}
          actions={(
            <>
              <Btn onPress={() => router.push({ pathname: FILES, params: { where: 'waiting' } } as any)}>See {o.waiting.files === 1 ? 'it' : 'them'}</Btn>
              <Btn kind="primary" onPress={retry} disabled={!!busy}>{busy === 'retry' ? 'Trying…' : 'Try again'}</Btn>
            </>
          )}>
          {`${o.waiting.error ? `${reason(o.waiting.error)}. ` : ''}${o.waiting.files === 1
            ? 'It is safe on this server and opens normally; it is tried again every few minutes.'
            : 'They are safe on this server and open normally; they are tried again every few minutes.'}`}
        </Attention>
      ) : null}

      {o.organising ? (
        <Attention icon="folder-open-outline" tint="indigo" title="Filing older files under their schools…">
          This reads every school’s records and can take a few minutes.
        </Attention>
      ) : o.unfiled.files > 0 ? (
        <Attention icon="folder-open-outline" tint="slate"
          title={`${plural(o.unfiled.files, 'older file')} (${bytes(o.unfiled.bytes)}) ${o.unfiled.files === 1 ? 'is' : 'are'} not filed yet`}
          actions={<Btn kind="primary" onPress={organise} disabled={!!busy}>{busy === 'organise' ? 'Filing…' : `File ${o.unfiled.files === 1 ? 'it' : 'them'}`}</Btn>}>
          {`Kept before school folders existed. Each goes under the school whose records name it; one that no record names goes under Unclaimed files, where it can be looked at, moved with the rest or deleted. Nothing changes for anyone who can open ${o.unfiled.files === 1 ? 'it' : 'them'} today.`}
        </Attention>
      ) : null}

      {/* ── The connection ── */}
      <Panel icon="cloud-outline" tone="blue" title="Zata connection" subtitle="An S3-compatible bucket at Zata. The bucket stays private — the app is its only reader.">
        <Pill tone={inZata ? 'green' : 'slate'}>{inZata ? 'New files go to Zata' : 'New files stay on this server'}</Pill>
        <View style={st.state}>
          <View style={[st.dot, { backgroundColor: dot }]} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={st.stateText}>
              {c.connected ? <>Connected to bucket <Text style={st.b}>{c.bucket}</Text> at <Text style={st.b}>{hostOf(c.endpoint)}</Text>{c.prefix ? <> (folder <Text style={st.b}>{c.prefix}</Text>)</> : null}.</>
                : c.unreadable ? `Not connected — the saved keys cannot be opened. New files are kept on this server${o.zata.files ? `, and the ${plural(o.zata.files, 'file')} in Zata cannot be opened until the keys are entered again` : ''}.`
                  : c.configured ? <>Disconnected. New files are kept on this server; the connection to bucket <Text style={st.b}>{c.bucket}</Text> is kept so the files still there keep opening.</>
                    : 'Not connected. Every file is kept on this server.'}
            </Text>
            {c.configured ? (
              <Text style={st.checked}>
                {c.lastCheckedAt ? `Last checked ${dayTime(c.lastCheckedAt)} — ${c.lastCheckOk ? 'working' : `failed: ${reason(c.lastCheckMessage)}`}. ` : ''}
                <LinkText onPress={recheck} disabled={busy === 'check'}>{busy === 'check' ? 'Checking…' : 'Check now'}</LinkText>
              </Text>
            ) : null}
          </View>
        </View>

        {known ? (
          <Facts>
            <Fact k="Region" v={regionLabel} />
            <Fact k="Endpoint" v={hostOf(c.endpoint)} />
            <Fact k="Bucket name" v={c.bucket} />
            <Fact k="Folder inside the bucket" v={c.prefix || 'The whole bucket'} />
            <Fact k="Access key" v={c.accessKeySet ? c.accessKeyHint : c.unreadable ? 'Cannot be opened' : 'Not saved'} />
            <Fact k="Secret key" v={c.secretSet ? 'Saved, sealed on the server' : c.unreadable ? 'Cannot be opened' : 'Not saved'} />
          </Facts>
        ) : (
          <Muted>Create a bucket in Zata, then connect it here with its access key and secret key.</Muted>
        )}

        {/* With keys that cannot be opened, the one button is on the note above. */}
        {c.configured || !c.unreadable ? (
        <Acts style={{ marginTop: 13 }}>
          {!c.configured ? <Btn kind="primary" icon="link-outline" onPress={openForm}>Connect Zata</Btn> : null}
          {c.configured && !c.enabled ? (
            <Btn kind="primary" onPress={() => simple('reconnect', api.reconnectStorage, 'Connected')} disabled={!!busy}>{busy === 'reconnect' ? 'Connecting…' : 'Reconnect'}</Btn>
          ) : null}
          {c.configured ? <Btn icon="create-outline" onPress={openForm} disabled={!!busy}>Change connection</Btn> : null}
          {c.enabled && c.configured ? <Btn onPress={() => setAsk('disconnect')} disabled={!!busy || !!job?.running}>Disconnect</Btn> : null}
          {!c.enabled && c.configured ? (
            <Btn onPress={() => setAsk('remove')} disabled={!!busy || filesInBucket > 0 || !!job?.running}>Remove connection</Btn>
          ) : null}
        </Acts>
        ) : null}
        {!c.enabled && c.configured && filesInBucket > 0 ? (
          <Text style={st.why}>Bring the files in Zata back to this server before removing the connection.</Text>
        ) : null}
      </Panel>

      {/* ── How files are kept ── */}
      <Panel icon="folder-outline" tone="indigo" title="How files are kept" subtitle={inZata ? 'In the Zata bucket' : 'On this server'}>
        <Tree lines={[
          [`${inZata ? `${c.bucket}${c.prefix ? `/${c.prefix}` : ''}` : 'uploads'}/`],
          ['├── School_Name/'],
          ['│   ├── Students/'],
          ['│   ├── Teachers/'],
          ['│   ├── Documents/'],
          ['│   ├── Assignments/'],
          ['│   └── Other_Files/'],
          ['├── Another_School/', 'the same five'],
          [`└── ${o.platformFolder}/`, 'no school’s files'],
        ]} />
        <Point>A school’s folder is made the first time one of its files is kept, and reused from then on. Renaming the school does not make a second one.</Point>
        <Point>The layout is the same on this server and in Zata, so moving files between them changes nothing for anyone.</Point>
        <Point>No folder is open to the internet. Every file is asked for through the app, which checks the school and the person’s role each time.</Point>
      </Panel>

      {/* ── The connection form ── */}
      <Sheet visible={editing} icon="cloud-outline" tone="blue" busy={!!busy} onClose={() => setEditing(false)}
        title={c.configured ? 'Change the Zata connection' : c.unreadable ? 'Enter the Zata keys again' : 'Connect Zata'}
        subtitle="Proven before it is saved: a small file is written to the bucket, read back and removed."
        footer={(
          <View style={{ flex: 1 }}>
            {formNote ? <Text style={st.formBad} accessibilityRole="alert">{formNote}</Text> : null}
            {!formNote && tested ? (
              <Text style={tested.ok ? st.formGood : st.formBad} accessibilityRole="alert">
                {tested.ok ? `${reason(tested.message)}. A file was written, read back and removed.` : tested.message}
                {tested.ok && tested.region && !form.region.trim() ? ` It signs with the region word “${tested.region}”, which is saved when you connect.` : ''}
              </Text>
            ) : null}
            <View style={st.formBtns}>
              <Btn block icon="pulse-outline" onPress={test} disabled={!!busy}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Btn>
              <Btn block kind="primary" onPress={connect} disabled={!!busy || (inUse && !dirty)}>
                {busy === 'connect' ? (inUse ? 'Saving…' : 'Connecting…') : inUse ? 'Save changes' : 'Connect'}
              </Btn>
            </View>
          </View>
        )}>
        <Field label="Region" required
          hint={env.endpoint ? 'Set in the server’s environment.' : locked ? `${plural(filesInBucket, 'file')} ${filesInBucket === 1 ? 'is' : 'are'} kept in this bucket — bring them back before changing it.` : 'Where the bucket was created in Zata.'}>
          {env.endpoint || locked
            ? <Entry value={regionLabel} onChange={() => {}} locked label="Region" />
            : <Pick label="Region" value={form.place} onChange={set('place')}
                options={[...(c.regions || []).map((r: any) => ({ value: r.key, label: r.label })), { value: CUSTOM, label: 'Other (enter the endpoint)' }]} />}
        </Field>
        <Field label="Endpoint" required error={problems.endpoint}
          hint={hint('endpoint', form.place === CUSTOM ? 'The storage host alone — no bucket, no path.' : 'Filled in from the region.')}>
          <Entry label="Endpoint" value={form.endpoint} onChange={set('endpoint')} placeholder="https://idr01.zata.ai"
            locked={!!env.endpoint || locked || form.place !== CUSTOM} />
        </Field>
        <Field label="Bucket name" required error={problems.bucket} hint={hint('bucket', 'Create the bucket in Zata first; it is not made from here.')}>
          <Entry label="Bucket name" value={form.bucket} onChange={set('bucket')} placeholder="school-files" locked={!!env.bucket || locked} />
        </Field>
        <Field label="Folder inside the bucket" error={problems.prefix}
          hint={hint('prefix', locked ? 'Optional. A change applies to new files; those already kept stay where they are.' : 'Optional — for a bucket this platform shares with something else.')}>
          <Entry label="Folder inside the bucket" value={form.prefix} onChange={set('prefix')} text="text" placeholder="Leave empty to use the whole bucket" locked={!!env.prefix} />
        </Field>
        <Field label="Access key" required error={problems.accessKeyId}
          hint={hint('accessKeyId', c.accessKeySet ? `Saved: ${c.accessKeyHint}. Type a new one to replace it.` : 'From Zata → Access keys.')}>
          <Entry label="Access key" value={form.accessKeyId} onChange={set('accessKeyId')} placeholder={c.accessKeySet ? 'Leave empty to keep the saved key' : ''} locked={!!env.accessKeyId} />
        </Field>
        <Field label="Secret key" required error={problems.secretAccessKey}
          hint={hint('secretAccessKey', c.secretSet ? 'Saved, sealed on the server and never shown again. Type a new one to replace it.' : 'Sealed on the server and never shown again.')}>
          <Entry label="Secret key" value={form.secretAccessKey} onChange={set('secretAccessKey')} secret placeholder={c.secretSet ? 'Leave empty to keep the saved key' : ''} locked={!!env.secretAccessKey} />
        </Field>
        <Field label="Signing region" hint={hint('region', 'Left empty, it is worked out when you test or connect. Fill it in only if Zata tells you a region word to sign with.')}>
          <Entry label="Signing region" value={form.region} onChange={set('region')} placeholder="Leave empty" locked={!!env.region} />
        </Field>
      </Sheet>

      <Ask visible={ask === 'disconnect'} danger busy={busy === 'disconnect'} onClose={() => setAsk('')}
        title="Disconnect Zata" confirmLabel="Disconnect"
        message={`New files will be kept on this server from now on.${filesInBucket ? ` ${plural(filesInBucket, 'file')} already in Zata ${filesInBucket === 1 ? 'stays' : 'stay'} there and ${filesInBucket === 1 ? 'keeps' : 'keep'} opening — the connection is kept for reading them.` : ''}`}
        onConfirm={() => simple('disconnect', api.disconnectStorage, 'Disconnected')} />
      <Ask visible={ask === 'remove'} danger busy={busy === 'remove'} onClose={() => setAsk('')}
        title="Remove the Zata connection" confirmLabel="Remove connection"
        message="The endpoint, the bucket name and the saved keys are deleted from this platform. Nothing in the bucket is touched."
        onConfirm={() => simple('remove', api.removeStorage, 'The connection was removed')} />
      <Ask visible={ask === 'to_zata'} busy={busy === 'move'} onClose={() => setAsk('')}
        title="Move files to Zata" confirmLabel="Start moving"
        message={`${plural(o.local.files, 'file')} (${bytes(o.local.bytes)}) ${o.local.files === 1 ? 'is' : 'are'} copied to the bucket one by one; each is removed from this server only once it is safely in Zata. Files keep opening while this runs, and you can stop it at any time.`}
        onConfirm={() => startMove('to_zata')} />
      <Ask visible={ask === 'to_local'} busy={busy === 'move'} onClose={() => setAsk('')}
        title="Bring files back to this server" confirmLabel="Start moving"
        message={`${plural(o.zata.files, 'file')} (${bytes(o.zata.bytes)}) ${o.zata.files === 1 ? 'is' : 'are'} copied back one by one; each is removed from the bucket only once it is safely here. Make sure this server has that much free space. You can stop it at any time.`}
        onConfirm={() => startMove('to_local')} />
    </Screen>
  );
}

const st = StyleSheet.create({
  state: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, marginTop: 11, marginBottom: 6 },
  dot: { width: 9, height: 9, borderRadius: 5, marginTop: 5 },
  stateText: { fontSize: 13, color: Colors.text, lineHeight: 19 },
  b: { fontWeight: '700' },
  checked: { fontSize: 12, color: Colors.textSecondary, marginTop: 4, lineHeight: 18 },
  why: { fontSize: 11.5, color: Colors.textSecondary, marginTop: 8, lineHeight: 16 },
  formBtns: { flexDirection: 'row', gap: 10 },
  formGood: { fontSize: 12.5, color: '#166534', backgroundColor: '#F0FDF4', borderColor: '#BBF7D0', borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 10, lineHeight: 18 },
  formBad: { fontSize: 12.5, color: '#B91C1C', backgroundColor: '#FEF2F2', borderColor: '#FECACA', borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 10, lineHeight: 18 },
});
