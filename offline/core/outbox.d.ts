/** Types for outbox.js — the file itself is plain JavaScript, shared word for word with the web app. */
export const MAX_SERVER_TRIES: number;

export type OpStatus = 'pending' | 'sending' | 'conflict' | 'failed';

/** A change waiting to reach the server. */
export interface SyncOp {
  id: string;
  seq: number;
  userId: string;
  type: string;
  method: string;
  url: string;
  data: any;
  params: Record<string, any> | null;
  headers: Record<string, string>;
  label: string;
  coalesceKey: string;
  base?: string;
  force?: boolean;
  status: OpStatus;
  attempts: number;
  serverTries: number;
  nextAt: number;
  createdAt: number;
  updatedAt: number;
  lastError: string;
  lastStatus: number;
  conflicts?: any[];
  asOf?: string;
  /** In a snapshot: it waits behind an earlier change to the same thing that needs the person. */
  held?: boolean;
}

export interface OutboxSnapshot {
  ops: SyncOp[];
  waiting: number;
  sending: boolean;
  failed: number;
  conflicts: number;
  total: number;
  others: number;
  paused: string;
  online: boolean;
}

export interface OutboxStorage {
  list(): Promise<any[]>;
  put(op: any): Promise<void>;
  remove(id: string): Promise<void>;
  log(entry: any): Promise<void>;
}

export interface OutboxEvent { type: string; op: SyncOp | null; answer?: any; [more: string]: any }

export interface EnqueueInput {
  type: string; method?: string; url: string; data?: any; params?: Record<string, any> | null;
  headers?: Record<string, string>; label?: string; coalesceKey?: string; base?: string | null; id?: string;
  merge?: (older: any, newer: any) => any;
  relabel?: (data: any) => string;
}

export interface Outbox {
  start(): Promise<void>;
  reload(): Promise<void>;
  enqueue(input: EnqueueInput): Promise<SyncOp>;
  flush(): Promise<void>;
  kick(ms?: number): void;
  retry(id: string): Promise<boolean>;
  retryAll(): Promise<void>;
  discard(id: string, why?: string): Promise<boolean>;
  resolve(id: string, choice: 'mine' | 'theirs'): Promise<boolean>;
  amend(id: string, change: { data: any; label?: string }): Promise<SyncOp | false>;
  setUser(id: string): void;
  setOnline(value: boolean, opts?: { settle?: number }): void;
  resume(): void;
  subscribe(fn: (snapshot: OutboxSnapshot) => void): () => void;
  snapshot(): OutboxSnapshot;
  waitingOps(type?: string): SyncOp[];
  readonly userId: string;
  readonly online: boolean;
  readonly paused: string;
  readonly busy: boolean;
}

export function createOutbox(opts: {
  storage: OutboxStorage;
  send: (op: SyncOp) => Promise<{ status: number; data: any; retryAfter?: number }>;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => any;
  clearTimer?: (t: any) => void;
  lock?: (run: () => Promise<void>) => Promise<void>;
  onEvent?: (e: OutboxEvent) => void;
}): Outbox;
