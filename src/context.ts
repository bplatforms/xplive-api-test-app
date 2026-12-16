import type { Config } from "./config";
import type { ApiClient } from "./http";
import type { Runner } from "./runner";

/** What every group of steps shares. */
export interface RunContext {
  readonly config: Config;
  readonly api: ApiClient;
  readonly runner: Runner;
  /** Unique to this run, so idempotency keys and question text never collide with another run. */
  readonly runId: string;
  /** Prints progress during a long wait, between step lines. */
  readonly note: (line: string) => void;
  /** Asks the person running the test, and waits for their answer. */
  readonly ask: (question: string) => Promise<string>;
}

/** An idempotency key for one write of this run. */
export function writeKey(ctx: RunContext, label: string): string {
  return `test-app-${ctx.runId}-${label}`;
}
