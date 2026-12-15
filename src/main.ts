import { readConfig } from "./config";
import { createClient, isRecord } from "./http";
import { check, createRunner, expectStatus, summarize } from "./runner";

/*
 * Bun reads `.env` from the working directory on its own, so `bun run start` needs nothing more.
 * Inside Docker, pass it with `--env-file .env`.
 */
const config = readConfig(process.env);
if (!config.ok) {
  console.error("The run can't start:");
  for (const problem of config.problems) console.error(`  - ${problem}`);
  console.error(
    "Copy .env.example to .env and fill it in; the README says where each value comes from.",
  );
  process.exit(2);
}

const { apiUrl, askerKey } = config.config;
const api = createClient(apiUrl);
const runner = createRunner();

console.log(`Prediction API test run against ${apiUrl}`);

runner.section("Connection");
await runner.step("the asker's key identifies its user and scopes", async () => {
  const body = expectStatus(await api.request("GET", "v1/api-key", { token: askerKey }), 200);
  check(isRecord(body) && typeof body["user_id"] === "string", "no user_id in the answer");
  check(Array.isArray(body["scopes"]), "no scopes in the answer");
});

const summary = summarize(runner.records);
for (const line of summary.lines) console.log(line);
process.exit(summary.passed ? 0 : 1);
