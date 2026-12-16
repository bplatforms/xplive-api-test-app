import type { RunContext } from "../context";
import { errorCode, isRecord } from "../http";
import { pollUntil } from "../poll";
import type { Question } from "../questions";
import { check, expectStatus, StepFailure } from "../runner";
import { questionText } from "./asker";

/** An answer is counted once the chain confirms it, which the entry sweep does in a minute or two. */
const CONFIRM_TIMEOUT_MS = 5 * 60_000;
const POLL_MS = 10_000;

/** One side of a question's answers, as `/v1/predictions/{id}/answers` reports it. */
export interface SideTotals {
  readonly answers: number;
  readonly people: number;
  readonly stakeMinor: number;
}

export interface AnswerTotals {
  readonly questionId: string;
  readonly yes: SideTotals;
  readonly no: SideTotals;
  readonly people: number;
}

/**
 * Step 7: the asker reads how its question was answered. Answers are placed only on xp.live, so
 * the run asks the person running it to answer once there, and checks that the totals count it.
 */
export async function readAnswers(ctx: RunContext, question: Question): Promise<void> {
  const { api, runner, config } = ctx;
  runner.section("7. Answers on the question");

  const before = await runner.step("the asker reads the answers, totalled per side", async () => {
    const totals = await readTotals(ctx, question.id);
    check(totals.questionId === question.id, "the totals name a different question");
    return totals;
  });

  // There is no route to answer through, so the API refuses whatever it is sent. Which code it
  // refuses with is not the point; that nothing is accepted is.
  await runner.step("answers can't be placed through the API: refused with a 4xx", async () => {
    const res = await api.request("POST", `v1/predictions/${question.id}/answers`, {
      token: config.askerKey,
      idempotencyKey: `test-app-${ctx.runId}-answer`,
      body: { side: "yes", stake_minor: 1_000_000 },
    });
    check(
      res.status >= 400 && res.status < 500,
      `expected a 4xx refusal, got ${res.status}\n${JSON.stringify(res.body)}`,
    );
    ctx.note(`refused with ${res.status} ${errorCode(res.body) ?? ""}`.trim());
  });

  if (before === undefined) {
    runner.skip("an answer placed on xp.live is counted", "the totals couldn't be read");
    return;
  }
  const reply = await ctx.ask(
    [
      "",
      "  Answer the run's question on xp.live, signed in as any account other than the asker:",
      `    "${questionText(ctx)}"`,
      "  It is on the asker's channel page. Any side and amount will do.",
      '  Press Enter once you have answered, or type "skip" to leave this step out.',
      "",
    ].join("\n"),
  );
  if (reply.trim().toLowerCase() === "skip") {
    runner.skip("an answer placed on xp.live is counted", "skipped by the person running it");
    return;
  }
  await runner.step("an answer placed on xp.live is counted in the totals", async () => {
    ctx.note("waiting for the chain to confirm the answer");
    const read = await pollUntil(
      () => readTotals(ctx, question.id),
      (totals) => totals.people > before.people,
      { intervalMs: POLL_MS, timeoutMs: CONFIRM_TIMEOUT_MS },
    );
    if (!read.ok) {
      throw new StepFailure(`no new answer counted within ${CONFIRM_TIMEOUT_MS / 60_000} min`);
    }
    const after = read.value;
    const answers = after.yes.answers + after.no.answers;
    check(answers > before.yes.answers + before.no.answers, "the answer count did not grow");
    ctx.note(
      `yes: ${after.yes.answers} answers, ${usdc(after.yes.stakeMinor)} USDC; ` +
        `no: ${after.no.answers} answers, ${usdc(after.no.stakeMinor)} USDC; ${after.people} people`,
    );
  });
}

async function readTotals(ctx: RunContext, questionId: string): Promise<AnswerTotals> {
  const res = await ctx.api.request("GET", `v1/predictions/${questionId}/answers`, {
    token: ctx.config.askerKey,
  });
  return parseAnswerTotals(expectStatus(res, 200));
}

/** Reads the totals from a `/v1` body, failing the step when the shape is not the documented one. */
export function parseAnswerTotals(body: unknown): AnswerTotals {
  check(isRecord(body), "the totals are not a JSON object");
  const { question_id: questionId, yes, no, people } = body;
  check(typeof questionId === "string", "the totals have no question_id");
  check(typeof people === "number", "the totals have no people");
  return { questionId, yes: parseSide(yes, "yes"), no: parseSide(no, "no"), people };
}

function parseSide(side: unknown, name: string): SideTotals {
  check(isRecord(side), `the totals have no ${name} side`);
  const { answers, people, stake_minor: stakeMinor } = side;
  check(typeof answers === "number", `the ${name} side has no answers`);
  check(typeof people === "number", `the ${name} side has no people`);
  check(typeof stakeMinor === "number", `the ${name} side has no stake_minor`);
  return { answers, people, stakeMinor };
}

function usdc(minor: number): string {
  return (minor / 1_000_000).toFixed(2);
}
