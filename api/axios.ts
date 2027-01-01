import axios from 'axios';
import storage from '@/utils/storage';
import { viewYear } from '@/utils/yearView';
import { BASE_URL } from '@/constants/api';
import * as offline from '@/offline';
import { renewSession } from '@/offline/session';
import { userIdOfToken } from '@/offline/core/policy.js';
// Every change carries an operation id, so one whose answer was lost can be sent again safely.
import * as idempotency from '@/utils/idempotency';

export { BASE_URL };

const api = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
});

api.interceptors.request.use(async (config) => {
  const token = await storage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  // The academic year being looked at (the switcher in the header) — every
  // read is answered for that year. Absent = the school's active year.
  // (A request that names its own year — the offline layer reading a kept
  // screen again — keeps it.)
  const year = viewYear();
  const named = typeof config.headers.get === 'function' ? config.headers.get('X-Academic-Year') : (config.headers as any)['X-Academic-Year'];
  if (year && !named) config.headers['X-Academic-Year'] = year;
  // The Medical Room's "confirm it is you" token (an emailed code, 12 hours).
  if (String(config.url || '').startsWith('/medical/')) {
    const up = await storage.getItem('medicalStepUp').catch(() => null);
    if (up) config.headers['X-Medical-Step-Up'] = up;
  }
  // Offline: a read is answered from what this device kept, and a change that
  // may be made offline is queued (offline/index.ts). Online it only gives
  // such a change its operation id.
  const out = await offline.beforeRequest(config);
  // A change the queue did not take as its own gets its operation id here (utils/idempotency.ts).
  try { if (token) idempotency.stamp(out, !!(offline.net as any).serverSync); } catch { /* never in the way of a request */ }
  return out;
});

/**
 * A read that got no answer is asked once more when that may have been one
 * dropped connection: a GET, not one that timed out (the server is slow, and
 * asking again doubles the wait) or was cancelled, not already repeated, and
 * not the offline layer's own reading. (school-frontend/src/api/axios.js has
 * the same rule.)
 */
const ASK_AGAIN_AFTER = 600;
function worthAskingAgain(err: any): boolean {
  const c = err.config;
  if (!c || c._again || c.offline === false || c.fromQueue) return false;
  if (String(c.method || 'get').toLowerCase() !== 'get') return false;
  return err.code !== 'ERR_CANCELED' && err.code !== 'ECONNABORTED' && err.code !== 'ETIMEDOUT';
}

/** The session is over (the server refused to renew it): the tokens go, and the app is told. */
async function endSession() {
  const token = await storage.getItem('token').catch(() => null);
  await storage.deleteItem('token');
  await storage.deleteItem('refreshToken');
  offline.sessionEnded(userIdOfToken(token));
}

/** "Already being saved" answers are waited out this many times before the screen is told. */
const BUSY_TRIES = 3;

api.interceptors.response.use(
  (res) => { idempotency.answered(res.config); return offline.afterResponse(res); },
  async (err) => {
    const status = err.response?.status;
    // Answered or not? An answered change is settled; one with no answer keeps its
    // operation id, so pressing Save again cannot apply it twice.
    if (err.response) idempotency.answered(err.config);
    else if (err.code !== 'ERR_CANCELED') idempotency.lost(err.config);
    // The same change is still being saved by its first sending: wait a moment and ask
    // again — the server then hands back the first answer.
    if (status === 409 && err.response?.data?.code === 'SYNC_IN_PROGRESS' && err.config?._idem && !err.config.fromQueue
      && (err.config._busy || 0) < BUSY_TRIES) {
      err.config._busy = (err.config._busy || 0) + 1;
      const wait = Math.min(5, Number(err.response.headers?.['retry-after']) || 2) * 1000;
      await new Promise<void>((resolve) => { setTimeout(resolve, wait); });
      return api(err.config);
    }

    // Network error — no response received at all (server down, wrong IP, timeout)
    if (!err.response) {
      // What this device kept stands in where it can: a screen read before, or
      // a change now waiting to be sent.
      const stood = await offline.afterFailure(err);
      if (stood.body !== undefined) return stood.body;
      // Nothing kept to stand in, and the server check did not find the line
      // down (that would have come back as `stood.message`): asked once more,
      // quietly, before the screen is told. One dropped connection on a shaky
      // line should not cost a person an error and a "Try again".
      if (!stood.message && worthAskingAgain(err)) {
        err.config._again = true;
        await new Promise<void>((resolve) => { setTimeout(resolve, ASK_AGAIN_AFTER); });
        return api(err.config);
      }
      // A file that is still on its way when time runs out is a slow line, not a server that is down.
      const upload = typeof FormData !== 'undefined' && err.config?.data instanceof FormData;
      const networkMsg =
        stood.message
          ? stood.message
          : err.code === 'ECONNABORTED'
            ? (upload ? 'The upload took too long and was stopped — try again, or send fewer files at a time' : 'Request timed out. Is the backend running?')
            : `Cannot connect to server (${BASE_URL}). Check that the backend is running and reachable.`;
      return Promise.reject({ message: networkMsg, status: 0, data: null, offline: !!stood.offline });
    }

    offline.afterRefusal(err.response);

    const message = err.response?.data?.message || 'Something went wrong';
    const url = err.config?.url || '';
    const isAuthEndpoint = url.includes('/auth/login') || url.includes('/auth/refresh');

    if (status === 401 && !isAuthEndpoint && !err.config._retry) {
      err.config._retry = true;
      const renewed = await renewSession();
      if (renewed === 'ok') {
        const token = await storage.getItem('token');
        err.config.headers.Authorization = `Bearer ${token}`;
        return api(err.config);
      }
      // The server could not be asked (no network, a bad moment): the session
      // is NOT over — nothing is thrown away, and the next request tries again.
      if (renewed === 'offline') {
        return Promise.reject({ message: 'Could not reach the server to continue your session — try again in a moment', status: 0, data: null, offline: !offline.net.online });
      }
      await endSession();
    }

    // The school this session belongs to was switched off. Every subsequent
    // request would fail the same way, so clear the credentials here — the app
    // drops back to the login screen, where the message explains why.
    if (status === 403 && err.response?.data?.code === 'SCHOOL_INACTIVE' && !isAuthEndpoint) {
      await endSession();
    }

    return Promise.reject({ message, status, data: err.response?.data });
  },
);

// How the offline layer reads a screen again after a queued change was sent.
offline.connect({ get: (url, params, headers) => api.get(url, { params, headers }) });

export default api;
