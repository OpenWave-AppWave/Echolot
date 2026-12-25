import { exchange, TransportError, withStatus } from "@/platform/providers/http";
import { testIndexNowUrl } from "@/platform/start";

// The one place a request to IndexNow is made. It passes the addresses on to the search engines that take part.

const HOST = "https://api.indexnow.org";
const KB = 1024;

/** Addresses one request may hold. */
export const MOST_AT_ONCE = 10_000;

const REFUSALS: Record<number, string> = { 400: "indexnow_not_valid", 403: "indexnow_key_refused", 422: "indexnow_urls_refused", 429: "too_many" };
/** `accepted`: taken, never "indexed". The code of an accepted one: the key is still being checked. */
export type IndexNowAnswer = { accepted: boolean; code: string | null; /** Its status and body; null when no answer came. */ raw: { packed: Buffer; bytes: number } | null };

/** Tells which addresses of `host` changed. Never throws for what the network or IndexNow did, and is never repeated by itself. */
export async function tell(message: { host: string; key: string; keyLocation: string; urlList: string[] }): Promise<IndexNowAnswer> {
  const test = testIndexNowUrl();
  try {
    const got = await exchange(new URL(test ? "/indexnow/indexnow" : "/indexnow", test ?? HOST), { method: "POST", body: message, timeoutMs: 60_000, limits: { received: 64 * KB, unpacked: 64 * KB } });
    const { httpStatus } = got;
    const raw = withStatus(got);
    if (httpStatus === 200 || httpStatus === 202) return { accepted: true, code: httpStatus === 202 ? "indexnow_key_pending" : null, raw };
    return { accepted: false, code: REFUSALS[httpStatus] ?? (httpStatus >= 500 ? "provider_error" : "not_understood"), raw };
  } catch (error) {
    if (error instanceof TransportError) return { accepted: false, code: error.code, raw: null };
    throw error;
  }
}
