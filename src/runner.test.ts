import { describe, expect, test } from "bun:test";
import { createRunner, expectStatus, StepFailure, summarize } from "./runner";

function quietRunner() {
  const lines: string[] = [];
  return { lines, runner: createRunner({ print: (line) => lines.push(line), now: () => 0 }) };
}

describe("createRunner", () => {
  test("records passes, failures and skips, and keeps going after a failure", async () => {
    const { lines, runner } = quietRunner();
    expect(await runner.step("works", async () => 42)).toBe(42);
    expect(
      await runner.step("breaks", async () => {
        throw new StepFailure("expected 403, got 200");
      }),
    ).toBeUndefined();
    runner.skip("depends on breaks", "no question to read");

    expect(runner.records.map((r) => [r.name, r.outcome])).toEqual([
      ["works", "pass"],
      ["breaks", "fail"],
      ["depends on breaks", "skip"],
    ]);
    expect(lines).toContain("        expected 403, got 200");
  });
});

describe("summarize", () => {
  test("passes only when every step passed", () => {
    expect(summarize([{ name: "a", outcome: "pass", ms: 1 }]).passed).toBe(true);
    expect(summarize([{ name: "a", outcome: "skip", ms: 0 }]).passed).toBe(false);
  });
});

describe("expectStatus", () => {
  const res = (status: number, body: unknown) => ({ status, headers: new Headers(), body });

  test("returns the body when the status and code match", () => {
    const body = { error: { code: "MISSING_SCOPE" } };
    expect(expectStatus(res(403, body), 403, "MISSING_SCOPE")).toBe(body);
  });

  test("fails naming what came back", () => {
    expect(() =>
      expectStatus(res(403, { error: { code: "BANNED" } }), 403, "MISSING_SCOPE"),
    ).toThrow('expected 403 MISSING_SCOPE, got 403\n{"error":{"code":"BANNED"}}');
  });
});
