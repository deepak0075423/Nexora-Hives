import { forgetChild } from '@/utils/childChoice';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import storage from '@/utils/storage';
import { clearOffline } from '@/utils/medicalOffline';
import { unregisterPush } from '@/utils/pushNotifications';
import { getMe, switchAccount as switchAccountApi } from '@/api/auth.api';
import { startFileAccess, stopFileAccess } from '@/utils/fileAccess';
import * as offline from '@/offline';
import { sessionLapsed } from '@/offline/session';
import { viewYear } from '@/utils/yearView';

// 'guest': an admission applicant — their pages are the school's admission
// portal on the web; the app shows them app/modules/applicant only.
export type UserRole = 'student' | 'teacher' | 'parent' | 'admin' | 'super-admin' | 'guest';

export interface User {
  _id: string;
  name: string;
  email: string;
  role: UserRole;
  isFirstLogin?: boolean;
  avatar?: string;
  /** The other schools / roles this same sign-in opens (server-supplied). */
  accounts?: {
    id: string; name: string; email: string; role: string; current?: boolean;
    school?: { _id: string; name: string; logo?: string; code?: string } | null;
  }[];
  school?: {
    name: string;
    _id: string;
    logo?: string;
    modules?: {
      attendance?: boolean;
      notification?: boolean;
      aptitudeExam?: boolean;
      result?: boolean;
      timetable?: boolean;
      holiday?: boolean;
      leave?: boolean;
      document?: boolean;
      library?: boolean;
      payroll?: boolean;
      fees?: boolean;
      chat?: boolean;
    };
  };
}

/** A signed-in account kept on the device for quick switching */
export interface SavedAccount {
  _id: string;
  name: string;
  email: string;
  role: UserRole;
  schoolName?: string;
  schoolLogo?: string;   // lets the sign-in screen show the school's own branding
  token: string;
  refreshToken: string;
}

// Backend uses school_admin / super_admin; normalize to our app's role names
function normalizeUser(raw: any): User {
  const roleMap: Record<string, UserRole> = {
    school_admin: 'admin',
    super_admin: 'super-admin',
  };
  return {
    ...raw,
    _id: raw._id ?? raw.id,
    role: roleMap[raw.role] ?? raw.role,
  };
}

const ACCOUNTS_KEY = 'accounts';

async function readAccounts(): Promise<SavedAccount[]> {
  try { return JSON.parse((await storage.getItem(ACCOUNTS_KEY)) ?? '[]'); }
  catch { return []; }
}
async function writeAccounts(list: SavedAccount[]) {
  await storage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
}

/**
 * The saved list without posts of THIS person that the server no longer offers.
 *
 * A post switched off at its school — a teacher who has moved to another school,
 * say — must not linger on the device's "Switch Account" sheet. The server's
 * `accounts` on the signed-in user is the list of posts that are still live, so
 * any saved entry for the same email that is not on it is dropped. Entries for
 * other people's logins on this device are left alone. An older server that
 * sends no `accounts` gives nothing to compare with, so nothing is removed.
 */
function withoutStalePosts(list: SavedAccount[], current: User | null): SavedAccount[] {
  if (!current?.accounts) return list;
  const live  = new Set([String(current._id), ...current.accounts.map(a => String(a.id))]);
  const email = String(current.email || '').toLowerCase();
  return list.filter(a => String(a.email || '').toLowerCase() !== email || live.has(String(a._id)));
}

/**
 * The server could not be asked — no network, a timeout, a busy or broken
 * moment — as opposed to "it said no". Only a "no" ends a session: a phone
 * opened in a lift, or a server restarting, must not sign anyone out.
 */
const notAnswered = (e: any) => {
  const st = Number(e?.status) || 0;
  return st === 0 || st === 408 || st === 429 || st >= 500;
};

const kept = (n: number) => `${n} change${n === 1 ? '' : 's'} you saved offline ${n === 1 ? 'is' : 'are'} kept on this device and will be sent`;

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  accounts: SavedAccount[];
  /** Something the sign-in screen has to say: the session ended, or the app cannot open offline yet. */
  notice: string;
  clearNotice: () => void;
  signIn: (token: string, refreshToken: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
  /** true: switched · false: that session is over (it was dropped) · 'offline': the server could not be asked, nothing changed. */
  switchAccount: (accountId: string) => Promise<boolean | 'offline'>;
  /** Change school / role inside this sign-in (server-side), not between saved logins. */
  switchPost: (accountId: string) => Promise<void>;
  addAccount: () => Promise<void>;
  removeAccount: (accountId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  // The person signed in, for the listeners below (they outlive a render).
  const userRef = useRef<User | null>(null);
  userRef.current = user;
  // A session that could not be opened because the server could not be asked: tried again when it can.
  const waitingForServer = useRef(false);

  const refreshAccounts = useCallback(async () => {
    setAccounts(await readAccounts());
  }, []);

  /**
   * The session is over — the server refused it, or it ran out while the
   * device was offline. What this person read goes from the device; what they
   * changed offline and have not sent stays, and is sent when they sign in
   * again (the sign-in screen says so).
   */
  const endSession = useCallback(async (userId: string, why = 'Your session has ended. Please sign in again.') => {
    const unsent = await offline.unsentCount(userId).catch(() => 0);
    await offline.forget(userId).catch(() => {});
    await storage.deleteItem('token');
    await storage.deleteItem('refreshToken');
    forgetChild();
    setUser(null);
    setNotice(unsent ? `Your session has ended. Sign in again — ${kept(unsent)} then.` : why);
  }, []);

  const loadUser = useCallback(async () => {
    const token = await storage.getItem('token');
    if (!token) { setLoading(false); return; }
    // Someone coming back: the account this device kept is shown at once, so
    // the app does not wait on the network to open. The server is still asked,
    // and its answer replaces what is shown — or ends the session, if it says
    // no. Not for a session that has run out: that one signs in again.
    let early: User | null = null;
    if (!userRef.current && !(await sessionLapsed())) {
      const keptMe: any = await offline.peek('/auth/me', { year: viewYear() || '' }).catch(() => null);
      if (keptMe?.user && (await storage.getItem('token')) === token) {
        early = normalizeUser(keptMe.user);
        setUser(early);
        setLoading(false);
      }
    }
    try {
      const data: any = await getMe();
      const fresh = normalizeUser(data.user);
      // Answered from what this device kept (offline). A session that has run
      // out in the meantime cannot be renewed: the kept screens are no longer
      // this person's to open.
      if (data?.$saved && (await sessionLapsed())) {
        await endSession(fresh._id);
        return;
      }
      waitingForServer.current = false;
      setUser(fresh);
      setNotice('');
      const saved = await readAccounts();
      const kept  = withoutStalePosts(saved, fresh);
      if (kept.length !== saved.length) { await writeAccounts(kept); setAccounts(kept); }
    } catch (e: any) {
      // The server could not be asked, and the session is still there: nobody
      // is signed out. Someone already in the app stays where they are; at
      // start, with nothing kept to open with, the app waits for the connection.
      if (notAnswered(e) && (await storage.getItem('token'))) {
        if (!userRef.current && !early) {
          waitingForServer.current = true;
          setNotice(await sessionLapsed()
            ? 'Your session has ended. Connect to the internet and sign in again.'
            : 'You are offline. You are still signed in — the app opens by itself when the connection is back.');
        }
        return;
      }
      await storage.deleteItem('token');
      await storage.deleteItem('refreshToken');
      // Shown from what the device kept, and the server says no: not theirs to see any more.
      if (early) await offline.forget(early._id).catch(() => {});
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [endSession]);

  useEffect(() => { loadUser(); refreshAccounts(); }, [loadUser, refreshAccounts]);

  // Whose changes the queue sends (offline/core/outbox.js): the person signed in, nobody else's.
  useEffect(() => { offline.setUser(user?._id ?? ''); }, [user?._id]);

  // The server refused to continue a session (api/axios.ts, or a queued change being sent).
  useEffect(() => offline.onSessionEnded((userId) => {
    const current = userRef.current;
    // Nobody signed in, or it was another saved account's session (one being switched to): not this one.
    if (!current || (userId && userId !== current._id)) return;
    endSession(current._id).catch(() => {});
  }), [endSession]);

  // The connection is back while the app was waiting to open: open it.
  useEffect(() => offline.net.subscribe((s) => {
    if (s.online && waitingForServer.current && !userRef.current) loadUser();
  }), [loadUser]);

  // Kept screens belong to the accounts saved on this device; anything else is left over, and goes.
  useEffect(() => {
    if (loading) return;
    const t = setTimeout(() => {
      readAccounts().then((list) => offline.keepOnlyFor([...list.map(a => a._id), userRef.current?._id || ''])).catch(() => {});
    }, 4000);
    return () => clearTimeout(t);
  }, [loading]);

  // Private uploads open with a file token while someone is signed in (utils/fileAccess).
  useEffect(() => {
    // An applicant has no private files here (the server refuses them a token).
    if (user?._id && user.role !== 'guest') startFileAccess();
    else if (!loading) stopFileAccess();
  }, [user?._id, user?.role, loading]);

  /** Upsert an entry in the saved-accounts registry */
  const upsertAccount = async (u: User, token: string, refreshToken: string) => {
    const list = await readAccounts();
    const entry: SavedAccount = {
      _id: u._id, name: u.name, email: u.email, role: u.role,
      schoolName: u.school?.name, schoolLogo: u.school?.logo, token, refreshToken,
    };
    const idx = list.findIndex(a => a._id === u._id);
    if (idx >= 0) list[idx] = entry; else list.push(entry);
    const kept = withoutStalePosts(list, u);
    await writeAccounts(kept);
    setAccounts(kept);
  };

  /** Save the ACTIVE tokens back into the registry (they rotate via refresh) */
  const snapshotActive = async (current: User | null) => {
    if (!current) return;
    const [token, refreshToken] = await Promise.all([
      storage.getItem('token'), storage.getItem('refreshToken'),
    ]);
    if (token && refreshToken) await upsertAccount(current, token, refreshToken);
  };

  const signIn = async (token: string, refreshToken: string, userData: User) => {
    const normalized = normalizeUser(userData);
    await storage.setItem('token', token);
    await storage.setItem('refreshToken', refreshToken);
    waitingForServer.current = false;
    setNotice('');
    setUser(normalized);
    await upsertAccount(normalized, token, refreshToken);
  };

  /** Sign out the CURRENT account (removes it from the registry) */
  const signOut = async () => {
    // This phone stops showing the account's notifications — while the session can still say so.
    await unregisterPush().catch(() => {});
    // Medical emergency cards saved for offline use leave with the account.
    await clearOffline().catch(() => {});
    // The child a parent was looking at is theirs alone.
    forgetChild();
    const leaving = user?._id || '';
    const unsent = leaving ? await offline.unsentCount(leaving).catch(() => 0) : 0;
    const list = (await readAccounts()).filter(a => a._id !== user?._id);
    await writeAccounts(list);
    setAccounts(list);
    await storage.deleteItem('token');
    await storage.deleteItem('refreshToken');
    waitingForServer.current = false;
    setUser(null);
    // What this account read leaves the device with it. What it changed
    // offline and has not sent stays — it is sent when it signs in again.
    if (leaving) await offline.forget(leaving).catch(() => {});
    await offline.keepOnlyFor(list.map(a => a._id)).catch(() => {});
    setNotice(unsent ? `${kept(unsent)[0].toUpperCase()}${kept(unsent).slice(1)} when you sign in again.` : '');
  };

  /** Keep the current account saved and go to login to add another */
  const addAccount = async () => {
    await snapshotActive(user);
    await storage.deleteItem('token');
    await storage.deleteItem('refreshToken');
    waitingForServer.current = false;
    setNotice('');
    setUser(null);
  };

  /** Activate a saved account's tokens and load its user */
  const switchAccount = async (accountId: string): Promise<boolean | 'offline'> => {
    await snapshotActive(user); // keep the outgoing account's fresh tokens
    const list = await readAccounts();
    const target = list.find(a => a._id === accountId);
    if (!target) return false;

    // Where the person is now — to come back to if the server cannot be asked.
    const [hereToken, hereRefresh] = await Promise.all([storage.getItem('token'), storage.getItem('refreshToken')]);
    await storage.setItem('token', target.token);
    await storage.setItem('refreshToken', target.refreshToken);
    try {
      const data: any = await getMe();
      const fresh = normalizeUser(data.user);
      if (data?.$saved && (await sessionLapsed())) throw { status: 401 };
      waitingForServer.current = false;
      setNotice('');
      setUser(fresh);
      await snapshotActive(fresh); // token may have rotated during getMe
      return true;
    } catch (e: any) {
      // The server could not be asked: that account's session is not over, so
      // it is not dropped — and the person stays in the account they were in.
      if (notAnswered(e)) {
        if (user && hereToken && hereRefresh) {
          await storage.setItem('token', hereToken);
          await storage.setItem('refreshToken', hereRefresh);
        } else {
          await storage.deleteItem('token');
          await storage.deleteItem('refreshToken');
        }
        return 'offline';
      }
      // Stale/expired session — drop this account and stay signed out of it
      const cleaned = (await readAccounts()).filter(a => a._id !== accountId);
      await writeAccounts(cleaned);
      setAccounts(cleaned);
      await storage.deleteItem('token');
      await storage.deleteItem('refreshToken');
      setUser(null);
      await offline.forget(accountId).catch(() => {});
      return false;
    }
  };

  /**
   * Move to another school or role held by THIS sign-in.
   *
   * Not the same thing as switchAccount above: that flips between separate
   * logins saved on this device, each with its own password. This asks the
   * server for a session on another post behind the one password already
   * proved — the person never signs out, and the device registry is updated so
   * the new post is the one saved under these tokens.
   */
  const switchPost = async (accountId: string) => {
    const res: any = await switchAccountApi(accountId);
    if (!res?.token || !res?.user) throw new Error('Could not switch account');
    const fresh = normalizeUser(res.user);
    await storage.setItem('token', res.token);
    await storage.setItem('refreshToken', res.refreshToken);
    setUser(fresh);
    // Same person, same sign-in: the device keeps ONE entry for it, now pointing
    // at the post just switched to. Keeping the outgoing post as a second entry
    // would put every school they had ever visited on the "Switch Account"
    // sheet — including ones that have since been switched off.
    const outgoing = user?._id;
    if (outgoing && outgoing !== fresh._id) {
      await writeAccounts((await readAccounts()).filter(a => a._id !== outgoing));
    }
    await upsertAccount(fresh, res.token, res.refreshToken);
    // The post just left is no longer saved on this device: what it read goes too.
    readAccounts().then((now) => offline.keepOnlyFor([...now.map(a => a._id), fresh._id])).catch(() => {});
  };

  const removeAccount = async (accountId: string) => {
    const list = (await readAccounts()).filter(a => a._id !== accountId);
    await writeAccounts(list);
    setAccounts(list);
    await offline.keepOnlyFor([...list.map(a => a._id), userRef.current?._id || '']).catch(() => {});
  };

  return (
    <AuthContext.Provider value={{
      user, loading, accounts,
      notice, clearNotice: () => setNotice(''),
      signIn, signOut, reload: loadUser,
      switchAccount, switchPost, addAccount, removeAccount,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be inside AuthProvider');
  return ctx;
}
