import { exchange, type Limits, TransportError } from "@/platform/providers/http";
import { testGoogleUrl } from "@/platform/start";
import { GoogleError } from "./errors";

// The one place a request to Google is made. The hosts are fixed: an address in a pasted key file is never used.

const HOSTS = {
  token: "https://oauth2.googleapis.com",
  consent: "https://accounts.google.com",
  webmasters: "https://www.googleapis.com",
  admin: "https://analyticsadmin.googleapis.com",
};
/** What a service account signs its request for, whichever address answers in a test. */
export const TOKEN_AUDIENCE = `${HOSTS.token}/token`;
export const SCOPES = { gsc: "https://www.googleapis.com/auth/webmasters.readonly", ga4: "https://www.googleapis.com/auth/analytics.readonly" };

const MB = 1024 * 1024;
const LIMITS: Limits = { received: 5 * MB, unpacked: 20 * MB };
const TIMEOUT = 15_000;

const address = (host: keyof typeof HOSTS, path: string) => {
  const test = testGoogleUrl();
  return new URL(test ? `/google${path}` : path, test ?? HOSTS[host]);
};
/** A stored secret is sealed for this, so one saved in a test never opens for Google. */
export const googleOrigin = () => testGoogleUrl() ?? HOSTS.token;

/** Where Google sends the browser back: the address an OAuth client has to have registered. */
export const callbackAddress = () => `${new URL(process.env.BETTER_AUTH_URL!).origin}/api/google/callback`;

/** Where the person's browser goes to sign in. In a test the app's own name for the fake means nothing to the browser. */
export function consentUrl(params: Record<string, string>) {
  const test = testGoogleUrl();
  const url = new URL(test ? "/google/o/oauth2/v2/auth" : "/o/oauth2/v2/auth", test?.replace("//fake-providers:", "//127.0.0.1:") ?? HOSTS.consent);
  url.search = new URLSearchParams(params).toString();
  return url.href;
}

async function ask(url: URL, options: Partial<Parameters<typeof exchange>[1]>) {
  try {
    return await exchange(url, { timeoutMs: TIMEOUT, limits: LIMITS, ...options });
  } catch (error) {
    if (error instanceof TransportError) throw new GoogleError(error.code === "not_sent" ? "not_sent" : "no_answer");
    throw error;
  }
}

const unwell = (status: number) => (status === 429 ? "too_many" : status >= 500 ? "provider_error" : null);

/** The token endpoint. Its refusals are short codes: which one says what is wrong. */
export async function postToken(form: Record<string, string>): Promise<unknown> {
  const { httpStatus, json } = await ask(address("token", "/token"), { method: "POST", form: new URLSearchParams(form) });
  if (httpStatus === 200) return json;
  const refused = (json as { error?: unknown } | null)?.error;
  if (refused === "invalid_grant") throw new GoogleError("google_revoked");
  if (refused === "invalid_client" || refused === "unauthorized_client") throw new GoogleError("google_client_refused");
  throw new GoogleError(unwell(httpStatus) ?? "not_understood");
}

/** A free read with an access token. */
export async function get(host: "webmasters" | "admin", path: string, token: string): Promise<unknown> {
  const { httpStatus, json } = await ask(address(host, path), { authorization: `Bearer ${token}` });
  if (httpStatus === 200) return json;
  const text = JSON.stringify(json ?? "");
  // Google says 403 for three different things: the API is off in the project, too many questions, no access.
  if (httpStatus === 403 && /SERVICE_DISABLED|accessNotConfigured|has not been used/.test(text)) throw new GoogleError("google_api_off");
  if (httpStatus === 403 && /rateLimitExceeded|quotaExceeded|RESOURCE_EXHAUSTED/i.test(text)) throw new GoogleError("too_many");
  if (httpStatus === 401 || httpStatus === 403) throw new GoogleError("google_no_access");
  throw new GoogleError(unwell(httpStatus) ?? "not_understood");
}
