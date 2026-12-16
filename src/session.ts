import type { Config } from "./config";
import type { RunContext } from "./context";
import { createClient } from "./http";
import { newRunId, runAllSteps } from "./run";
import { createRunner, type RunnerEvent, summarize } from "./runner";

/** Everything the page is told about a run, in order. A page that opens late replays them all. */
export type SessionEvent =
  | RunnerEvent
  | { readonly kind: "run"; readonly runId: string; readonly apiUrl: string }
  | { readonly kind: "note"; readonly text: string }
  | { readonly kind: "ask"; readonly id: number; readonly prompt: string }
  | { readonly kind: "answered"; readonly id: number }
  | { readonly kind: "done"; readonly passed: boolean; readonly lines: readonly string[] }
  | { readonly kind: "crashed"; readonly message: string };

/** One run driven from the page: its events so far, and the question it is waiting on, if any. */
export interface Session {
  readonly runId: string;
  readonly events: readonly SessionEvent[];
  readonly finished: boolean;
  /** Calls `listener` with each new event until the returned function is called. */
  subscribe(listener: (event: SessionEvent) => void): () => void;
  /** Answers the question the run is waiting on. False when `id` is not that question. */
  reply(id: number, text: string): boolean;
}

/** Starts a run of every step, reporting through events instead of the terminal. */
export function startSession(config: Config, now: Date): Session {
  const events: SessionEvent[] = [];
  const listeners = new Set<(event: SessionEvent) => void>();
  let finished = false;
  let waiting: { id: number; resolve: (text: string) => void } | undefined;
  let nextAskId = 1;

  const emit = (event: SessionEvent) => {
    events.push(event);
    for (const listener of listeners) listener(event);
  };

  const ctx: RunContext = {
    config,
    api: createClient(config.apiUrl),
    runner: createRunner({ print: () => {}, onEvent: emit }),
    runId: newRunId(now),
    note: (text) => emit({ kind: "note", text }),
    ask: (prompt) =>
      new Promise((resolve) => {
        const id = nextAskId++;
        waiting = { id, resolve };
        emit({ kind: "ask", id, prompt: dedent(prompt) });
      }),
  };

  emit({ kind: "run", runId: ctx.runId, apiUrl: config.apiUrl });
  const run = async () => {
    try {
      await runAllSteps(ctx);
      const summary = summarize(ctx.runner.records);
      emit({ kind: "done", passed: summary.passed, lines: summary.lines.filter(Boolean) });
    } catch (error) {
      emit({ kind: "crashed", message: error instanceof Error ? error.message : String(error) });
    } finally {
      finished = true;
    }
  };
  void run();

  return {
    runId: ctx.runId,
    events,
    get finished() {
      return finished;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reply(id, text) {
      if (waiting === undefined || waiting.id !== id) return false;
      const { resolve } = waiting;
      waiting = undefined;
      emit({ kind: "answered", id });
      resolve(text);
      return true;
    },
  };
}

/** The terminal prompts indent their lines by two spaces; the page shows them flush. */
function dedent(prompt: string): string {
  return prompt
    .split("\n")
    .map((line) => line.replace(/^ {2}/, ""))
    .join("\n")
    .trim();
}
