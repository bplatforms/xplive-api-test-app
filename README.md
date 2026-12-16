# xp.live Prediction API test app

One program that uses every feature of the xp.live Prediction API, the way an outside developer would. It talks to the API only over plain HTTP, with an API key or an OAuth token, and prints PASS or FAIL for every step.

It does two jobs:

- **A test.** Run it against staging to prove the whole API works end to end.
- **An example.** Each step is a few `fetch` calls you can copy into your own program. The reference for every route is the API docs at `<api>/v1/docs`.

## What a run does

| # | Feature | What the run checks |
|---|---|---|
| 1 | API keys and scopes | A key reads who it is. No key gets 401, a missing scope gets 403 `MISSING_SCOPE`, a revoked key gets 401. |
| 2 | Asking a question | The asker asks a yes/no question (202 `pending`). A retry with the same `Idempotency-Key` replays it. The question opens once its contract is deployed. |
| 3 | Reading a question | While open it has no result; it is in the asker's list. Later it reads `closed`, then `proposed`, then `final`. |
| 4 | Posting the result | After answers close the asker posts `yes`. A second result gets 409. The result becomes final after the challenge window. |
| 5 | Stream credentials | The asker reads the channel's ingest endpoint and stream key. The key is never printed. |
| 6 | OAuth2 apps | The app gets a token as its developer and, after you sign in, as a user. With the user's token it lists questions and asks one; it may not answer (403 `API_KEY_REQUIRED`). |
| 7 | Answering | A second user's agent finds the question, answers 1 USDC, and a second answer past the key's limit gets 409. The answer is confirmed on chain, and after the result it pays out. |
| 8 | Abuse controls | The app's next question gets 409 `PREDICTION_APP_TOO_MANY_OPEN`. After staff stop the app, its token gets 401 `APP_DISABLED` and its question is voided. |
| 9 | Error cases | A malformed request gets 400, no `Idempotency-Key` gets 400, an unknown question gets 404, a result before answers close gets 412. A user with no live channel can't ask, and a user who isn't the resolver can't post a result. |

A full run takes about **40 minutes**. Every question is a contract on Polygon: it takes about a minute to deploy, and a posted result waits out a 30-minute challenge window before it is final. That window is the contract's minimum and can't be shortened.

The run asks **two questions**: one by the asker's key, and one by the OAuth app. It stakes **1 test USDC**, which comes back as the payout.

## Before the first run (once)

All of this is on staging, whose API is `https://api.xplive.dev`.

### Two accounts

The run needs two people, because whoever asks a question may not answer it.

- **The asker** owns a channel. That channel must be **live for the whole run**: broadcast to it, or have staff open a loop session for it (**Admin → Channels → the channel → Start loop session**).
- **The agent** is a second account that answers. It needs money to stake: sign in as it and use **Wallet → Add funds → Get test USDC**. The first deposit also asks it to confirm it is 18 or older.

### Three API keys

Create keys on **Settings → Developer → Create an API key**. A key is shown once; copy it straight into `.env`.

| Variable | Created by | Scopes to tick | Notes |
|---|---|---|---|
| `XP_ASKER_KEY` | the asker | Read questions, Ask questions, Post results, Read your stream key | |
| `XP_REVOKED_KEY` | anyone | any | Copy it, then click **Revoke** on it. It stays revoked, so this is a one-time setup. |
| `XP_AGENT_KEY` | the agent | Answer questions with your money, Read questions, Ask questions, Post results | Spending limits: **1** USDC on one question, **5** USDC in any 24 hours. |

### The OAuth app

1. Sign in as **the asker** and go to **Settings → Developer → Register an OAuth app**.
2. Give it any name and address, and a return address that is https on a real host (for example `https://example.com/callback`). The page at that address doesn't need to work: you only copy the address you land on.
3. Tick **Read questions** and **Ask questions** both for what it may ask users and for what it may do as its developer.
4. Copy the client ID and the secret (`xpcs_…`, shown once) into `.env`, with the return address.
5. Ask staff to approve it in **Admin → OAuth apps**.

### One staging setting

In **Admin → All questions → Market policy**, set **Limits per OAuth app → Open at once** to **1**. The run then reaches the app's limit with its second question. This limit covers OAuth apps only, not API keys.

### The settings file

```bash
cp .env.example .env
```

Fill in every value. `.env` is ignored by git and kept out of the Docker image; never commit it.

| Variable | Value |
|---|---|
| `XP_API_URL` | `https://api.xplive.dev` |
| `XP_ASKER_KEY`, `XP_REVOKED_KEY`, `XP_AGENT_KEY` | the three keys above |
| `XP_APP_CLIENT_ID`, `XP_APP_CLIENT_SECRET` | from registering the app |
| `XP_APP_REDIRECT_URI` | the app's return address, exactly as registered |

## Running it

With Bun (1.3 or later):

```bash
bun install
bun run start
```

Or with Docker:

```bash
docker build -t xp-prediction-api-test-app .
docker run --rm -it --env-file .env xp-prediction-api-test-app
```

Keep `-it`: the run stops twice for you. Write the values in `.env` without quotes, because Docker would keep them.

### The two pauses

1. **Signing in through the app (step 6).** The run prints a link. Open it in a browser, sign in as **the asker**, tick **Ask questions** on the consent page and approve. You land on the app's return address. Copy that whole address from the browser's address bar, paste it into the run, and press Enter.
2. **Stopping the app (step 8).** The run prints the app's client ID. Someone with staff access rejects that app in **Admin → OAuth apps**; then press Enter.

### After the run

**Approve the app again** in **Admin → OAuth apps**, or the next run's app steps fail. Approving it again doesn't bring back the question its stop voided.

### Reading the output

Each step prints `PASS`, `FAIL` with what was expected and what came back, or `SKIP` with the reason (a step it depends on failed). The run ends with a count, and exits with:

| Exit code | Meaning |
|---|---|
| 0 | Every step passed. |
| 1 | At least one step failed or was skipped. |
| 2 | The settings are incomplete; it names what is missing. |

## Running it against a local API

Set `XP_API_URL=http://localhost:3001` (from Docker: `http://host.docker.internal:3001`). Locally a question never deploys to a chain, so a local run stops at "the question opens". Use it to check keys, refusals and asking, and run the full test on staging.

## How the code is organised

| File | What it holds |
|---|---|
| `src/main.ts` | The run, step by step. Start reading here. |
| `src/steps/asker.ts` | Steps 1–5 and 9: the channel owner's calls. |
| `src/steps/agent.ts` | Step 7: an agent answering with its own key. |
| `src/steps/app.ts` | Steps 6 and 8: an OAuth app's two tokens, its limit and its stop. |
| `src/oauth.ts` | PKCE, the authorize link, and reading the code you paste back. |
| `src/http.ts` | A `fetch` wrapper: bearer token, `Idempotency-Key`, JSON or form bodies. |
| `src/questions.ts` | Reading a question from a response. |
| `src/runner.ts`, `src/poll.ts`, `src/config.ts` | Step reporting, polling, and reading `.env`. |

Checks for changes to this repo:

```bash
bun run typecheck
bun run lint
bun test src
```
