import { describe, expect, test } from "bun:test";
import { parseAnswerTotals } from "./answers";

const BODY = {
  question_id: "q1",
  yes: { answers: 3, people: 2, stake_minor: 6_000_000 },
  no: { answers: 0, people: 0, stake_minor: 0 },
  people: 2,
};

describe("parseAnswerTotals", () => {
  test("reads the totals per side", () => {
    expect(parseAnswerTotals(BODY)).toEqual({
      questionId: "q1",
      yes: { answers: 3, people: 2, stakeMinor: 6_000_000 },
      no: { answers: 0, people: 0, stakeMinor: 0 },
      people: 2,
    });
  });

  test("a body missing a side fails the step", () => {
    const { no: _no, ...withoutNo } = BODY;
    expect(() => parseAnswerTotals(withoutNo)).toThrow("the totals have no no side");
  });
});
