/**
 * The messages between the main thread and the worker thread of the publishing module
 * (issue #205): the main thread starts it with the settings, wakes it and stops it; the worker
 * tells the state of the check and writes its log through the main thread.
 */
import type { CheckState } from './checker.js';
import type { PublishSettings } from './settings.js';

export interface WorkerData {
  settings: PublishSettings;
  /** Minutes after midnight of the nightly check. */
  at: number;
  tmdb: { key: string; url: string; language: string };
}

export type ToWorker = { type: 'wake'; kinds: string[] } | { type: 'stop' };

export type FromWorker =
  | { type: 'state'; state: CheckState }
  | { type: 'log'; level: 'debug' | 'info' | 'warn' | 'error'; obj: Record<string, unknown>; msg: string };
