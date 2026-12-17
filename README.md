# xp.live Prediction API test app

One program that uses every feature of the xp.live Prediction API, the way an outside developer would. It talks to the API only over plain HTTP, with an API key or an OAuth token, and shows PASS or FAIL for every step, on a web page or in the terminal.

It does two jobs:

- **A test.** Run it against staging to prove the whole API works end to end.
- **An example.** Each step is a few `fetch` calls you can copy into your own program. The reference for every route is the API docs at `<api>/v1/docs`.

The API is for creators: only a creator can hold an API key or register an OAuth app. It asks questions, reads them and posts results, but it never answers one. Answers are placed only on xp.live, and the API reads how a question was answered, totalled per side.

## What a run does

| # | Feature | What the run checks |
|---|---|---|
| 1 | API keys and scopes | The key reads who it is and holds the scopes the run needs. No key gets 401. |
| 2 | Asking a question | The asker asks a yes/no question (202 `pending`). A retry with the same `Idempotency-Key` replays it. The question opens once its contract is deployed. |
| 3 | Reading a question | While open it has no result; it is in the asker's list. Later it reads `closed`, then `proposed`, then `final`. |
| 4 | Posting the result | After answers close the asker posts `yes`. A second result gets 409. The result becomes final after the challenge window. |
| 5 | Stream credentials | The asker reads the channel's ingest endpoint and stream key. The key is never shown. A channel with no stream key gets 412 `NO_PROVISIONED_KEY`, and the key check is skipped. |
| 6 | OAuth2 apps | The app gets a token as its developer and, after you sign in, as a user. With the user's token it lists questions, asks one, and reads the answers on it. |
| 7 | Answers on the question | The asker reads the answers, totalled per side. The API can't place an answer (refused with a 4xx). You answer once on xp.live, and the totals count it. |
| 8 | Abuse controls | The app's next question gets 409 `PREDICTION_APP_TOO_MANY_OPEN`. After staff stop the app, its token gets 401 `APP_DISABLED` and its question is voided. |
| 9 | Error cases | A malformed request gets 400, no `Idempotency-Key` gets 400, an unknown question gets 404, a result before answers close gets 412. |

A full run takes about **45 minutes**. Every question is a contract on Polygon: it takes about a minute to deploy, and a posted result waits out a 30-minute challenge window before it is final. That window is the contract's minimum and can't be shortened.

The run asks **two questions**: one by the asker's key, and one by the OAuth app. It stakes nothing itself; the one answer in step 7 is yours, placed on xp.live.

## Before the first run (once)

All of this is on staging, whose API is `https://api.xplive.dev`.

### Two accounts

- **The asker** is a **creator** who owns a channel with a stream key (**Studio → Channel settings → Stream key → Generate stream key**, if it has none). That channel must be **live for the whole run**: broadcast to it, or have staff open a loop session for it (**Admin → Channels → the channel → Start loop session**).
- **Someone to answer** in step 7: any account other than the asker, with test USDC (**Wallet → Add funds → Get test USDC**; the first deposit asks it to confirm it is 18 or older). You can leave this step out by typing `skip` when the run asks.

A new account is a viewer. Staff make the asker a creator; a viewer can't create keys or apps.

### The API key

As the asker, create a key on **Studio → Developer → Create an API key**, ticking **Read questions**, **Ask questions**, **Post results** and **Read your stream key**. It is shown once; copy it straight into `.env` as `XP_ASKER_KEY`.

### The OAuth app

1. Sign in as **the asker** and go to **Studio → Developer → Register an OAuth app**.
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
| `XP_ASKER_KEY` | the key above |
| `XP_APP_CLIENT_ID`, `XP_APP_CLIENT_SECRET` | from registering the app |
| `XP_APP_REDIRECT_URI` | the app's return address, exactly as registered |

## Running it

### On a web page (recommended)

With Bun (1.3 or later):

```bash
bun install
bun run ui
```

Or with Docker:

```bash
docker build -t xp-prediction-api-test-app .
docker run --rm --env-file .env -p 127.0.0.1:4000:4000 xp-prediction-api-test-app
```

Open http://localhost:4000 and press **Run**. Each step appears as it runs, with PASS, FAIL (what was expected and what came back) or SKIP (why). When the run needs you, a panel opens at the bottom of the page. Reloading the page shows the current run again; it doesn't start a new one.

The page shows step names and outcomes only. The keys stay in the server process, which listens on this machine only.

### Watching your channel

http://localhost:4000/watch is what a developer might build on the API: the asker's channel video beside their ten newest questions. Each question shows its status, close time and result, the pot on each side with the odds it gives (before fees), and how many answers and people back each side. It refreshes every 10 seconds.

The server reads `GET /v1/stream/playback`, `GET /v1/predictions` and `GET /v1/predictions/{id}/answers` with the asker's key; the page sees only what they return. The video plays the channel's live broadcast, a recording an admin loops on it, or a permitted Twitch channel in Twitch's player. The page plays the stream with [hls.js](https://github.com/video-dev/hls.js), loaded from jsDelivr, and falls back to the browser's own HLS player where hls.js can't run.

### In the terminal

```bash
bun run start
```

Or `docker run --rm -it --env-file .env xp-prediction-api-test-app bun run src/main.ts`. Keep `-it`: the run reads your answers from the terminal. Write the values in `.env` without quotes, because Docker would keep them.

### The three pauses

1. **Answering the question (step 7).** Sign in on xp.live as any account other than the asker, open the asker's channel, and answer the run's question (its text starts with `Test run`) with any side and amount. Then press Send (or Enter). Type `skip` to leave the step out.
2. **Signing in through the app (step 6).** The run shows a link. Open it, sign in as **the asker**, tick **Ask questions** on the consent page and approve. You land on the app's return address. Copy that whole address from the browser's address bar, paste it in, and send it.
3. **Stopping the app (step 8).** The run shows the app's client ID. Someone with staff access rejects that app in **Admin → OAuth apps**; then press Send.

### After the run

**Approve the app again** in **Admin → OAuth apps**, or the next run's app steps fail. Approving it again doesn't bring back the question its stop voided.

### The result

The run ends with a count of passed, failed and skipped steps. In the terminal it exits with:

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
| `src/run.ts` | Every step, in order. Start reading here. |
| `src/steps/asker.ts` | Steps 1–5 and 9: the channel owner's calls. |
| `src/steps/answers.ts` | Step 7: the answers on the question, totalled per side. |
| `src/steps/app.ts` | Steps 6 and 8: an OAuth app's two tokens, its limit and its stop. |
| `src/oauth.ts` | PKCE, the authorize link, and reading the code you paste back. |
| `src/http.ts` | A `fetch` wrapper: bearer token, `Idempotency-Key`, JSON or form bodies. |
| `src/questions.ts` | Reading a question from a response. |
| `src/main.ts` | The run in a terminal. |
| `src/server.ts`, `src/session.ts`, `src/ui/page.html` | The run as a web page: the local server, one run's events, and the page. |
| `src/watch.ts`, `src/ui/watch.html` | The watch page: the reads behind it, and the page with the video and the questions. |
| `src/runner.ts`, `src/poll.ts`, `src/config.ts` | Step reporting, polling, and reading `.env`. |

Checks for changes to this repo:

```bash
bun run typecheck
bun run lint
bun test src
```
