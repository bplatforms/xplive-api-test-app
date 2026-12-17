import { readConfig } from "./config";
import { createClient, isRecord } from "./http";
import { type Session, type SessionEvent, startSession } from "./session";
import { readWatchView, type SettledAnswers, type WatchView } from "./watch";

/*
 * The run as a web page: `bun run ui`, then open http://localhost:4000. The keys stay on this
 * server; the page only sees step names, outcomes and the two questions the run asks.
 *
 * http://localhost:4000/watch is the other page: the asker's channel video beside their questions
 * and the answers on each, read here with the asker's key.
 *
 * It listens on 127.0.0.1 unless HOST says otherwise (the Docker image sets 0.0.0.0 and is
 * published on the host's 127.0.0.1 only). Every POST must carry an `X-Test-App` header: a page
 * from another site can't send one without a CORS preflight this server never answers, so it
 * can't start a run with your keys.
 */
const PAGE = Bun.file(new URL("./ui/page.html", import.meta.url));
const WATCH_PAGE = Bun.file(new URL("./ui/watch.html", import.meta.url));
const config = readConfig(process.env);
const port = Number(process.env["PORT"] ?? "4000");
const hostname = process.env["HOST"] ?? "127.0.0.1";
let session: Session | undefined;
/** How long one read of the watch page is shown to every tab, so tabs don't multiply the calls. */
const WATCH_REFRESH_MS = 10_000;
const settledAnswers: SettledAnswers = new Map();
let watchView: { readonly at: number; readonly view: Promise<WatchView> } | undefined;

const server = Bun.serve({
  port,
  hostname,
  idleTimeout: 0,
  routes: {
    "/": () => new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } }),
    "/state": () =>
      Response.json({
        problems: config.ok ? [] : config.problems,
        apiUrl: config.ok ? config.config.apiUrl : null,
        running: session !== undefined && !session.finished,
      }),
    "/events": (req) => eventStream(req),
    "/watch": () =>
      new Response(WATCH_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } }),
    // Read-only, and nothing in it is secret, so it needs no X-Test-App header.
    "/watch/data": async () => {
      if (!config.ok) return Response.json({ error: "CONFIG_INVALID" }, { status: 412 });
      if (watchView === undefined || Date.now() - watchView.at >= WATCH_REFRESH_MS) {
        const api = createClient(config.config.apiUrl);
        watchView = {
          at: Date.now(),
          view: readWatchView(api, config.config.askerKey, settledAnswers),
        };
      }
      return Response.json(await watchView.view, { headers: { "cache-control": "no-store" } });
    },
    "/run": {
      POST: (req) => {
        if (!fromPage(req)) return forbidden();
        if (!config.ok) return Response.json({ error: "CONFIG_INVALID" }, { status: 412 });
        if (session !== undefined && !session.finished) {
          return Response.json({ error: "RUN_IN_PROGRESS" }, { status: 409 });
        }
        session = startSession(config.config, new Date());
        return Response.json({ runId: session.runId }, { status: 202 });
      },
    },
    "/reply": {
      POST: async (req) => {
        if (!fromPage(req)) return forbidden();
        const body: unknown = await req.json().catch(() => undefined);
        const id = isReply(body) ? body.id : undefined;
        const text = isReply(body) ? body.text : "";
        if (session === undefined || id === undefined || !session.reply(id, text)) {
          return Response.json({ error: "NOT_WAITING" }, { status: 409 });
        }
        return new Response(null, { status: 204 });
      },
    },
  },
  fetch: () => new Response("Not found", { status: 404 }),
});

console.log(`Prediction API test app: http://${server.hostname}:${server.port}`);
if (!config.ok)
  console.log("The run can't start until .env is complete; the page lists what's missing.");

/** Server-sent events: everything the current run has said so far, then each new event. */
function eventStream(req: Request): Response {
  const current = session;
  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: SessionEvent) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      if (current === undefined) return;
      for (const event of current.events) send(event);
      unsubscribe = current.subscribe(send);
      req.signal.addEventListener("abort", () => unsubscribe());
    },
    cancel() {
      unsubscribe();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
  });
}

function fromPage(req: Request): boolean {
  return req.headers.get("x-test-app") === "1";
}

function forbidden(): Response {
  return Response.json({ error: "MISSING_X_TEST_APP_HEADER" }, { status: 403 });
}

function isReply(body: unknown): body is { id: number; text: string } {
  return isRecord(body) && typeof body["id"] === "number" && typeof body["text"] === "string";
}
