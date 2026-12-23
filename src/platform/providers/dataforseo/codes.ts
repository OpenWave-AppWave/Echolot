/**
 * What a status of DataForSEO means for the app. `queued`: ask again later. `ours`: the request was wrong, repeating it
 * changes nothing. `stopped`: nothing works until a person acts. `busy`: too much at once. `passing`: may work by itself.
 */
export type Meaning = "done" | "partial" | "queued" | "empty" | "ours" | "stopped" | "inactive" | "busy" | "passing" | "gone" | "page" | "unknown";

// https://docs.dataforseo.com/v3/appendix/errors/, read on 2026-12-23. The name is stored and has a text in both languages.
const CODES: Record<number, [Meaning, string]> = {
  20000: ["done", "ok"],
  20100: ["queued", "ordered"],
  40000: ["ours", "request_refused"],
  40001: ["ours", "request_refused"],
  40002: ["ours", "request_refused"],
  40003: ["ours", "request_refused"],
  40004: ["ours", "request_refused"],
  40005: ["ours", "request_refused"],
  40006: ["ours", "request_refused"],
  // A done task with advice on how to ask better.
  40007: ["done", "ok"],
  40100: ["stopped", "credentials_refused"],
  40101: ["passing", "provider_error"],
  40102: ["empty", "no_results"],
  40103: ["passing", "provider_error"],
  40104: ["stopped", "account_unverified"],
  40105: ["gone", "task_gone"],
  40106: ["partial", "partial"],
  40107: ["passing", "model_timeout"],
  40200: ["stopped", "no_balance"],
  40201: ["stopped", "account_paused"],
  40202: ["busy", "too_many"],
  40203: ["stopped", "cost_limit"],
  40204: ["inactive", "module_inactive"],
  40205: ["busy", "too_many"],
  40206: ["ours", "duplicate_limit"],
  40207: ["stopped", "address_refused"],
  40208: ["stopped", "account_blocked"],
  40209: ["busy", "too_many"],
  40210: ["stopped", "no_balance"],
  40400: ["ours", "request_refused"],
  40401: ["gone", "task_gone"],
  40402: ["ours", "request_refused"],
  40403: ["gone", "task_gone"],
  40404: ["ours", "request_refused"],
  40405: ["page", "page_too_short"],
  40406: ["ours", "request_refused"],
  40407: ["ours", "request_refused"],
  40408: ["page", "page_not_found"],
  40501: ["ours", "request_refused"],
  40502: ["ours", "request_refused"],
  40503: ["ours", "request_refused"],
  40504: ["ours", "request_refused"],
  40505: ["ours", "place_outdated"],
  40506: ["ours", "request_refused"],
  40507: ["ours", "request_refused"],
  40601: ["queued", "ordered"],
  40602: ["queued", "ordered"],
  50000: ["passing", "provider_error"],
  50001: ["passing", "provider_error"],
  50100: ["ours", "request_refused"],
  50301: ["passing", "provider_error"],
  50302: ["passing", "provider_error"],
  50303: ["passing", "provider_error"],
  50304: ["passing", "provider_error"],
  50401: ["passing", "provider_error"],
  50402: ["page", "page_too_slow"],
};

/** Every documented status, for the tests. */
export const KNOWN_CODES = Object.keys(CODES).map(Number);

/** A status the app does not know is an error that is not repeated, and keeps its number. */
export function meaningOf(status: number): { meaning: Meaning; code: string } {
  const [meaning, code] = CODES[status] ?? ["unknown", `status_${Math.trunc(Math.abs(status)) || 0}`];
  return { meaning, code };
}
