import { parseKeys } from "@/platform/secrets/secrets";

type Env = Record<string, string | undefined>;
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

const isLocal = (address: string | undefined) => LOOPBACK.includes(URL.parse(address ?? "")?.hostname ?? "");

/** The run made of fake steps exists only where the operator asked for it and the app is reached on this machine alone. */
export const testRunsAllowed = (env: Env = process.env) => env.ALLOW_TEST_RUNS === "1" && isLocal(env.BETTER_AUTH_URL);

/** What is wrong with a process's environment, by name and never by value. */
export function problems(env: Env, process: "web" | "worker"): string[] {
  const found: string[] = [];
  if (!env.DATABASE_URL) found.push("DATABASE_URL is not set");
  if (env.ALLOW_TEST_RUNS && !isLocal(env.BETTER_AUTH_URL)) found.push("ALLOW_TEST_RUNS is for local tests only: remove it");
  if (process === "worker") return found;

  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) found.push("BETTER_AUTH_SECRET is not set");
  else if (secret.length < 32 || new Set(secret).size < 10) found.push("BETTER_AUTH_SECRET must be at least 32 random characters (openssl rand -base64 32)");

  let url: URL | null = null;
  try {
    url = new URL(env.BETTER_AUTH_URL ?? "");
  } catch {}
  const local = url !== null && LOOPBACK.includes(url.hostname);
  if (!env.BETTER_AUTH_URL) found.push("BETTER_AUTH_URL is not set");
  else if (!url || url.origin !== env.BETTER_AUTH_URL.replace(/\/$/, "") || !(url.protocol === "https:" || (local && url.protocol === "http:"))) found.push("BETTER_AUTH_URL must be the public https address of the app, without a path");

  try {
    parseKeys(env.ENCRYPTION_KEYS);
  } catch (error) {
    found.push((error as Error).message);
  }
  // The library reads these two by itself, and they would win over what was checked above.
  for (const name of ["BETTER_AUTH_SECRETS", "BETTER_AUTH_TRUSTED_ORIGINS"]) if (env[name]) found.push(`${name} is not supported: remove it`);
  if (env.INSECURE_MAIL_TEST_HOSTS && !local) found.push("INSECURE_MAIL_TEST_HOSTS is for local tests only: remove it");
  return found;
}

/** Ends the process with a clear message instead of failing later, on somebody's request. */
export function checkEnvironment(kind: "web" | "worker") {
  const found = problems(process.env, kind);
  if (!found.length) return;
  for (const problem of found) console.error(`cannot start: ${problem}`);
  process.exit(1);
}
