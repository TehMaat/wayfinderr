/**
 * What the clients of the publishing module share (issue #205): requests spaced out under each
 * service's limits, a stop signal for every wait, and the errors a check tells apart.
 */

/** A service asked to slow down (HTTP 429): try again after retryAfterMs. */
export class RateLimitError extends Error {
  constructor(public service: string, public retryAfterMs: number) {
    super(`${service} rate limit reached, retrying in ${Math.round(retryAfterMs / 1000)} s`);
  }
}

/** What was asked does not exist on the service. */
export class NotFoundError extends Error {}

/** Waits ms, or throws when the signal stops it. */
export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('stopped'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, Math.max(0, ms));
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('stopped'));
    };
    signal?.addEventListener('abort', stop, { once: true });
  });

/** Spaces out the requests to a service: at most one every minIntervalMs, in the order asked. */
export class Pacer {
  private next = 0;
  constructor(public minIntervalMs: number) {}

  async wait(signal?: AbortSignal): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.minIntervalMs;
    if (at > now) await sleep(at - now, signal);
  }
}

/** Calls f again while the service asks to slow down, waiting what it asks. */
export const withRetry = async <T>(f: () => Promise<T>, signal?: AbortSignal, onWait?: (ms: number) => void): Promise<T> => {
  for (;;) {
    try {
      return await f();
    } catch (err) {
      if (!(err instanceof RateLimitError)) throw err;
      onWait?.(err.retryAfterMs);
      await sleep(err.retryAfterMs, signal);
    }
  }
};

/** Seconds of a Retry-After header, else the fallback. */
export const retryAfter = (header: string | null, fallbackMs: number): number => {
  const s = Number(header);
  return Number.isInteger(s) && s > 0 ? s * 1000 : fallbackMs;
};

/** The signal of a request: the caller's, stopped anyway after timeoutMs. */
export const requestSignal = (timeoutMs: number, signal?: AbortSignal): AbortSignal =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);

/** A fetch error without the URL, which may carry an API key. */
export const networkError = (service: string, err: unknown): Error => {
  const e = err as { name?: string; cause?: { code?: string; message?: string }; message?: string };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return err as Error;
  return new Error(`${service}: ${e?.cause?.code ?? e?.cause?.message ?? e?.message ?? 'request failed'}`);
};
