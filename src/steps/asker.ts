import { type RunContext, writeKey } from "../context";
import { errorCode, isRecord } from "../http";
import { pollUntil } from "../poll";
import { parseQuestion, type Question, type QuestionStatus } from "../questions";
import { check, expectStatus, StepFailure } from "../runner";

/**
 * How long the run's question takes answers: long enough for someone to answer it on xp.live,
 * for the chain to confirm that answer, and for the app steps to finish.
 */
export const ANSWER_WINDOW_SECONDS = 10 * 60;

/** How much of the answer window must be left to try a result early without it being accepted. */
const EARLY_RESULT_MARGIN_MS = 30_000;

/** The run's question, unique to the run so the person answering it can find it. */
export function questionText(ctx: RunContext): string {
  return `Test run ${ctx.runId}: will this question resolve yes?`;
}

const POLL_MS = 5_000;
/** A contract deploys in about a minute; allow for a slow chain. */
const DEPLOY_TIMEOUT_MS = 5 * 60_000;
/** The challenge window is 30 minutes everywhere; allow for the settlement worker after it. */
const FINAL_TIMEOUT_MS = 45 * 60_000;

const ASKER_SCOPES = [
  "predictions:read",
  "predictions:create",
  "predictions:resolve",
  "stream:credentials:read",
];

/** Step 1: keys and scopes. */
export async function checkKeys(ctx: RunContext): Promise<void> {
  const { api, runner, config } = ctx;
  runner.section("1. API keys and scopes");

  await runner.step(
    "the asker's key reads who it is and holds the scopes the run needs",
    async () => {
      const body = expectStatus(
        await api.request("GET", "v1/api-key", { token: config.askerKey }),
        200,
      );
      check(isRecord(body) && Array.isArray(body["scopes"]), "no scopes in the answer");
      const scopes: unknown[] = body["scopes"];
      const missing = ASKER_SCOPES.filter((scope) => !scopes.includes(scope));
      check(missing.length === 0, `the asker's key lacks: ${missing.join(", ")}`);
    },
  );

  await runner.step("a call without a key is refused: 401 MISSING_API_KEY", async () => {
    expectStatus(await api.request("GET", "v1/api-key"), 401, "MISSING_API_KEY");
  });
}

/** Steps 2 and 3, first half: ask the run's question and wait for it to open. */
export async function askQuestion(ctx: RunContext): Promise<Question | undefined> {
  const { api, runner, config } = ctx;
  runner.section("2. Asking a question");

  const asked = await runner.step("the asker asks a yes/no question: 202 pending", async () => {
    const res = await api.request("POST", "v1/predictions", {
      token: config.askerKey,
      idempotencyKey: writeKey(ctx, "ask"),
      body: {
        question: questionText(ctx),
        closes_in_seconds: ANSWER_WINDOW_SECONDS,
      },
    });
    const refusal = errorCode(res.body);
    if (res.status === 404 && refusal === "PREDICTION_CHANNEL_NOT_FOUND") {
      throw new StepFailure("refused: the asker has no channel");
    }
    if (res.status === 412 && refusal === "PREDICTION_STREAM_REQUIRED") {
      throw new StepFailure(
        "refused: the asker's channel isn't live; go live or open a loop session",
      );
    }
    const body = expectStatus(res, 202);
    check(isRecord(body) && typeof body["id"] === "string", "no question id in the answer");
    check(body["status"] === "pending", `expected status pending, got ${String(body["status"])}`);
    return body["id"];
  });
  if (asked === undefined) return undefined;

  await runner.step(
    "asking again with the same Idempotency-Key replays the first answer",
    async () => {
      const res = await api.request("POST", "v1/predictions", {
        token: config.askerKey,
        idempotencyKey: writeKey(ctx, "ask"),
        body: {
          question: questionText(ctx),
          closes_in_seconds: ANSWER_WINDOW_SECONDS,
        },
      });
      const body = expectStatus(res, 202);
      check(res.headers.get("idempotent-replayed") === "true", "no Idempotent-Replayed header");
      check(isRecord(body) && body["id"] === asked, "the replay names a different question");
    },
  );

  return runner.step("the question opens once its contract deploys", async () => {
    const question = await waitForStatus(
      ctx,
      ctx.config.askerKey,
      asked,
      ["open"],
      DEPLOY_TIMEOUT_MS,
    );
    check(question.askedVia === "api_key", `expected asked_via api_key, got ${question.askedVia}`);
    return question;
  });
}

/** Step 3, while open, and step 5. */
export async function readWhileOpen(ctx: RunContext, question: Question): Promise<void> {
  const { api, runner, config } = ctx;
  runner.section("3. Reading the question");

  await runner.step("while open it reads open, with no result and a close time ahead", async () => {
    const read = parseQuestion(
      expectStatus(
        await api.request("GET", `v1/predictions/${question.id}`, { token: config.askerKey }),
        200,
      ),
    );
    check(read.status === "open", `expected open, got ${read.status}`);
    check(read.result === null, "an open question already has a result");
    check(read.closesAt.getTime() > Date.now(), "the close time has passed");
  });

  await runner.step("it is listed among the asker's questions", async () => {
    const body = expectStatus(
      await api.request("GET", "v1/predictions", {
        token: config.askerKey,
        query: { limit: "20" },
      }),
      200,
    );
    check(isRecord(body) && Array.isArray(body["items"]), "no items in the list");
    const items: unknown[] = body["items"];
    check(
      items.some((item) => isRecord(item) && item["id"] === question.id),
      "the run's question is not in the list",
    );
  });

  runner.section("5. Stream credentials");
  // A channel that has never been set up to broadcast has no stream key, and the API says so with
  // a documented 412. That is the API working, but the credentials themselves can't be checked.
  const credentials = await runner.step(
    "the asker asks for the channel's stream credentials: 200, or 412 NO_PROVISIONED_KEY",
    async () => {
      const res = await api.request("GET", "v1/stream/credentials", { token: config.askerKey });
      if (res.status === 412 && errorCode(res.body) === "NO_PROVISIONED_KEY") return null;
      return expectStatus(res, 200);
    },
  );
  const readName = "they hold the ingest endpoint and the stream key";
  if (credentials === undefined) {
    runner.skip(readName, "the credentials couldn't be read");
    return;
  }
  if (credentials === null) {
    runner.skip(
      readName,
      "the asker's channel has no stream key yet: generate one in Studio → Channel settings",
    );
    return;
  }
  await runner.step(readName, async () => {
    const body = credentials;
    check(isRecord(body), "the answer is not an object");
    check(
      typeof body["ingest_endpoint"] === "string" && body["ingest_endpoint"].length > 0,
      "no ingest_endpoint",
    );
    // The key is a secret: check it is there, never print it.
    check(typeof body["stream_key"] === "string" && body["stream_key"].length > 0, "no stream_key");
  });
}

/** Step 9: refusals that need no other actor. */
export async function checkAskerRefusals(
  ctx: RunContext,
  question: Question | undefined,
): Promise<void> {
  const { api, runner, config } = ctx;
  runner.section("9. Error cases");

  await runner.step("a malformed question is refused: 400 INVALID_REQUEST", async () => {
    const res = await api.request("POST", "v1/predictions", {
      token: config.askerKey,
      idempotencyKey: writeKey(ctx, "bad-request"),
      body: { question: "No close time?" },
    });
    expectStatus(res, 400, "INVALID_REQUEST");
  });

  await runner.step(
    "a write without an Idempotency-Key is refused: 400 IDEMPOTENCY_KEY_REQUIRED",
    async () => {
      const res = await api.request("POST", "v1/predictions", {
        token: config.askerKey,
        body: { question: "Who forgot the key?", closes_in_seconds: 120 },
      });
      expectStatus(res, 400, "IDEMPOTENCY_KEY_REQUIRED");
    },
  );

  await runner.step("an unknown question is refused: 404 QUESTION_NOT_FOUND", async () => {
    const res = await api.request("GET", `v1/predictions/${crypto.randomUUID()}`, {
      token: config.askerKey,
    });
    expectStatus(res, 404, "QUESTION_NOT_FOUND");
  });

  const earlyName =
    "a result before answers close is refused: 412 PREDICTION_MARKET_NOT_PROPOSABLE";
  if (question === undefined) {
    runner.skip(earlyName, "the run has no question");
    return;
  }
  // Posting once answers have closed is accepted, and would post the run's real result early.
  if (question.closesAt.getTime() - Date.now() < EARLY_RESULT_MARGIN_MS) {
    runner.skip(
      earlyName,
      "answers have already closed (or are about to), so the refusal can't be shown",
    );
    return;
  }
  await runner.step(earlyName, async () => {
    const res = await api.request("POST", `v1/predictions/${question.id}/result`, {
      token: config.askerKey,
      idempotencyKey: writeKey(ctx, "early-result"),
      body: { outcome: "yes" },
    });
    expectStatus(res, 412, "PREDICTION_MARKET_NOT_PROPOSABLE");
  });
}

/** Steps 3 and 4, second half: wait for the close, post the result, follow it to final. */
export async function resolveQuestion(ctx: RunContext, question: Question): Promise<boolean> {
  const { api, runner, config } = ctx;
  runner.section("4. Posting the result");

  const closed = await runner.step("after its close time it reads closed", async () => {
    const wait = question.closesAt.getTime() - Date.now();
    if (wait > 0) {
      ctx.note(`waiting ${Math.ceil(wait / 1000)} s for answers to close`);
      await Bun.sleep(wait);
    }
    await waitForStatus(ctx, config.askerKey, question.id, ["closed"], 2 * 60_000);
    // A step returns undefined when it fails, so a step whose value is tested returns something.
    return true;
  });
  if (closed === undefined) {
    runner.skip("the result", "the question never closed");
    return false;
  }

  const posted = await runner.step("the asker posts the result yes: 202 proposed", async () => {
    const res = await api.request("POST", `v1/predictions/${question.id}/result`, {
      token: config.askerKey,
      idempotencyKey: writeKey(ctx, "result"),
      body: { outcome: "yes" },
    });
    const body = expectStatus(res, 202);
    check(isRecord(body) && body["status"] === "proposed", "expected status proposed");
    return true;
  });
  if (posted === undefined) {
    runner.skip("following the result to final", "the result wasn't posted");
    return false;
  }

  await runner.step(
    "posting a second result is refused: 409 PREDICTION_RESOLUTION_ALREADY_LIVE",
    async () => {
      const res = await api.request("POST", `v1/predictions/${question.id}/result`, {
        token: config.askerKey,
        idempotencyKey: writeKey(ctx, "second-result"),
        body: { outcome: "no" },
      });
      expectStatus(res, 409, "PREDICTION_RESOLUTION_ALREADY_LIVE");
    },
  );

  await runner.step("it reads proposed, with the result not yet final", async () => {
    const read = await waitForStatus(ctx, config.askerKey, question.id, ["proposed"], 2 * 60_000);
    check(read.result?.outcome === "yes", `expected result yes, got ${read.result?.outcome}`);
    check(read.result?.final === false, "the result is already final");
  });

  const final = await runner.step("after the challenge window the result is final", async () => {
    ctx.note("the challenge window is 30 minutes; progress is printed every 5 minutes");
    const read = await waitForStatus(
      ctx,
      config.askerKey,
      question.id,
      ["final"],
      FINAL_TIMEOUT_MS,
      30_000,
    );
    check(read.result?.outcome === "yes" && read.result.final, "the final result is not yes");
    return true;
  });
  return final === true;
}

/** Reads a question until its status is one of `wanted`, failing the step on timeout or a void. */
export async function waitForStatus(
  ctx: RunContext,
  token: string,
  questionId: string,
  wanted: readonly QuestionStatus[],
  timeoutMs: number,
  intervalMs = POLL_MS,
): Promise<Question> {
  const started = Date.now();
  let lastNote = started;
  const result = await pollUntil(
    async () =>
      parseQuestion(
        expectStatus(await ctx.api.request("GET", `v1/predictions/${questionId}`, { token }), 200),
      ),
    (question) =>
      wanted.includes(question.status) ||
      (question.status === "voided" && !wanted.includes("voided")),
    {
      intervalMs,
      timeoutMs,
      onRead: (question) => {
        if (Date.now() - lastNote >= 5 * 60_000) {
          lastNote = Date.now();
          const minutes = Math.round((Date.now() - started) / 60_000);
          ctx.note(`still ${question.status} after ${minutes} min`);
        }
      },
    },
  );
  if (!result.ok) {
    throw new StepFailure(
      `expected ${wanted.join(" or ")} within ${Math.round(timeoutMs / 1000)} s, last read ${result.last?.status ?? "nothing"}`,
    );
  }
  if (!wanted.includes(result.value.status)) {
    throw new StepFailure(`expected ${wanted.join(" or ")}, but the question was voided`);
  }
  return result.value;
}
