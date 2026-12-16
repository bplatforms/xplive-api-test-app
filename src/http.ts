/**
 * A small client for the xp.live API over plain HTTP: what any outside developer would write.
 * It never throws on a refusal; every response comes back with its status and parsed body, so a
 * step can check refusals as carefully as successes.
 */

export interface ApiResponse {
  readonly status: number;
  readonly headers: Headers;
  /** The parsed JSON body, or `undefined` when there was none or it wasn't JSON. */
  readonly body: unknown;
}

export interface RequestOptions {
  /** An API key or an OAuth access token, sent as `Authorization: Bearer`. */
  readonly token?: string;
  readonly body?: unknown;
  /** A form-encoded body, as the OAuth token endpoint takes. Not with `body`. */
  readonly form?: Readonly<Record<string, string>>;
  /** Sent as the `Idempotency-Key` header, which every `/v1` write needs. */
  readonly idempotencyKey?: string;
  readonly query?: Readonly<Record<string, string>>;
}

export interface ApiClient {
  readonly baseUrl: string;
  request(method: string, path: string, options?: RequestOptions): Promise<ApiResponse>;
}

/** How long one request may take before it is abandoned. */
const REQUEST_TIMEOUT_MS = 30_000;

/** A client for `baseUrl`, using `fetchImpl` so tests can answer without a network. */
export function createClient(baseUrl: string, fetchImpl: typeof fetch = fetch): ApiClient {
  return {
    baseUrl,
    async request(method, path, options = {}) {
      const url = new URL(path, `${baseUrl}/`);
      for (const [name, value] of Object.entries(options.query ?? {})) {
        url.searchParams.set(name, value);
      }
      const headers = new Headers({ accept: "application/json" });
      if (options.token !== undefined) headers.set("authorization", `Bearer ${options.token}`);
      if (options.idempotencyKey !== undefined) {
        headers.set("idempotency-key", options.idempotencyKey);
      }
      let body: string | undefined;
      if (options.form !== undefined) {
        headers.set("content-type", "application/x-www-form-urlencoded");
        body = new URLSearchParams(options.form).toString();
      } else if (options.body !== undefined) {
        headers.set("content-type", "application/json");
        body = JSON.stringify(options.body);
      }
      const res = await fetchImpl(url, {
        method,
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        ...(body === undefined ? {} : { body }),
      });
      return { status: res.status, headers: res.headers, body: await readJson(res) };
    },
  };
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The `error.code` of a refusal body (`{ "error": { "code": "…" } }`), if it has one. */
export function errorCode(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const error = body["error"];
  if (!isRecord(error)) return undefined;
  const code = error["code"];
  return typeof code === "string" ? code : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
