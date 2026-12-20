/**
 * A kept file, read for the Super Admin on the phone (Dec 2026).
 *
 * The Storage screens never open a file by its address. They ask
 * GET /super-admin/storage/files/:id/content, which checks the Super Admin's
 * session and reads the file from wherever it is kept (Zata, or the server) —
 * so the session goes in a header and the address is never handed to a
 * browser, where it would sit in the history.
 *
 *   openStoredFile    fetches the file into the app's own cache and hands that
 *                     copy to the phone ("Open with…", Quick Look, Save to
 *                     Files); in a browser it is saved as a download.
 *   useStoredPicture  an <Image> source for a picture: the session in a header
 *                     on the phone, the bytes as an object URL in a browser
 *                     (an <img> there cannot send a header).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import api, { BASE_URL } from '@/api/axios';
import storage from '@/utils/storage';
import { storageFilePath } from '@/api/superadmin.api';

export type StoredFile = { _id: string; name?: string; mime?: string; size?: number };

const sessionHeaders = async (): Promise<Record<string, string>> => {
  const token = await storage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/** A signed-in request through the app's own client, which renews a session that has run out (api/axios). */
const renewSession = () => api.get('/auth/me').then(() => true).catch(() => false);

const problem = (status: number) => (status === 404 ? 'The file is missing from storage'
  : status === 403 ? 'Only a Super Admin can open this file'
    : status === 401 ? 'Sign in again to open this file'
      : 'The file could not be opened');

const safeName = (name?: string) => String(name || 'file').replace(/[^A-Za-z0-9._-]+/g, '-').slice(-80) || 'file';

/** The file's bytes in a browser, asked for with the session — once more after renewing it. */
async function fetchBlob(path: string): Promise<Blob> {
  let res = await fetch(`${BASE_URL}${path}`, { headers: await sessionHeaders() });
  if (res.status === 401 && await renewSession()) res = await fetch(`${BASE_URL}${path}`, { headers: await sessionHeaders() });
  if (!res.ok) throw new Error(problem(res.status));
  return res.blob();
}

/** Fetch a kept file and hand it to the phone (in a browser: save it). */
export async function openStoredFile(file: StoredFile): Promise<void> {
  const path = storageFilePath(file._id, true);
  const name = safeName(file.name);

  if (Platform.OS === 'web') {
    const href = URL.createObjectURL(await fetchBlob(path));
    const a = document.createElement('a');
    a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
    return;
  }

  const url = `${BASE_URL}${path}`;
  const target = `${FileSystem.cacheDirectory}${Date.now()}-${name}`;
  let out = await FileSystem.downloadAsync(url, target, { headers: await sessionHeaders() });
  if (out.status === 401 && await renewSession()) out = await FileSystem.downloadAsync(url, target, { headers: await sessionHeaders() });
  if (out.status !== 200) {
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
    throw new Error(problem(out.status));
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone cannot open files from the app');
  await Sharing.shareAsync(out.uri, { mimeType: file.mime || 'application/octet-stream', dialogTitle: file.name || 'File' });
}

type Source = { uri: string; headers?: Record<string, string> };

/**
 * A picture to show in place. `source` is null until it can be asked for;
 * `failed` says why it cannot be shown; hand `onError` to the <Image> — the
 * first failure renews the session and asks once more.
 */
export function useStoredPicture(id?: string | null) {
  const [source, setSource] = useState<Source | null>(null);
  const [failed, setFailed] = useState('');
  const retried = useRef(false);
  const held = useRef('');
  // Which picture is wanted now: an answer for one that was closed since is thrown away.
  const wanted = useRef(0);

  const release = () => { if (held.current) { URL.revokeObjectURL(held.current); held.current = ''; } };

  const load = useCallback(async () => {
    if (!id) return;
    const mine = wanted.current;
    setFailed('');
    try {
      const path = storageFilePath(id);
      if (Platform.OS === 'web') {
        const href = URL.createObjectURL(await fetchBlob(path));
        if (mine !== wanted.current) { URL.revokeObjectURL(href); return; }
        release();
        held.current = href;
        setSource({ uri: href });
      } else {
        // The header is part of the source, so a renewed session is a new source and the picture is asked for again.
        const headers = await sessionHeaders();
        if (mine === wanted.current) setSource({ uri: `${BASE_URL}${path}`, headers });
      }
    } catch (e: any) {
      if (mine !== wanted.current) return;
      setSource(null);
      setFailed(e?.message || 'The picture could not be shown');
    }
  }, [id]);

  useEffect(() => {
    retried.current = false;
    setSource(null);
    load();
    return () => { wanted.current += 1; release(); };
  }, [load]);

  const onError = useCallback(async () => {
    const mine = wanted.current;
    if (retried.current) { setSource(null); setFailed('The picture could not be shown'); return; }
    retried.current = true;
    const renewed = await renewSession();
    if (mine !== wanted.current) return;
    if (renewed) load();
    else { setSource(null); setFailed('Sign in again to see this picture'); }
  }, [load]);

  return { source, failed, onError };
}
