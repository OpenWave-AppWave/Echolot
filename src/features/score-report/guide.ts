import { compared, hoursIn, namesDay, onePrice, priceIn, timeIn, timesCompared } from "@/lib/terms";
import { loose } from "@/lib/text";
import { FACT_TYPES, type FactType } from "@/platform/db/fact-types";
import type { TaskReason } from "@/platform/db/schema";

// What a task puts next to today's text: only a fact that a person confirmed. Without one it asks.

export type Known = { type: FactType; subject: string | null; value: string; id?: string; /** The page that says it. */ page?: string | null };
/** One version as a fact or a side of a reason holds it. */
type Said = { value: string; id?: string; factId?: string | null; page?: string | null; address?: string | null };
/** Versions of one thing for a person to pick from. `confirmed`: confirmed facts say them and cannot all be true, so picking one closes the others; else the reasons say them, and picking one adds a fact. */
export type Choice = { type: FactType; subject: string | null; confirmed: boolean; values: { value: string; page: string | null; factIds: string[] }[] };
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

/** Two spellings of one value, such as "2-15 tys. zł" and "2 000-15 000 zł", stand in one group. */
function groupsOf<One extends { value: string }>(type: FactType, said: One[]): One[][] {
  const groups: One[][] = [];
  for (const one of said) {
    const group = groups.find((all) => all.some((other) => loose(other.value) === loose(one.value) || (type === "price" && onePrice(other.value, one.value))));
    if (group) group.push(one);
    else groups.push([one]);
  }
  return groups;
}

/**
 * Whether two confirmed facts cannot both be true, compared as the register of facts compares them: one subject, a price of
 * the same terms, hours of the same day. Two phones or names may both be real, and one page may list two variants side by side.
 */
function conflicts(type: FactType, a: Known, b: Known): boolean {
  if (loose(a.subject ?? "") !== loose(b.subject ?? "") || (a.page && a.page === b.page)) return false;
  if (type === "price") {
    const [x, y] = [priceIn(a.value), priceIn(b.value)];
    return !!x && !!y && x.tax === y.tax && x.currency === y.currency && x.per === y.per && compared(x, y) === "differs";
  }
  if (type === "timeline") {
    const [x, y] = [timeIn(a.value), timeIn(b.value)];
    return !!x && !!y && timesCompared(x, y) === "differs";
  }
  if (type !== "hours") return false;
  // The day may stand in the value or be what it is about.
  const [x, y] = [a, b].map(({ value, subject }) => hoursIn(namesDay(value) || !namesDay(subject ?? "") ? value : `${subject} ${value}`));
  return !!x && !!y && [...x].some(([day, hours]) => y.has(day) && y.get(day) !== hours);
}

const keyOf = ({ type, subject }: { type: FactType; subject: string | null }) => `${type} ${loose(subject ?? "")}`;

export type Settled = { /** Ready to copy. */ fresh: Known[]; /** `missing`: no confirmed fact says it. `several`: more than one does. Null: nothing to ask. */ question: "missing" | "several" | null; /** For each open thing of which two or three versions are known. */ choices: Choice[] };
export function settledBy({ place, reasons }: { place: string; reasons: TaskReason[] }, facts: Known[]): Settled {
  const wanted = new Map(reasons.flatMap((one) => wantedBy(place, one)).map((one) => [keyOf(one), one]));
  const fresh: Known[] = [];
  const open = new Set<"missing" | "several">();
  const choices: Choice[] = [];
  for (const [key, { type, subject }] of wanted) {
    // A price that names no service answers nothing.
    const needsSubject = type === "price" || type === "timeline";
    const its = facts.filter((one) => one.type === type && (needsSubject ? subject !== null && loose(one.subject ?? "") === loose(subject) : true));
    const groups = groupsOf(type, its);
    if (groups.length === 1) {
      fresh.push(groups[0].at(-1)!);
      continue;
    }
    open.add(groups.length ? "several" : "missing");
    const said: Said[] = groups.length
      ? its
      : reasons.filter((one) => wantedBy(place, one).some((each) => keyOf(each) === key)).flatMap(({ details }) => (Array.isArray(details.sides) ? (details.sides as Said[]) : []));
    const versions: Said[][] = groups.length ? groups : groupsOf(type, said);
    if (versions.length < 2 || versions.length > 3) continue;
    // A pick ends the other confirmed facts, so only those that exclude each other are offered; the rest is for the Facts.
    if (groups.length && !(groups as Known[][]).every((some, i, all) => all.slice(i + 1).every((others) => some.every((a) => others.every((b) => conflicts(type, a, b)))))) continue;
    choices.push({
      type,
      subject,
      confirmed: groups.length > 0,
      values: versions.map((all) => ({
        value: all[0].value,
        page: all.map((one) => one.page ?? one.address).find(Boolean) ?? null,
        factIds: [...new Set(all.flatMap((one) => one.id ?? one.factId ?? []))],
      })),
    });
  }
  return { fresh, question: open.has("several") ? "several" : open.has("missing") ? "missing" : null, choices };
}
