import { type RunContext, writeKey } from "../context";
import { errorCode, isRecord } from "../http";
import { apiResource, authorizeLink, createPkce, readPastedCode } from "../oauth";
import { parseQuestion } from "../questions";
import { check, expectStatus, StepFailure } from "../runner";
import { waitForStatus } from "./asker";

/** What the app asks for, from users and as its developer. */
const APP_SCOPES = ["predictions:read", "predictions:create"];
/** The app's questions close soon, so a stopped game's void lands within minutes. */
const APP_QUESTION_SECONDS = 120;
/** A stopped question is voided once its contract closes; allow for the worker. */
const VOID_TIMEOUT_MS = 10 * 60_000;

/** The app's questions, so the game-stop steps can follow them to their void. */
export interface AppQuestions {
  readonly ids: readonly string[];
}

/** Step 6: the app gets a token as its developer and as a signed-in user, and makes calls with each. */
export async function useApp(ctx: RunContext): Promise<AppQuestions> {
  const { runner } = ctx;
  runner.section("6. OAuth2 apps");
  const ids: string[] = [];

  const machineToken = await runner.step(
    "the app gets a token as its developer (client credentials)",
    () => clientCredentialsToken(ctx),
  );
  if (machineToken === undefined) {
    runner.skip("the app's developer token calls", "no developer token");
  } else {
    await runner.step("with it, the app lists its developer's questions", async () => {
      expectStatus(await ctx.api.request("GET", "v1/predictions", { token: machineToken }), 200);
    });
    const asked = await runner.step(
      "with it, the app asks a question, marked as asked by the app",
      () => askAsApp(ctx, machineToken, "developer"),
    );
    if (asked !== undefined) ids.push(asked);
  }

  const userToken = await runner.step("a user signs in through the app and approves it", () =>
    signInThroughApp(ctx),
  );
  if (userToken === undefined) {
    runner.skip("the app's user token calls", "no user token");
    return { ids };
  }

  await runner.step("with the user's token, the app lists the user's questions", async () => {
    expectStatus(await ctx.api.request("GET", "v1/predictions", { token: userToken }), 200);
  });
  await runner.step(
    "with the user's token, the app may not answer: 403 API_KEY_REQUIRED",
    async () => {
      const res = await ctx.api.request("POST", `v1/predictions/${crypto.randomUUID()}/answers`, {
        token: userToken,
        idempotencyKey: writeKey(ctx, "app-answer"),
        body: { side: "yes", stake_minor: 1_000_000 },
      });
      expectStatus(res, 403, "API_KEY_REQUIRED");
    },
  );
  const asked = await runner.step(
    "with the user's token, the app asks a question for the user",
    () => askAsApp(ctx, userToken, "user"),
  );
  if (asked !== undefined) ids.push(asked);

  return { ids };
}

/** Step 8: the per-app limit, then staff stop the app and its game ends. */
export async function stopTheGame(ctx: RunContext, app: AppQuestions): Promise<void> {
  const { runner } = ctx;
  runner.section("8. Abuse controls");

  const machineToken = await runner.step("the app gets a fresh developer token", () =>
    clientCredentialsToken(ctx),
  );
  if (machineToken === undefined) {
    runner.skip("the app's limits and its stop", "no developer token");
    return;
  }

  await runner.step(
    "past its limit of open questions the app is refused: 409 PREDICTION_APP_TOO_MANY_OPEN",
    async () => {
      const res = await ctx.api.request("POST", "v1/predictions", {
        token: machineToken,
        idempotencyKey: writeKey(ctx, "app-over-limit"),
        body: {
          question: `Test run ${ctx.runId}: one question too many?`,
          closes_in_seconds: APP_QUESTION_SECONDS,
        },
      });
      if (res.status === 409 && errorCode(res.body) === "PREDICTION_TOO_MANY_ON_STREAM") {
        throw new StepFailure(
          "refused by the asker's per-broadcast limit before the app's: raise the market policy's open questions per creator per broadcast to at least 4",
        );
      }
      expectStatus(res, 409, "PREDICTION_APP_TOO_MANY_OPEN");
    },
  );

  const stopped = await runner.step(
    "staff stop the app: its token is refused, 401 APP_DISABLED",
    async () => {
      await ctx.ask(
        [
          "",
          "  Staff action needed: in Admin → OAuth apps, reject this app:",
          `    ${ctx.config.app.clientId}`,
          "  Press Enter once it is rejected.",
          "",
        ].join("\n"),
      );
      const res = await ctx.api.request("GET", "v1/predictions", { token: machineToken });
      expectStatus(res, 401, "APP_DISABLED");
      return true;
    },
  );
  if (stopped === undefined) {
    runner.skip("the stopped game's questions are voided", "the app wasn't stopped");
    return;
  }

  if (app.ids.length === 0) {
    runner.skip("the stopped game's questions are voided", "the app asked no questions");
  } else {
    await runner.step(
      "every question the app asked is voided, so every stake is refunded",
      async () => {
        ctx.note("a stopped question is voided once its contract closes, within a few minutes");
        for (const id of app.ids) {
          await waitForStatus(ctx, ctx.config.askerKey, id, ["voided"], VOID_TIMEOUT_MS);
        }
      },
    );
  }
  ctx.note("approve the app again in Admin → OAuth apps before the next run");
}

async function clientCredentialsToken(ctx: RunContext): Promise<string> {
  const { app, apiUrl } = ctx.config;
  const res = await ctx.api.request("POST", "api/auth/oauth2/token", {
    form: {
      grant_type: "client_credentials",
      client_id: app.clientId,
      client_secret: app.clientSecret,
      scope: APP_SCOPES.join(" "),
      resource: apiResource(apiUrl),
    },
  });
  return accessToken(res.status, res.body);
}

async function signInThroughApp(ctx: RunContext): Promise<string> {
  const { app, apiUrl } = ctx.config;
  const pkce = await createPkce();
  const state = crypto.randomUUID();
  const link = authorizeLink({
    apiUrl,
    clientId: app.clientId,
    redirectUri: app.redirectUri,
    scopes: APP_SCOPES,
    state,
    challenge: pkce.challenge,
  });
  const pasted = await ctx.ask(
    [
      "",
      "  Sign in as the asker and approve the app. Open this link in a browser:",
      `    ${link}`,
      '  Tick "Ask questions" on the consent page. You are then sent to the app\'s return',
      "  address; paste that whole address (or just its code) here and press Enter:",
      "",
    ].join("\n"),
  );
  const read = readPastedCode(pasted, state);
  if (!read.ok) throw new StepFailure(read.reason);

  const res = await ctx.api.request("POST", "api/auth/oauth2/token", {
    form: {
      grant_type: "authorization_code",
      code: read.code,
      redirect_uri: app.redirectUri,
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code_verifier: pkce.verifier,
      resource: apiResource(apiUrl),
    },
  });
  return accessToken(res.status, res.body);
}

function accessToken(status: number, body: unknown): string {
  if (status !== 200) {
    throw new StepFailure(`the token endpoint answered ${status}\n${JSON.stringify(body)}`);
  }
  check(isRecord(body) && typeof body["access_token"] === "string", "no access_token");
  return body["access_token"];
}

async function askAsApp(ctx: RunContext, token: string, label: string): Promise<string> {
  const res = await ctx.api.request("POST", "v1/predictions", {
    token,
    idempotencyKey: writeKey(ctx, `app-ask-${label}`),
    body: {
      question: `Test run ${ctx.runId}: asked by the app as its ${label}?`,
      closes_in_seconds: APP_QUESTION_SECONDS,
    },
  });
  const body = expectStatus(res, 202);
  check(isRecord(body) && typeof body["id"] === "string", "no question id in the answer");
  const id = body["id"];
  const read = parseQuestion(
    expectStatus(await ctx.api.request("GET", `v1/predictions/${id}`, { token }), 200),
  );
  check(read.askedVia === "app", `expected asked_via app, got ${read.askedVia}`);
  check(
    read.appId === ctx.config.app.clientId,
    `expected app_id ${ctx.config.app.clientId}, got ${String(read.appId)}`,
  );
  return id;
}
