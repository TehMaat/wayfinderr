/**
 * The messages between the main thread and the worker thread of the publishing module
 * (issue #205): the main thread starts it with the settings, wakes it and stops it; the worker
 * tells the state of the check and writes its log through the main thread.
 */
import type { CheckState } from './checker.js';
import type { FinderState } from './finder.js';
import type { PublishSettings } from './settings.js';

export interface WorkerData {
  settings: PublishSettings;
  /** Minutes after midnight of the nightly check. */
  at: number;
  tmdb: { key: string; url: string; language: string };
  /** Prowlarr for the plan (issue #206), null when it is not set. */
  prowlarr: { url: string; key: string; recheckMs: number } | null;
}

export type ToWorker =
  | { type: 'wake'; kinds: string[] }
  | { type: 'stop' }
  // The plan (issue #206): read the tracker now, search films now, search the full discs of one
  | { type: 'plan-tracker' }
  | { type: 'plan-search'; planIds: string[] }
  | { type: 'plan-discs'; planId: string };

export type FromWorker =
  | { type: 'state'; state: CheckState }
  | { type: 'prowlarr'; state: FinderState }
  // Films of the plan, the uploads on the tracker or the full discs changed: the page reads them again
  | { type: 'plan-changed' }
  | { type: 'log'; level: 'debug' | 'info' | 'warn' | 'error'; obj: Record<string, unknown>; msg: string };
