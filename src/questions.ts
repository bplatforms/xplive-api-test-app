import { isRecord } from "./http";
import { check } from "./runner";

/** A question's status, as `/v1/predictions/{id}` reports it. */
export type QuestionStatus = "pending" | "open" | "closed" | "proposed" | "final" | "voided";

const STATUSES: readonly QuestionStatus[] = [
  "pending",
  "open",
  "closed",
  "proposed",
  "final",
  "voided",
];

export interface QuestionResult {
  readonly outcome: "yes" | "no" | "void";
  readonly final: boolean;
}

/** The fields of a question this app reads. */
export interface Question {
  readonly id: string;
  readonly status: QuestionStatus;
  readonly closesAt: Date;
  readonly result: QuestionResult | null;
  readonly askedVia: string;
  /** The OAuth app that asked it, when `askedVia` is `app`. */
  readonly appId: string | null;
}

/** Reads a question from a `/v1` body, failing the step when the shape is not the documented one. */
export function parseQuestion(body: unknown): Question {
  check(isRecord(body), "the question is not a JSON object");
  const { id, status, closes_at: closesAt, result, asked_via: askedVia, app_id: appId } = body;
  check(typeof id === "string", "the question has no id");
  check(isStatus(status), `unknown question status: ${String(status)}`);
  check(typeof closesAt === "string", "the question has no closes_at");
  check(typeof askedVia === "string", "the question has no asked_via");
  check(
    appId === null || appId === undefined || typeof appId === "string",
    "the question's app_id is malformed",
  );
  return {
    id,
    status,
    closesAt: new Date(closesAt),
    result: parseResult(result),
    askedVia,
    appId: typeof appId === "string" ? appId : null,
  };
}

function parseResult(result: unknown): QuestionResult | null {
  if (result === null || result === undefined) return null;
  check(isRecord(result), "the question's result is not an object");
  const { outcome, final } = result;
  check(
    outcome === "yes" || outcome === "no" || outcome === "void",
    `unknown outcome: ${String(outcome)}`,
  );
  check(typeof final === "boolean", "the question's result has no final flag");
  return { outcome, final };
}

function isStatus(value: unknown): value is QuestionStatus {
  return STATUSES.some((status) => status === value);
}
