export interface PollOptions<T> {
  /** How long to wait between reads. The API asks for every few seconds at most. */
  readonly intervalMs: number;
  /** When to give up. */
  readonly timeoutMs: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  /** Called with every value read, for progress output. */
  readonly onRead?: (value: T) => void;
}

export type PollResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly last: T | undefined };

/**
 * Reads with `read` until `done` holds, waiting `intervalMs` between reads, for up to
 * `timeoutMs`. Gives back the value that satisfied `done`, or the last one read.
 */
export async function pollUntil<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  options: PollOptions<T>,
): Promise<PollResult<T>> {
  const sleep = options.sleep ?? Bun.sleep;
  const now = options.now ?? Date.now;
  const deadline = now() + options.timeoutMs;
  let last: T | undefined;
  for (;;) {
    last = await read();
    options.onRead?.(last);
    if (done(last)) return { ok: true, value: last };
    if (now() + options.intervalMs > deadline) return { ok: false, last };
    await sleep(options.intervalMs);
  }
}
