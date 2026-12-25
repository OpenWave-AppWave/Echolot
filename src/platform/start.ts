import { parseKeys } from "@/platform/secrets/secrets";

type Env = Record<string, string | undefined>;
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

const isLocal = (address: string | undefined) => LOOPBACK.includes(URL.parse(address ?? "")?.hostname ?? "");

/** The run made of fake steps exists only where the operator asked for it and the app is reached on this machine alone. */
export const testRunsAllowed = (env: Env = process.env) => env.ALLOW_TEST_RUNS === "1" && isLocal(env.BETTER_AUTH_URL);

/** The compose service of the fake providers. */
const FAKE_PROVIDERS = "fake-providers";

/**
 * Where the tests' fake provider answers, or null. It would receive the credentials, so only an address of this machine or of
 * the local compose network is allowed, only for an app reached on this machine, and never with real credentials.
 */
function testUrl(env: Env, name: string, realCredentials: boolean): string | null {
  const address = env[name];
  if (!address) return null;
  const url = URL.parse(address);
  const allowed = url !== null && url.protocol === "http:" && [...LOOPBACK, FAKE_PROVIDERS].includes(url.hostname) && url.href === `${url.origin}/` && isLocal(env.BETTER_AUTH_URL);
  if (!allowed || realCredentials) throw new Error(`${name} is for local tests only: remove it`);
  return url.origin;
}
export const testProviderUrl = (env: Env = process.env) => testUrl(env, "DATAFORSEO_TEST_URL", Boolean(env.DATAFORSEO_LOGIN && !env.DATAFORSEO_LOGIN.endsWith("@example.com")));
export const testModelUrl = (env: Env = process.env) => testUrl(env, "OPENROUTER_TEST_URL", Boolean(env.OPENROUTER_API_KEY && !env.OPENROUTER_API_KEY.startsWith("invented-")));
/** Real Google credentials never go to the fake one: the invented ones are all under example names. */
export const testGoogleUrl = (env: Env = process.env) =>
  testUrl(env, "GOOGLE_TEST_URL", Boolean((env.GOOGLE_SERVICE_ACCOUNT && !env.GOOGLE_SERVICE_ACCOUNT.includes("@example")) || (env.GOOGLE_OAUTH_CLIENT_SECRET && !env.GOOGLE_OAUTH_CLIENT_SECRET.startsWith("invented-"))));
export const testBingUrl = (env: Env = process.env) => testUrl(env, "BING_TEST_URL", false);
export const testIndexNowUrl = (env: Env = process.env) => testUrl(env, "INDEXNOW_TEST_URL", false);
export const testBotAddressesUrl = (env: Env = process.env) => testUrl(env, "BOT_ADDRESSES_TEST_URL", false);
/** Where websites whose names end with `.example` are read. */
export const testWebsitesUrl = (env: Env = process.env) => testUrl(env, "WEBSITES_TEST_URL", false);

/** What is wrong with a process's environment, by name and never by value. */
export function problems(env: Env, process: "web" | "worker"): string[] {
  const found: string[] = [];
  if (!env.DATABASE_URL) found.push("DATABASE_URL is not set");
  if (env.ALLOW_TEST_RUNS && !isLocal(env.BETTER_AUTH_URL)) found.push("ALLOW_TEST_RUNS is for local tests only: remove it");
  if (Boolean(env.DATAFORSEO_LOGIN) !== Boolean(env.DATAFORSEO_PASSWORD)) found.push("DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD must be set together");
  if (Boolean(env.GOOGLE_OAUTH_CLIENT_ID) !== Boolean(env.GOOGLE_OAUTH_CLIENT_SECRET)) found.push("GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET must be set together");
  for (const check of [() => testProviderUrl(env), () => testModelUrl(env), () => testGoogleUrl(env), () => testBingUrl(env), () => testIndexNowUrl(env), () => testBotAddressesUrl(env), () => testWebsitesUrl(env), () => parseKeys(env.ENCRYPTION_KEYS)]) {
    try {
      check();
    } catch (error) {
      found.push((error as Error).message);
    }
  }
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
