/**
 * The session, as the offline layer needs it: who is signed in (read from the
 * token the app already keeps in the Keychain / Keystore — nothing new is
 * stored), and one shared way to renew it. Kept apart from api/axios.ts so the
 * queue's sender can use it without going through the app's request rules.
 */
import axios from 'axios';
import storage from '@/utils/storage';
import { BASE_URL } from '@/constants/api';
import { tokenExpiry, userIdOfToken } from './core/policy.js';

const read = async (k: string) => { try { return (await storage.getItem(k)) || ''; } catch { return ''; } };

export const sessionToken = () => read('token');
export const currentUserId = async () => userIdOfToken(await sessionToken());

/**
 * Whether the session can still be renewed. Offline nobody can ask the
 * server, but the renewal token says when it runs out — past that, the saved
 * screens are no longer this person's to open.
 */
export async function sessionLapsed(now = Date.now()) {
  const until = tokenExpiry(await read('refreshToken'));
  return until > 0 && until <= now;
}

export type Renewal = 'ok' | 'refused' | 'offline';
let renewing: Promise<Renewal> | null = null;

/**
 * Renew the session. One call at a time, however many requests were turned
 * away together.
 *   'ok'       a new token is in place
 *   'refused'  the server said no — the session is over
 *   'offline'  the server could not be asked (no network, or it is having a bad
 *              moment): the session is NOT over, try again later
 */
export function renewSession(): Promise<Renewal> {
  if (renewing) return renewing;
  const run = (async (): Promise<Renewal> => {
    const refreshToken = await read('refreshToken');
    if (!refreshToken) return 'refused';
    try {
      const res = await axios.post(`${BASE_URL}/auth/refresh`, { refreshToken }, { timeout: 20000 });
      const token = res?.data?.token;
      // Anything but a token (a proxy's page answering for the API, say) renews nothing.
      if (typeof token !== 'string' || token.split('.').length !== 3) return 'offline';
      // The account was switched while the server was being asked: this token is not the new account's.
      if ((await read('refreshToken')) !== refreshToken) return 'offline';
      await storage.setItem('token', token);
      return 'ok';
    } catch (e: any) {
      const status = e?.response?.status;
      return status === 400 || status === 401 || status === 403 ? 'refused' : 'offline';
    }
  })();
  renewing = run;
  run.finally(() => { if (renewing === run) renewing = null; }).catch(() => {});
  return run;
}
