import type { AnswerBasis } from "@/platform/db/answer-kinds";
import type { Read } from "./read";

type Judged = { state: "valid"; basis: AnswerBasis } | { state: "none" } | { state: "error"; reason: "empty" | "error_text" | "sign_in" | "cut_off" | "no_sources" | "not_known" };

/** Only a short text can be nothing but a message of the page: a long answer may well speak about signing in. */
const MESSAGE = 400;
const SIGN_IN = /\b(?:log ?in|sign ?in|sign ?up) to (?:continue|get|chat|use)|verify (?:that )?you(?:'| a)re (?:a )?human|zaloguj się,? (?:aby|żeby|by)|potwierdź, że nie jesteś robotem|melde? dich an, um|anmelden, um/i;
const ERROR = /something went wrong|an error occurred|network error|too many requests|unable to load|try again later|wystąpił (?:nieoczekiwany )?błąd|coś poszło nie tak|spróbuj (?:ponownie )?później|ein fehler ist aufgetreten|etwas ist schiefgelaufen/i;

/**
 * Whether an answer may be judged at all. A refusal, another language and an answer without a source are answers; a broken
 * one is an error with its reason, so that nobody can count it as "the site is absent". `isLast`: it will not be asked for again.
 */
export function judge({ shown, text, sources, searched, full }: Read, isLast = false): Judged {
  if (shown === "none") return { state: "none" };
  if (shown === "unknown") return { state: "error", reason: "not_known" };
  if (!text) return { state: "error", reason: "empty" };
  if (text.length <= MESSAGE && !sources.length && SIGN_IN.test(text)) return { state: "error", reason: "sign_in" };
  if (text.length <= MESSAGE && !sources.length && ERROR.test(text)) return { state: "error", reason: "error_text" };
  if (full || isCut(text)) return { state: "error", reason: "cut_off" };
  if (sources.some(({ cited }) => cited)) return { state: "valid", basis: "searched" };
  if (!searched) return { state: "valid", basis: "memory" };
  // It searched and names nothing: its sources may have been lost on the way. When it says so twice, that is its answer:
  // about a firm it does not know there is nothing to name.
  return isLast ? { state: "valid", basis: "unnamed" } : { state: "error", reason: "no_sources" };
}

/** No provider says why a text ended. A last line that stops inside a link, a bold word or a list of things was cut. */
function isCut(text: string) {
  const last = text.slice(text.lastIndexOf("\n") + 1);
  return /[,(]$/.test(last) || last.split("**").length % 2 === 0 || last.lastIndexOf("[") > last.lastIndexOf("]") || last.lastIndexOf("](") > last.lastIndexOf(")");
}
