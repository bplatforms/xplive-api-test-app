import { describe, expect, test } from "bun:test";
import { pollUntil } from "./poll";

function fakeClock() {
  let at = 0;
  return {
    now: () => at,
    sleep: async (ms: number) => {
      at += ms;
    },
  };
}

describe("pollUntil", () => {
  test("reads until the value is done", async () => {
    const values = ["pending", "pending", "open"];
    const result = await pollUntil(
      async () => values.shift() ?? "never",
      (status) => status === "open",
      { intervalMs: 3_000, timeoutMs: 60_000, ...fakeClock() },
    );
    expect(result).toEqual({ ok: true, value: "open" });
  });

  test("gives up at the timeout with the last value read", async () => {
    const clock = fakeClock();
    let reads = 0;
    const result = await pollUntil(
      async () => {
        reads += 1;
        return "pending";
      },
      (status) => status === "open",
      { intervalMs: 3_000, timeoutMs: 10_000, ...clock },
    );
    expect(result).toEqual({ ok: false, last: "pending" });
    expect(reads).toBe(4);
    expect(clock.now()).toBeLessThanOrEqual(10_000);
  });
});
