import { readConfig } from "./config";
import type { RunContext } from "./context";
import { createClient } from "./http";
import { createRunner, summarize } from "./runner";
import { answerQuestion, checkPayout } from "./steps/agent";
import { stopTheGame, useApp } from "./steps/app";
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
  ask: async (question) => prompt(question) ?? "",
};

console.log(`Prediction API test run ${ctx.runId} against ${ctx.config.apiUrl}`);
const started = Date.now();

await checkKeys(ctx);
const question = await askQuestion(ctx);
let answerId: string | undefined;
if (question === undefined) {
  ctx.runner.skip("reading the question", "the question never opened");
  ctx.runner.skip("answering", "the question never opened");
} else {
  await readWhileOpen(ctx, question);
  answerId = await answerQuestion(ctx, question);
}
const app = await useApp(ctx);
await stopTheGame(ctx, app);
await checkAskerRefusals(ctx, question);
await checkOutsiderRefusals(ctx, question);
if (question === undefined) {
  ctx.runner.skip("posting the result", "the question never opened");
} else {
  const final = await resolveQuestion(ctx, question);
  if (!final || answerId === undefined) {
    ctx.runner.skip(
      "the payout",
      final ? "the agent has no answer" : "the result never became final",
    );
  } else {
    await checkPayout(ctx, question, answerId);
  }
}

const summary = summarize(ctx.runner.records);
for (const line of summary.lines) console.log(line);
console.log(`The run took ${Math.round((Date.now() - started) / 60_000)} min.`);
process.exit(summary.passed ? 0 : 1);
