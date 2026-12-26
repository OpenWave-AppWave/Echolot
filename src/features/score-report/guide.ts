import { onePrice } from "@/lib/terms";
import { loose } from "@/lib/text";
import { FACT_TYPES, type FactType } from "@/platform/db/fact-types";
import type { TaskReason } from "@/platform/db/schema";

// What a task puts next to today's text: only a fact that a person confirmed. Without one it asks.

type Known = { type: FactType; subject: string | null; value: string };
/** Which fact settles a reason. */
const ABOUT: Record<string, FactType> = {
  price_differs: "price", price_to_check: "price", data_price_differs: "price", price_in_data: "price", price_in_file: "price", answer_from_page: "price",
  time_differs: "timeline", hours_differ: "hours", name_differs: "name", phone_differs: "phone", data_phone_differs: "phone",
};
const listOf = (value: unknown) => (Array.isArray(value) ? value.filter((one) => typeof one === "string") : []);
const isType = (one: string | undefined): one is FactType => (FACT_TYPES as readonly string[]).includes(one ?? "");

/** The facts a task turns on. A task of a service is about it whatever its reasons call it. */
function wantedBy(place: string, { code, details }: TaskReason): { type: FactType; subject: string | null }[] {
  if (code === "contact_differs" || code === "contact_spelling") return listOf(details.fields).filter(isType).map((type) => ({ type, subject: null }));
  const said = listOf(details.types)[0];
  const type = isType(said) ? said : ABOUT[code];
  if (!type) return [];
  const isService = place !== "" && !place.startsWith("/");
  return [{ type, subject: type === "price" || type === "timeline" ? (isService ? place : ((details.subject as string | null | undefined) ?? listOf(details.services)[0] ?? null)) : null }];
}

/** Two spellings of one value, such as "2-15 tys. zł" and "2 000-15 000 zł". */
function isSameValue(a: Known, b: Known) {
  return loose(a.value) === loose(b.value) || (a.type === "price" && onePrice(a.value, b.value));
}

export type Settled = { /** Ready to copy. */ fresh: Known[]; /** `missing`: no confirmed fact says it. `several`: more than one does. Null: nothing to ask. */ question: "missing" | "several" | null };
export function settledBy({ place, reasons }: { place: string; reasons: TaskReason[] }, facts: Known[]): Settled {
  const wanted = new Map(reasons.flatMap((one) => wantedBy(place, one)).map((one) => [`${one.type} ${loose(one.subject ?? "")}`, one]));
  const fresh: Known[] = [];
  const open = new Set<"missing" | "several">();
  for (const { type, subject } of wanted.values()) {
    // A price that names no service answers nothing.
    const needsSubject = type === "price" || type === "timeline";
    const its = facts.filter((one) => one.type === type && (needsSubject ? subject !== null && loose(one.subject ?? "") === loose(subject) : true));
    const values = its.filter((one, i) => !its.slice(i + 1).some((later) => isSameValue(one, later)));
    if (values.length === 1) fresh.push(values[0]);
    else open.add(values.length ? "several" : "missing");
  }
  return { fresh, question: open.has("several") ? "several" : open.has("missing") ? "missing" : null };
}
