/*
 * OAuth helpers with no I/O: PKCE, the authorize link, and reading what the person pastes back.
 */

export interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}

/** A PKCE pair: a random verifier, and its S256 challenge (the only method xp.live accepts). */
export async function createPkce(random: Uint8Array = randomBytes(32)): Promise<Pkce> {
  const verifier = base64Url(random);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

/** The protected resource tokens are issued for: the API's `/v1`. */
export function apiResource(apiUrl: string): string {
  return `${apiUrl}/v1`;
}

export interface AuthorizeLinkInput {
  readonly apiUrl: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scopes: readonly string[];
  readonly state: string;
  readonly challenge: string;
}

/** Where the person signs in and approves the app. */
export function authorizeLink(input: AuthorizeLinkInput): string {
  const url = new URL(`${input.apiUrl}/api/auth/oauth2/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", input.scopes.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", apiResource(input.apiUrl));
  return url.toString();
}

export type PastedCode =
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Reads what the person pasted: the whole address they were sent back to, or the code alone. When
 * it is an address, its `state` must be the one this run sent, and a denial is reported as such.
 */
export function readPastedCode(pasted: string, expectedState: string): PastedCode {
  const text = pasted.trim();
  if (text.length === 0) return { ok: false, reason: "nothing was pasted" };
  if (!URL.canParse(text)) return { ok: true, code: text };

  const params = new URL(text).searchParams;
  const error = params.get("error");
  if (error !== null) return { ok: false, reason: `the sign-in came back with error=${error}` };
  if (params.get("state") !== expectedState) {
    return { ok: false, reason: "the state in the address isn't the one this run sent" };
  }
  const code = params.get("code");
  if (code === null || code.length === 0) {
    return { ok: false, reason: "the address has no code" };
  }
  return { ok: true, code };
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}
