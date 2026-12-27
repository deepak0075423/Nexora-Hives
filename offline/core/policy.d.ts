/** Types for policy.js — the file itself is plain JavaScript, shared word for word with the web app. */
export function uuid(): string;
export const BACKOFF: { base: number; max: number };
export function backoffMs(attempts: number, opts?: { base?: number; max?: number; random?: () => number }): number;
export type Verdict = { outcome: 'done' | 'retry' | 'auth' | 'conflict' | 'failed'; wait?: number; offline?: boolean };
export function classify(answer: { status?: number; data?: any; retryAfter?: number } | null | undefined): Verdict;
export function paramString(params?: Record<string, any> | null): string;
export function splitUrl(url?: string, params?: Record<string, any> | null): { path: string; query: string; params: Record<string, any> };
export function cacheKey(k: { userId: string; year?: string; url?: string; params?: Record<string, any> | null }): string;
export const NEVER_KEPT: RegExp[];
export const MAX_KEPT: number;
/** Does this answer (its JSON text) carry a credential — a password hash, a one-time code, a token, a gateway or mail secret? */
export function carriesCredential(text: unknown): boolean;
/** May this answer be kept on the device? Not an empty one, an oversized one, or one with a credential in it. */
export function keepable(text: unknown): boolean;
export function cacheable(req: { method?: string; url?: string; responseType?: string; noCache?: boolean }): boolean;
export const KEEP: { maxEntries: number; maxBytes: number; maxAgeMs: number };
export function evictions(
  entries: { key: string; size?: number; usedAt?: number; savedAt?: number }[],
  limits?: { now?: number; maxEntries?: number; maxBytes?: number; maxAgeMs?: number },
): string[];
export function tokenExpiry(token?: string | null): number;
export function userIdOfToken(token?: string | null): string;
export const OFFLINE_SAVED: string;
export const OFFLINE_NEEDS_CONNECTION: string;
export const OFFLINE_NOT_SAVED_HERE: string;
export const OFFLINE_NO_ROOM: string;
