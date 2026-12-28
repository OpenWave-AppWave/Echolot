import { names, serviceOf } from "@/lib/phrases";
import type { QuestionSource, Scope } from "@/platform/db/question-kinds";
import { isPersonal } from "./bank";
import { givesAway } from "./rules";
import { asksPrice, subjectOf } from "./words";

// Whether a question is one of the firm's customers, as far as code can tell. What it cannot, the reading model sorts.

/**
 * What the rules are asked with. `others`: the firms a member has on record. `heard`: former ones, and every name an
 * assistant recommended, which may as well be a product, an office or everyday words.
 */
export type KnownFirm = { brands: string[]; services: string[]; others: string[]; heard: string[]; city: string | null; language: string };

/** What somebody earns, asked outright. */
const SALARY = /(?<!\p{L})(?:ile (?!się )(?:\p{L}+ )?zarabia(?:ją)?|zarobki (?:w|na stanowisku)|how much (?:does|do)(?: an?)? \p{L}+ earns?|(?:was|wie viel|wieviel) verdient (?:ein|eine|man als))(?!\p{L})|^(?:\p{L}+ zarobki|zarobki \p{L}+)$/iu;
/** A customer's own pay, a return on money, a fee: the same words, so only the model can tell. */
const MAYBE_SALARY = /(?<!\p{L})(?:zarabia\p{L}*|zarobi\p{L}*|zarobk\p{L}*|pensj(?:a|e|i|ę|ą|om|ami|ach)|wynagrodze\p{L}*|wypłat\p{L}*|salary|salaries|wages?|earn\p{L}*|lohn|gehalt|gehälter|verdient)(?!\p{L})/iu;
/** The customers of a firm with such a service ask about pay. */
const PAY_TRADE = /(?<!\p{L})(?:płac|kadr|wynagrodz|pensj(?:a|e|i|ę|ą|om|ami|ach)(?!\p{L})|zarob|zarab|rekrutac|payroll|salar|wages?(?!\p{L})|recruit|lohn|gehalt)/iu;
/** A search phrase is all small letters; in a sentence the name of a firm is written with capitals. */
const asName = (text: string) => (text === text.toLowerCase() ? text : text.replace(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}]*/gu, ","));

/** Null: only the model can tell. */
export function scopeByRules(question: string, source: QuestionSource, { brands, services, others, heard, city, language }: KnownFirm): Scope | null {
  if (isPersonal(question)) return "personal";
  // Anybody may write a review, so nothing of it is measured before a person or the model sorts it.
  if (source === "reviews") return null;
  const isAboutPay = services.some((service) => PAY_TRADE.test(service));
  if (!isAboutPay && SALARY.test(question)) return "salary";
  // A customer or the team wrote it, or it was made of what the team confirmed.
  if (source === "customer" || source === "team" || source === "profile") return "kept";
  const ours = names(question, brands);
  // A comparison that names our firm stays.
  if (givesAway(asName(question), others, services) === "sure") return ours ? "choice" : "other_firm";
  // A name that is only heard of, or not written as a name: the model tells.
  if (!ours && givesAway(question, [...others, ...heard], services) === "sure") return null;
  if (!isAboutPay && MAYBE_SALARY.test(question)) return null;
  // A price, a place or a risk says nothing without a service of the firm, or its name.
  if (ours !== "sure" && !serviceOf(question, services)) return null;
  if (asksPrice(question, language)) return "price";
  const subject = subjectOf(question, language);
  if (subject === "problems") return "risk";
  if (subject !== "other") return "choice";
  return city && serviceOf(question, [city]) ? "place" : "service";
}
