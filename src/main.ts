import { readConfig } from "./config";
import type { RunContext } from "./context";
import { createClient } from "./http";
import { newRunId, runAllSteps } from "./run";
import { createRunner, summarize } from "./runner";

/*
 * The run in a terminal. `bun run ui` serves the same run as a web page instead.
 * Bun reads `.env` from the working directory on its own, so `bun run start` needs nothing more.
 */
const config = readConfig(process.env);
if (!config.ok) {
  console.error("The run can't start:");
  for (const problem of config.problems) console.error(`  - ${problem}`);
  console.error(
    "Copy .env.example to .env and fill it in; the README says where each value comes from.",
  );
  process.exit(2);
}

const ctx: RunContext = {
  config: config.config,
  api: createClient(config.config.apiUrl),
  runner: createRunner(),
  runId: newRunId(new Date()),
  note: (line) => console.log(`        … ${line}`),
  ask: async (question) => prompt(question) ?? "",
};

console.log(`Prediction API test run ${ctx.runId} against ${ctx.config.apiUrl}`);
const started = Date.now();
await runAllSteps(ctx);
const summary = summarize(ctx.runner.records);
for (const line of summary.lines) console.log(line);
console.log(`The run took ${Math.round((Date.now() - started) / 60_000)} min.`);
process.exit(summary.passed ? 0 : 1);
