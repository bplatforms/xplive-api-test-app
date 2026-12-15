import { describe, expect, test } from "bun:test";
import { createClient, errorCode } from "./http";

describe("createClient", () => {
  test("sends the token, idempotency key, query and JSON body, and parses the answer", async () => {
    const seen: Request[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push(new Request(input instanceof Request ? input.url : input.toString(), init));
      return Response.json({ id: "q1", status: "pending" }, { status: 202 });
    }) as typeof fetch;
    const api = createClient("https://api.example.com", fakeFetch);

    const res = await api.request("POST", "v1/predictions", {
      token: "xp_key",
      idempotencyKey: "ask-1",
      query: { limit: "5" },
      body: { question: "Q?", closes_in_seconds: 120 },
    });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ id: "q1", status: "pending" });
    const [sent] = seen;
    expect(sent?.url).toBe("https://api.example.com/v1/predictions?limit=5");
    expect(sent?.headers.get("authorization")).toBe("Bearer xp_key");
    expect(sent?.headers.get("idempotency-key")).toBe("ask-1");
    expect(await sent?.json()).toEqual({ question: "Q?", closes_in_seconds: 120 });
  });

  test("returns a refusal instead of throwing, and an empty body as undefined", async () => {
    const fakeFetch = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch;
    const res = await createClient("https://api.example.com", fakeFetch).request(
      "GET",
      "v1/api-key",
    );
    expect(res.status).toBe(401);
    expect(res.body).toBeUndefined();
  });
});

describe("errorCode", () => {
  test("reads error.code, and nothing from any other shape", () => {
    expect(errorCode({ error: { code: "MISSING_SCOPE", scope: "x" } })).toBe("MISSING_SCOPE");
    expect(errorCode({ error: "nope" })).toBeUndefined();
    expect(errorCode(undefined)).toBeUndefined();
  });
});
