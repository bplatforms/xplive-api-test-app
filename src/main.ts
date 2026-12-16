import { readConfig } from "./config";
import type { RunContext } from "./context";
import { createClient } from "./http";
import { createRunner, summarize } from "./runner";
import {
  askQuestion,
  checkAskerRefusals,
  checkKeys,
  checkOutsiderRefusals,
  readWhileOpen,
  resolveQuestion,
} from "./steps/asker";

/*
 * Bun reads `.env` from the working directory on its own, so `bun run start` needs nothing more.
 * Inside Docker, pass it with `--env-file .env`.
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
  runId: new Date()
    .toISOString()
    .replace(/[-:.TZ]/g, "")
    .slice(0, 14),
  note: (line) => console.log(`        … ${line}`),
};

console.log(`Prediction API test run ${ctx.runId} against ${ctx.config.apiUrl}`);
const started = Date.now();

await checkKeys(ctx);
const question = await askQuestion(ctx);
if (question === undefined) {
  ctx.runner.skip("reading the question", "the question never opened");
} else {
  await readWhileOpen(ctx, question);
}
await checkAskerRefusals(ctx, question);
await checkOutsiderRefusals(ctx, question);
if (question === undefined) {
  ctx.runner.skip("posting the result", "the question never opened");
} else {
  await resolveQuestion(ctx, question);
}

const summary = summarize(ctx.runner.records);
for (const line of summary.lines) console.log(line);
console.log(`The run took ${Math.round((Date.now() - started) / 60_000)} min.`);
process.exit(summary.passed ? 0 : 1);
