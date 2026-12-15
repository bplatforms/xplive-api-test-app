import { describe, expect, test } from "bun:test";
import { readConfig } from "./config";

const FULL = {
  XP_API_URL: "https://api.xplive.dev/",
  XP_ASKER_KEY: "xp_asker",
  XP_REVOKED_KEY: "xp_revoked",
  XP_AGENT_KEY: "xp_agent",
  XP_APP_CLIENT_ID: "client",
  XP_APP_CLIENT_SECRET: "xpcs_secret",
  XP_APP_REDIRECT_URI: "https://game.example.com/callback",
};

describe("readConfig", () => {
  test("reads every value, without the URL's trailing slash", () => {
    const result = readConfig(FULL);
    expect(result).toEqual({
      ok: true,
      config: {
        apiUrl: "https://api.xplive.dev",
        askerKey: "xp_asker",
        revokedKey: "xp_revoked",
        agentKey: "xp_agent",
        app: {
          clientId: "client",
          clientSecret: "xpcs_secret",
          redirectUri: "https://game.example.com/callback",
        },
      },
    });
  });

  test("names every missing or malformed variable at once", () => {
    const result = readConfig({ ...FULL, XP_AGENT_KEY: " ", XP_API_URL: "api.xplive.dev" });
    expect(result).toEqual({
      ok: false,
      problems: ["XP_AGENT_KEY is not set", "XP_API_URL is not an http(s) URL"],
    });
  });
});
