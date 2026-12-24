import type { FactType } from "@/platform/db/schema";
import { loose } from "@/lib/text";
import type { BriefDeps, BriefFact, Register } from "./brief/data";

// What the register says in two ways: what the last reading of the website found, and the facts that hold now against each
// other, compared as the register compares them.

const CONFLICTS: Record<string, FactType> = { price_differs: "price", price_to_check: "price", data_price_differs: "price", time_differs: "timeline", hours_differ: "hours", name_differs: "name", phone_differs: "phone", data_phone_differs: "phone" };

/** `fact`: null for what no fact of the register carries, such as a figure of the structured data alone. */
export type Version = { value: string; address: string | null; fact: BriefFact | null };
export type Dispute = { type: FactType | null; subject: string | null; versions: Version[] };

/** A phone is its digits, however it is written and with or without the country code. */
const written = (type: FactType, value: string) => (type === "phone" ? value.replace(/\D/g, "").slice(-9) : loose(value));
const isAbout = (type: FactType, subject: string | null, fact: BriefFact) => fact.type === type && (type === "phone" || (subject ? loose(subject) === loose(fact.subject ?? "") : type !== "price" && type !== "timeline"));
export const isSameFact = (one: BriefFact, other: BriefFact) => isAbout(one.type, one.subject, other) && written(one.type, one.value) === written(other.type, other.value);

export async function registerFor(siteId: string, { registerOf, contradictions }: Pick<BriefDeps, "registerOf" | "contradictions">): Promise<Register> {
  const register = await registerOf(siteId);
  return { ...register, clashes: contradictions(register.facts.map((one) => ({ ...one, quote: one.quote ?? null, address: one.addresses[0] ?? null }))) };
}

export function disputesOf({ facts, findings, clashes }: Pick<Register, "facts" | "findings" | "clashes">) {
  const byId = new Map(facts.map((one) => [one.id, one]));
  const disputes: Dispute[] = [];
  /** Confirmed, and no longer on the website. */
  const gone: Version[] = [];
  for (const { code, details } of findings) {
    const { subject = null, sides = [] } = details as { subject?: string | null; sides?: { factId?: string | null; value: string; address: string | null }[] };
    const type = CONFLICTS[code] ?? null;
    const versions = sides.flatMap(({ factId, value, address }): Version[] => {
      const named = factId ? byId.get(factId) : undefined;
      const carrying = type ? facts.filter((one) => one !== named && isAbout(type, subject, one) && written(type, one.value) === written(type, value)) : [];
      const found = named ? [named, ...carrying] : carrying;
      return found.length ? found.map((fact) => ({ value: fact.value, address, fact })) : [{ value, address, fact: null }];
    });
    if (code === "confirmed_fact_gone") gone.push(...versions);
    else disputes.push({ type, subject, versions: [...new Map(versions.map((one) => [one.fact?.id ?? `${one.value} ${one.address}`, one])).values()] });
  }
  for (const { code, subject, facts: sides } of clashes) {
    const found = sides.flatMap(({ id }) => byId.get(id) ?? []);
    const same = disputes.find((one) => one.type === CONFLICTS[code] && one.versions.some(({ fact }) => fact && found.includes(fact)));
    const added = found.filter((fact) => !same?.versions.some((one) => one.fact === fact)).map((fact) => ({ value: fact.value, address: fact.addresses[0] ?? null, fact }));
    if (same) same.versions.push(...added);
    else disputes.push({ type: CONFLICTS[code] ?? null, subject, versions: added });
  }
  const disputed = new Set([...disputes.flatMap(({ versions }) => versions), ...gone].flatMap(({ fact }) => fact?.id ?? []));
  return { disputes, gone, disputed };
}
