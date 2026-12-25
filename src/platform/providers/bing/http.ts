import { exchange, type Limits, TransportError } from "@/platform/providers/http";
import { testBingUrl } from "@/platform/start";
import { BingError } from "./errors";

// The one place a request to Bing Webmaster Tools is made. Bing takes the key in the address, so the address never leaves this
// file: no error, log or stored row holds it.

const HOST = "https://ssl.bing.com";
const MB = 1024 * 1024;
const LIMITS: Limits = { received: 5 * MB, unpacked: 20 * MB };

/** A stored key is sealed for this, so one saved in a test never opens for Bing. */
export const bingOrigin = () => testBingUrl() ?? HOST;

/** What Bing answered, out of its wrapping, and whole and packed as it is kept. */
export type Answer = { json: unknown; raw: { packed: Buffer; bytes: number } };

/** The codes of Bing's own errors; any other one is not understood. */
const REFUSALS: Record<number, BingError["code"]> = { 1: "provider_error", 2: "provider_error", 3: "bing_key_refused", 4: "too_many", 5: "too_many", 13: "bing_no_access", 14: "bing_no_access" };

/** One free question, or with a `body` one submission of addresses. */
export async function call(method: string, key: string, params: Record<string, string> = {}, body?: unknown): Promise<Answer> {
  const test = testBingUrl();
  const url = new URL(`${test ? "/bing" : ""}/webmaster/api.svc/json/${method}`, test ?? HOST);
  url.search = new URLSearchParams({ ...params, apikey: key }).toString();
  const { httpStatus, json, packed, bytes } = await exchange(url, { ...(body !== undefined && { method: "POST", body }), timeoutMs: 30_000, limits: LIMITS }).catch((error: unknown) => {
    if (error instanceof TransportError) throw new BingError(error.code === "not_sent" || error.code === "too_large" ? error.code : "no_answer");
    throw error;
  });
  const said = (json ?? {}) as { d?: unknown; ErrorCode?: unknown };
  if (httpStatus === 200 && "d" in said) return { json: said.d, raw: { packed, bytes } };
  throw new BingError(REFUSALS[Number(said.ErrorCode)] ?? (httpStatus === 429 ? "too_many" : httpStatus >= 500 ? "provider_error" : "not_understood"));
}
