import { AsyncLocalStorage } from 'async_hooks';

/**
 * Who made the request being handled (issue #183): the logger adds `user` to every line
 * written while handling it, also in the work it starts (async calls keep the context).
 */
const context = new AsyncLocalStorage<{ user: string }>();

export const runAsUser = <T>(user: string, run: () => T): T => context.run({ user }, run);

export const currentUser = (): string | undefined => context.getStore()?.user;
