/** What the run needs from the environment. Every value is required. */
export interface Config {
  readonly apiUrl: string;
  readonly askerKey: string;
  readonly revokedKey: string;
  readonly otherKey: string;
  readonly app: {
    readonly clientId: string;
    readonly clientSecret: string;
    readonly redirectUri: string;
  };
}

const VARIABLES = [
  "XP_API_URL",
  "XP_ASKER_KEY",
  "XP_REVOKED_KEY",
  "XP_OTHER_KEY",
  "XP_APP_CLIENT_ID",
  "XP_APP_CLIENT_SECRET",
  "XP_APP_REDIRECT_URI",
] as const;

type Variable = (typeof VARIABLES)[number];

export type ConfigResult =
  | { readonly ok: true; readonly config: Config }
  | { readonly ok: false; readonly problems: readonly string[] };

/** Reads the run's settings from `env`, naming every variable that is missing or malformed. */
export function readConfig(env: Readonly<Record<string, string | undefined>>): ConfigResult {
  const values = new Map<Variable, string>();
  const problems: string[] = [];
  for (const name of VARIABLES) {
    const value = env[name]?.trim() ?? "";
    if (value.length === 0) problems.push(`${name} is not set`);
    else values.set(name, value);
  }
  const apiUrl = values.get("XP_API_URL");
  if (apiUrl !== undefined && !isHttpUrl(apiUrl)) problems.push("XP_API_URL is not an http(s) URL");
  const redirectUri = values.get("XP_APP_REDIRECT_URI");
  if (redirectUri !== undefined && !isHttpUrl(redirectUri)) {
    problems.push("XP_APP_REDIRECT_URI is not an http(s) URL");
  }
  if (problems.length > 0) return { ok: false, problems };

  const get = (name: Variable): string => values.get(name) ?? "";
  return {
    ok: true,
    config: {
      apiUrl: get("XP_API_URL").replace(/\/+$/, ""),
      askerKey: get("XP_ASKER_KEY"),
      revokedKey: get("XP_REVOKED_KEY"),
      otherKey: get("XP_OTHER_KEY"),
      app: {
        clientId: get("XP_APP_CLIENT_ID"),
        clientSecret: get("XP_APP_CLIENT_SECRET"),
        redirectUri: get("XP_APP_REDIRECT_URI"),
      },
    },
  };
}

function isHttpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol } = new URL(value);
  return protocol === "https:" || protocol === "http:";
}
