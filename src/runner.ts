import { type ApiResponse, errorCode } from "./http";

/** Thrown by a step's checks: what was expected and what came back. */
export class StepFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StepFailure";
  }
}

export type StepOutcome = "pass" | "fail" | "skip";

export interface StepRecord {
  readonly name: string;
  readonly outcome: StepOutcome;
  readonly ms: number;
  readonly detail?: string;
}

export interface Runner {
  /**
   * Runs one step and prints its outcome. A step that throws fails, and the run goes on. Returns
   * the step's value, or `undefined` when it failed or was skipped.
   */
  step<T>(name: string, run: () => Promise<T>): Promise<T | undefined>;
  /** Records a step that can't run, because something it depends on failed. */
  skip(name: string, reason: string): void;
  /** Prints a heading for a group of steps. */
  section(title: string): void;
  readonly records: readonly StepRecord[];
}

/** What the runner reports as it goes, for a display other than the terminal's lines. */
export type RunnerEvent =
  | { readonly kind: "section"; readonly title: string }
  | { readonly kind: "start"; readonly name: string }
  | { readonly kind: "end"; readonly record: StepRecord };

export interface RunnerOptions {
  readonly print?: (line: string) => void;
  readonly now?: () => number;
  readonly onEvent?: (event: RunnerEvent) => void;
}

export function createRunner(options: RunnerOptions = {}): Runner {
  const print = options.print ?? ((line: string) => console.log(line));
  const now = options.now ?? performance.now.bind(performance);
  const emit = options.onEvent ?? (() => {});
  const records: StepRecord[] = [];
  const record = (entry: StepRecord) => {
    records.push(entry);
    emit({ kind: "end", record: entry });
  };
  return {
    records,
    section(title) {
      emit({ kind: "section", title });
      print("");
      print(title);
    },
    skip(name, reason) {
      record({ name, outcome: "skip", ms: 0, detail: reason });
      print(`  SKIP  ${name}: ${reason}`);
    },
    async step(name, run) {
      const started = now();
      emit({ kind: "start", name });
      try {
        const value = await run();
        const ms = Math.round(now() - started);
        record({ name, outcome: "pass", ms });
        print(`  PASS  ${name} (${formatMs(ms)})`);
        return value;
      } catch (error) {
        const ms = Math.round(now() - started);
        const detail = error instanceof Error ? error.message : String(error);
        record({ name, outcome: "fail", ms, detail });
        print(`  FAIL  ${name} (${formatMs(ms)})`);
        for (const line of detail.split("\n")) print(`        ${line}`);
        return undefined;
      }
    },
  };
}

/** The closing summary, and whether every step passed. Skipped steps count as not passed. */
export function summarize(records: readonly StepRecord[]): { lines: string[]; passed: boolean } {
  const count = (outcome: StepOutcome) => records.filter((r) => r.outcome === outcome).length;
  const passed = count("fail") === 0 && count("skip") === 0;
  return {
    passed,
    lines: [
      "",
      `${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped`,
      passed ? "Every step passed." : "Not every step passed.",
    ],
  };
}

/**
 * Checks a response's status, and its error code when one is expected. Returns the body, so a
 * step can read on from it.
 */
export function expectStatus(res: ApiResponse, status: number, code?: string): unknown {
  const actualCode = errorCode(res.body);
  if (res.status !== status || (code !== undefined && actualCode !== code)) {
    const wanted = code === undefined ? `${status}` : `${status} ${code}`;
    throw new StepFailure(`expected ${wanted}, got ${res.status}\n${describeBody(res.body)}`);
  }
  return res.body;
}

/** Fails the step with `message` unless `condition` holds. */
export function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new StepFailure(message);
}

function describeBody(body: unknown): string {
  if (body === undefined) return "(no JSON body)";
  const text = JSON.stringify(body);
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

function formatMs(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
