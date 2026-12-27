/** Types for registry.js — the file itself is plain JavaScript, shared word for word with the web app. */
import type { Outbox, SyncOp } from './outbox';

export function dayLabel(ymd?: string): string;

export interface Operation {
  type: string;
  method: string;
  path: string;
  reads?: string[];
  label(data: any, hint?: string): string;
  coalesceKey(data: any): string;
  shows?(body: any, op: SyncOp): boolean;
  overlay?(body: any, op: SyncOp): any;
  merge?(older: any, newer: any): any;
  withoutConflicts?(op: SyncOp): any;
}

export interface ReadRule {
  path: string;
  adjust?(body: any, ctx: { today: string }): any;
  build?(ctx: { params: Record<string, any>; saved: { body: any; savedAt: number }[]; today: string }): any;
  /** Reads worth having ahead; one marked `have` is the read in hand — remembered, not fetched. */
  warm?(body: any, ctx: { today: string }): { url: string; params?: Record<string, any>; have?: boolean }[];
}

export const OPERATIONS: Operation[];
export const READS: ReadRule[];
export function readFor(url?: string): ReadRule | null;
export function operationFor(req: { method?: string; url?: string }): Operation | null;
export function operationOfType(type?: string): Operation | null;
export function applyWaiting<T = any>(body: T, waiting: SyncOp[] | null | undefined): T;
export function keepTheirs(box: Pick<Outbox, 'amend' | 'resolve'>, op: SyncOp): Promise<boolean>;
export function registerBase(reg: any): string;
