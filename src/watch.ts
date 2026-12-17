import { type ApiClient, errorCode, isRecord } from "./http";

/*
 * What the watch page shows: the asker's channel video, and their recent questions with the
 * answers on each. Read here with the asker's key, so the key never reaches the browser; the page
 * gets the API's own JSON, as documented, plus a refusal code when a read fails.
 */

/** How many of the asker's newest questions the page lists. */
const QUESTIONS_SHOWN = 10;

/** A read the API refused, by its status and error code. */
export interface Refusal {
  readonly status: number;
  readonly code: string | null;
}

export interface WatchQuestion {
  /** The question as `GET /v1/predictions` lists it. */
  readonly question: Record<string, unknown>;
  /** `GET /v1/predictions/{id}/answers`, or why it could not be read. */
  readonly answers: Record<string, unknown> | Refusal;
}

export interface WatchView {
  /** `GET /v1/stream/playback`, or why it could not be read. */
  readonly playback: Record<string, unknown> | Refusal;
  readonly questions: readonly WatchQuestion[] | Refusal;
}

/** Answers on a question whose status no longer changes them (`final`, `voided`), by question id. */
export type SettledAnswers = Map<string, Record<string, unknown>>;

const SETTLED_STATUSES: readonly unknown[] = ["final", "voided"];

/**
 * Reads everything the watch page shows, in parallel where the API allows it. A settled question's
 * answers are read once and kept in `settled`: a key may make 120 calls a minute, and ten
 * questions' answers every refresh would spend most of them on numbers that cannot change.
 */
export async function readWatchView(
  api: ApiClient,
  key: string,
  settled: SettledAnswers = new Map(),
): Promise<WatchView> {
  const [playback, list] = await Promise.all([
    api.request("GET", "v1/stream/playback", { token: key }),
    api.request("GET", "v1/predictions", {
      token: key,
      query: { limit: String(QUESTIONS_SHOWN) },
    }),
  ]);

  const items = list.status === 200 && isRecord(list.body) ? list.body["items"] : undefined;
  const questions = Array.isArray(items)
    ? await Promise.all(
        items.filter(isRecord).map(async (question): Promise<WatchQuestion> => {
          const id = String(question["id"]);
          const kept = settled.get(id);
          if (kept !== undefined) return { question, answers: kept };
          const res = await api.request("GET", `v1/predictions/${encodeURIComponent(id)}/answers`, {
            token: key,
          });
          if (res.status !== 200 || !isRecord(res.body)) return { question, answers: refusal(res) };
          if (SETTLED_STATUSES.includes(question["status"])) settled.set(id, res.body);
          return { question, answers: res.body };
        }),
      )
    : refusal(list);

  return {
    playback:
      playback.status === 200 && isRecord(playback.body) ? playback.body : refusal(playback),
    questions,
  };
}

function refusal(res: { readonly status: number; readonly body: unknown }): Refusal {
  return { status: res.status, code: errorCode(res.body) ?? null };
}
