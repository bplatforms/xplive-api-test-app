import { describe, expect, test } from "bun:test";
import { parseAnswer } from "./agent";

const PENDING = {
  id: "a1",
  side: "yes",
  stake_minor: 1_000_000,
  confirmed: false,
  settled_at: null,
  payout_minor: null,
  claimed_at: null,
  answered_at: "2026-12-16T07:00:00.000Z",
};

describe("parseAnswer", () => {
  test("reads a pending answer and a settled one", () => {
    expect(parseAnswer(PENDING)).toEqual({
      id: "a1",
      side: "yes",
      stakeMinor: 1_000_000,
      confirmed: false,
      settledAt: null,
      payoutMinor: null,
    });
    expect(
      parseAnswer({
        ...PENDING,
        confirmed: true,
        settled_at: "2026-12-16T08:00:00.000Z",
        payout_minor: 960_000,
      }),
    ).toMatchObject({ confirmed: true, payoutMinor: 960_000 });
  });

  test("fails the step on a shape the API doesn't document", () => {
    expect(() => parseAnswer({ ...PENDING, stake_minor: "1" })).toThrow("no stake_minor");
  });
});
