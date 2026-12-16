import { describe, expect, test } from "bun:test";
import { createRunner, expectStatus, type RunnerEvent, StepFailure, summarize } from "./runner";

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

describe("createRunner events", () => {
  test("reports sections, each step's start and its record, skips included", async () => {
    const events: RunnerEvent[] = [];
    const runner = createRunner({ print: () => {}, now: () => 0, onEvent: (e) => events.push(e) });
    runner.section("1. Keys");
    await runner.step("passes", async () => 1);
    runner.skip("skipped", "no question");
    expect(events).toEqual([
      { kind: "section", title: "1. Keys" },
      { kind: "start", name: "passes" },
      { kind: "end", record: { name: "passes", outcome: "pass", ms: 0 } },
      { kind: "end", record: { name: "skipped", outcome: "skip", ms: 0, detail: "no question" } },
    ]);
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
