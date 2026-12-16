import { describe, expect, test } from "bun:test";
import { authorizeLink, createPkce, readPastedCode } from "./oauth";

describe("createPkce", () => {
  test("derives the S256 challenge from the verifier", async () => {
    // RFC 7636, appendix B.
    const random = new Uint8Array([
      116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77,
      105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
    ]);
    expect(await createPkce(random)).toEqual({
      verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
      challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    });
  });
});

describe("authorizeLink", () => {
  test("carries everything the provider requires", () => {
    const link = new URL(
      authorizeLink({
        apiUrl: "https://api.xplive.dev",
        clientId: "client-1",
        redirectUri: "https://game.example.com/callback",
        scopes: ["predictions:read", "predictions:create"],
        state: "s1",
        challenge: "c1",
      }),
    );
    expect(link.origin + link.pathname).toBe("https://api.xplive.dev/api/auth/oauth2/authorize");
    expect(Object.fromEntries(link.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-1",
      redirect_uri: "https://game.example.com/callback",
      scope: "predictions:read predictions:create",
      state: "s1",
      code_challenge: "c1",
      code_challenge_method: "S256",
      resource: "https://api.xplive.dev/v1",
    });
  });
});

describe("readPastedCode", () => {
  test("takes the code from the return address, or a bare code", () => {
    expect(readPastedCode("https://game.example.com/callback?code=abc&state=s1", "s1")).toEqual({
      ok: true,
      code: "abc",
    });
    expect(readPastedCode("  abc  ", "s1")).toEqual({ ok: true, code: "abc" });
  });

  test("refuses another run's state, a denial, and an empty paste", () => {
    expect(readPastedCode("https://game.example.com/callback?code=abc&state=other", "s1").ok).toBe(
      false,
    );
    expect(
      readPastedCode("https://game.example.com/callback?error=access_denied&state=s1", "s1"),
    ).toEqual({ ok: false, reason: "the sign-in came back with error=access_denied" });
    expect(readPastedCode("", "s1").ok).toBe(false);
  });
});
