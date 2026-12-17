import { describe, expect, test } from "bun:test";
import { createClient } from "./http";
import { readWatchView } from "./watch";

/** A fake API answering by path, recording each request's path and key. */
function fakeApi(answers: Record<string, () => Response>) {
  const seen: { path: string; auth: string | null }[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    seen.push({ path: url.pathname, auth: new Headers(init?.headers).get("authorization") });
    const answer = answers[url.pathname];
    return answer === undefined
      ? Response.json({ error: { code: "NOPE" } }, { status: 404 })
      : answer();
  }) as typeof fetch;
  return { api: createClient("https://api.example.com", fakeFetch), seen };
}

const QUESTION = {
  id: "q1",
  question: "Cars?",
  status: "open",
  pot: { yes_minor: 1, no_minor: 2 },
};
const TOTALS = {
  question_id: "q1",
  yes: { answers: 1, people: 1, stake_minor: 1 },
  no: { answers: 2, people: 2, stake_minor: 2 },
  people: 3,
};

describe("readWatchView", () => {
  test("reads the playback, the newest questions and each one's answers, all with the key", async () => {
    const { api, seen } = fakeApi({
      "/v1/stream/playback": () => Response.json({ kind: "ivs", playback_url: null, live: false }),
      "/v1/predictions": () => Response.json({ items: [QUESTION] }),
      "/v1/predictions/q1/answers": () => Response.json(TOTALS),
    });

    const view = await readWatchView(api, "xpu_key");

    expect(view).toEqual({
      playback: { kind: "ivs", playback_url: null, live: false },
      questions: [{ question: QUESTION, answers: TOTALS }],
    });
    expect(seen.every((request) => request.auth === "Bearer xpu_key")).toBe(true);
  });

  test("passes a refusal on as its status and code, without failing the other reads", async () => {
    const { api } = fakeApi({
      "/v1/predictions": () => Response.json({ items: [QUESTION] }),
      "/v1/predictions/q1/answers": () =>
        Response.json({ error: { code: "INSUFFICIENT_SCOPE" } }, { status: 403 }),
    });

    const view = await readWatchView(api, "xpu_key");

    expect(view.playback).toEqual({ status: 404, code: "NOPE" });
    expect(view.questions).toEqual([
      { question: QUESTION, answers: { status: 403, code: "INSUFFICIENT_SCOPE" } },
    ]);
  });

  test("a settled question's answers are read once, an open one's every time", async () => {
    const FINAL = { ...QUESTION, id: "q2", status: "final" };
    const { api, seen } = fakeApi({
      "/v1/stream/playback": () => Response.json({ kind: "ivs", playback_url: null, live: false }),
      "/v1/predictions": () => Response.json({ items: [QUESTION, FINAL] }),
      "/v1/predictions/q1/answers": () => Response.json(TOTALS),
      "/v1/predictions/q2/answers": () => Response.json({ ...TOTALS, question_id: "q2" }),
    });
    const settled = new Map<string, Record<string, unknown>>();

    await readWatchView(api, "xpu_key", settled);
    const second = await readWatchView(api, "xpu_key", settled);

    const reads = (path: string) => seen.filter((request) => request.path === path).length;
    expect(reads("/v1/predictions/q1/answers")).toBe(2);
    expect(reads("/v1/predictions/q2/answers")).toBe(1);
    expect(second.questions).toEqual([
      { question: QUESTION, answers: TOTALS },
      { question: FINAL, answers: { ...TOTALS, question_id: "q2" } },
    ]);
  });

  test("a refused list is a refusal, not an empty list", async () => {
    const { api } = fakeApi({
      "/v1/predictions": () => new Response(null, { status: 401 }),
    });

    expect((await readWatchView(api, "xpu_key")).questions).toEqual({ status: 401, code: null });
  });
});
