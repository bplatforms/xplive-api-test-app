import type { RunContext } from "./context";
import { readAnswers } from "./steps/answers";
import { stopTheGame, useApp } from "./steps/app";
import {
  askQuestion,
  checkAskerRefusals,
  checkKeys,
  readWhileOpen,
  resolveQuestion,
} from "./steps/asker";

/**
 * Every step, in order. The terminal (`main.ts`) and the web page (`server.ts`) both run this, so
 * the two never test different things.
 */
export async function runAllSteps(ctx: RunContext): Promise<void> {
  await checkKeys(ctx);
  const question = await askQuestion(ctx);
  if (question === undefined) {
    ctx.runner.skip("reading the question", "the question never opened");
    ctx.runner.skip("the answers on the question", "the question never opened");
  } else {
    await readWhileOpen(ctx, question);
  }
  // Before any pause: the early-result refusal needs the question still taking answers, and a
  // pause for a person can outlast its answer window.
  await checkAskerRefusals(ctx, question);
  if (question !== undefined) await readAnswers(ctx, question);
  const app = await useApp(ctx);
  await stopTheGame(ctx, app);
  if (question === undefined) {
    ctx.runner.skip("posting the result", "the question never opened");
  } else {
    await resolveQuestion(ctx, question);
  }
}

/** A run id unique to the minute, so idempotency keys and question text never collide. */
export function newRunId(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:.TZ]/g, "")
    .slice(0, 14);
}
