import { describe, expect, test } from "bun:test";
import { parseQuestion } from "./questions";

const OPEN = {
  id: "q1",
  question: "Yes?",
  status: "open",
  closes_at: "2026-12-15T15:00:00.000Z",
  result: null,
  asked_via: "api_key",
  app_id: null,
};

describe("parseQuestion", () => {
  test("reads the documented shape, with and without a result", () => {
    expect(parseQuestion(OPEN)).toEqual({
      id: "q1",
      status: "open",
      closesAt: new Date("2026-12-15T15:00:00.000Z"),
      result: null,
      askedVia: "api_key",
      appId: null,
    });
    const proposed = parseQuestion({
      ...OPEN,
      status: "proposed",
      result: { outcome: "yes", final: false, posted_at: "2026-12-15T15:01:00.000Z" },
    });
    expect(proposed.result).toEqual({ outcome: "yes", final: false });
  });

  test("fails the step on a shape the API doesn't document", () => {
    expect(() => parseQuestion({ ...OPEN, status: "settled" })).toThrow("unknown question status");
    expect(() => parseQuestion({ ...OPEN, result: { outcome: "maybe" } })).toThrow(
      "unknown outcome",
    );
  });
});
