import { type RunContext, writeKey } from "../context";
import { type ApiResponse, errorCode, isRecord } from "../http";
import { pollUntil } from "../poll";
import type { Question } from "../questions";
import { check, expectStatus, StepFailure } from "../runner";

/** What the agent stakes: 1 USDC, in minor units (6 decimals). The key allows 1 USDC per question. */
export const AGENT_STAKE_MINOR = 1_000_000;

const POLL_MS = 5_000;
/** The entry sweep places an answer on chain within a minute or two. */
const CONFIRM_TIMEOUT_MS = 5 * 60_000;
/** Settlement runs once the result is final; allow for the worker. */
const SETTLE_TIMEOUT_MS = 10 * 60_000;
/** A new Circle wallet can take a minute to be ready; the API says to retry. */
const WALLET_RETRY_TIMEOUT_MS = 3 * 60_000;

/** One of the agent's answers, as `/v1/predictions/{id}/answers` reports it. */
export interface Answer {
  readonly id: string;
  readonly side: string;
  readonly stakeMinor: number;
  readonly confirmed: boolean;
  readonly settledAt: string | null;
  readonly payoutMinor: number | null;
}

/** Step 7: the agent finds the question, answers it, and is held to its key's limit. */
export async function answerQuestion(
  ctx: RunContext,
  question: Question,
): Promise<string | undefined> {
  const { api, runner, config } = ctx;
  runner.section("7. Answering");

  const listed = await runner.step("the agent finds the question among the open ones", async () => {
    const res = await api.request("GET", "v1/predictions/open", {
      token: config.agentKey,
      query: { limit: "100" },
    });
    const body = expectStatus(res, 200);
    check(isRecord(body) && Array.isArray(body["items"]), "no items in the list");
    const items: unknown[] = body["items"];
    const item = items.find((entry) => isRecord(entry) && entry["id"] === question.id);
    check(isRecord(item), "the run's question is not among the open questions");
    const minStake = item["min_stake_minor"];
    check(typeof minStake === "number", "the question has no min_stake_minor");
    check(
      minStake <= AGENT_STAKE_MINOR,
      `the question's minimum stake ${minStake} is above the run's ${AGENT_STAKE_MINOR}`,
    );
    return true;
  });
  if (listed === undefined) {
    runner.skip("answering", "the agent couldn't find the question");
    return undefined;
  }

  const answerId = await runner.step("the agent answers yes with 1 USDC: 202 pending", async () => {
    const res = await answerUntilWalletReady(ctx, question.id, writeKey(ctx, "answer"));
    const body = expectStatus(res, 202);
    check(isRecord(body) && typeof body["id"] === "string", "no answer id in the response");
    check(body["status"] === "pending", `expected status pending, got ${String(body["status"])}`);
    return body["id"];
  });
  if (answerId === undefined) {
    runner.skip("the rest of answering", "the answer wasn't accepted");
    return undefined;
  }

  await runner.step(
    "answering again with the same Idempotency-Key replays the first answer",
    async () => {
      const res = await answer(ctx, question.id, writeKey(ctx, "answer"));
      const body = expectStatus(res, 202);
      check(res.headers.get("idempotent-replayed") === "true", "no Idempotent-Replayed header");
      check(isRecord(body) && body["id"] === answerId, "the replay names a different answer");
    },
  );

  await runner.step(
    "a second answer past the key's limit on this question is refused: 409 PREDICTION_API_KEY_QUESTION_LIMIT",
    async () => {
      const res = await answer(ctx, question.id, writeKey(ctx, "answer-over-limit"));
      expectStatus(res, 409, "PREDICTION_API_KEY_QUESTION_LIMIT");
    },
  );

  await runner.step(
    "the answer reads back and is confirmed once the chain records it",
    async () => {
      const read = await pollUntil(
        () => readAnswer(ctx, question.id, answerId),
        (found) => found?.confirmed === true,
        { intervalMs: POLL_MS, timeoutMs: CONFIRM_TIMEOUT_MS },
      );
      if (!read.ok) {
        throw new StepFailure(
          read.last === undefined
            ? "the answer is not in the agent's answers"
            : `not confirmed within ${CONFIRM_TIMEOUT_MS / 1000} s`,
        );
      }
      const found = read.value;
      check(found !== undefined, "the answer is not in the agent's answers");
      check(found.side === "yes", `expected side yes, got ${found.side}`);
      check(
        found.stakeMinor === AGENT_STAKE_MINOR,
        `expected stake ${AGENT_STAKE_MINOR}, got ${found.stakeMinor}`,
      );
    },
  );

  return answerId;
}

/** Step 7, after the result is final: the winning answer is settled with a payout. */
export async function checkPayout(
  ctx: RunContext,
  question: Question,
  answerId: string,
): Promise<void> {
  await ctx.runner.step("the agent's winning answer is settled with a payout", async () => {
    const read = await pollUntil(
      () => readAnswer(ctx, question.id, answerId),
      (found) => found?.settledAt !== null && found?.settledAt !== undefined,
      { intervalMs: 15_000, timeoutMs: SETTLE_TIMEOUT_MS },
    );
    if (!read.ok) throw new StepFailure(`not settled within ${SETTLE_TIMEOUT_MS / 60_000} min`);
    const payout = read.value?.payoutMinor ?? null;
    check(payout !== null && payout > 0, `expected a payout above 0, got ${String(payout)}`);
    ctx.note(`payout ${payout / 1_000_000} USDC on a ${AGENT_STAKE_MINOR / 1_000_000} USDC stake`);
  });
}

function answer(ctx: RunContext, questionId: string, idempotencyKey: string): Promise<ApiResponse> {
  return ctx.api.request("POST", `v1/predictions/${questionId}/answers`, {
    token: ctx.config.agentKey,
    idempotencyKey,
    body: { side: "yes", stake_minor: AGENT_STAKE_MINOR },
  });
}

/**
 * Answers, retrying while the agent's wallet is still being set up (412
 * `PREDICTION_WALLET_NOT_READY`), which the API asks callers to retry in a minute.
 */
async function answerUntilWalletReady(
  ctx: RunContext,
  questionId: string,
  idempotencyKey: string,
): Promise<ApiResponse> {
  const result = await pollUntil(
    () => answer(ctx, questionId, idempotencyKey),
    (res) => !(res.status === 412 && errorCode(res.body) === "PREDICTION_WALLET_NOT_READY"),
    {
      intervalMs: 20_000,
      timeoutMs: WALLET_RETRY_TIMEOUT_MS,
      onRead: (res) => {
        if (errorCode(res.body) === "PREDICTION_WALLET_NOT_READY") {
          ctx.note("the agent's wallet is still being set up; retrying");
        }
      },
    },
  );
  if (!result.ok) {
    throw new StepFailure(
      `the agent's wallet was still not ready after ${WALLET_RETRY_TIMEOUT_MS / 60_000} min`,
    );
  }
  return result.value;
}

async function readAnswer(
  ctx: RunContext,
  questionId: string,
  answerId: string,
): Promise<Answer | undefined> {
  const body = expectStatus(
    await ctx.api.request("GET", `v1/predictions/${questionId}/answers`, {
      token: ctx.config.agentKey,
    }),
    200,
  );
  check(isRecord(body) && Array.isArray(body["items"]), "no items in the answers");
  const items: unknown[] = body["items"];
  const item = items.find((entry) => isRecord(entry) && entry["id"] === answerId);
  return item === undefined ? undefined : parseAnswer(item);
}

/** Reads an answer from a `/v1` body, failing the step when the shape is not the documented one. */
export function parseAnswer(item: unknown): Answer {
  check(isRecord(item), "the answer is not a JSON object");
  const {
    id,
    side,
    stake_minor: stakeMinor,
    confirmed,
    settled_at: settledAt,
    payout_minor: payoutMinor,
  } = item;
  check(typeof id === "string", "the answer has no id");
  check(typeof side === "string", "the answer has no side");
  check(typeof stakeMinor === "number", "the answer has no stake_minor");
  check(typeof confirmed === "boolean", "the answer has no confirmed flag");
  check(
    settledAt === null || typeof settledAt === "string",
    "the answer's settled_at is malformed",
  );
  check(
    payoutMinor === null || typeof payoutMinor === "number",
    "the answer's payout_minor is malformed",
  );
  return { id, side, stakeMinor, confirmed, settledAt, payoutMinor };
}
