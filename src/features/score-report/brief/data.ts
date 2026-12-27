import type { Check } from "@/features/site-audit/server";
import type { FactSource, FactType, RunStatus } from "@/platform/db/schema";
import type { DoneRow } from "../done-list";
import type { notCheckedOf } from "../not-checked";
import type { TaskRow } from "../read";
import type { StagePoints } from "../rubric";
import type { Around } from "../queue";
import type { TopicKnown } from "./content";

// What the brief is made of. The register belongs to the feature of the sites, which this one may not import: the route passes it in.

export type BriefFact = { id: string; type: FactType; subject: string | null; value: string; source: FactSource; reference: string | null; sourceDate: string | null; confirmedAt: Date | null; since: Date; addresses: string[]; quote?: string | null };
export type OwnerQuestion = { key: "name" | "services" | "prices" | "time" | "area" | "difference" | "refusals" | "clients" | "education" | "contact" | "reviews" | "profiles" | "process" | "terms"; state: "answered" | "not_found" | "not_checked" | "ask" };
export type Clash = { code: string; subject: string | null; facts: { id: string }[] };
export type Register = { clashes: Clash[]; facts: BriefFact[]; /** Where the website says two things about one. */ findings: { code: string; details: Record<string, unknown> }[]; questions: OwnerQuestion[] };
export type BriefDeps = { registerOf(siteId: string): Promise<Omit<Register, "clashes">>; contradictions(facts: (BriefFact & { quote: string | null; address: string | null })[]): Clash[]; openDisagreements(siteId: string): Promise<number | null> };

export type BriefData = {
  site: { host: string; basePath: string; address: string; brand: string | null; country: string | null; language: string | null; city: string | null; platform: "nextjs" | "wordpress" | "other" | null; services: string[]; timeZone: string };
  zero: { at: Date; status: RunStatus };
  today: Date;
  /** When a later run read the answers of point zero, which could read none itself. */
  readLater: Date | null;
  /** That later reading was asked for by a person, against the facts of the first one. */
  isReread: boolean;
  register: Register;
  /** As they are today, dismissed ones left out. */
  tasks: TaskRow[];
  /** The questions of customers behind the open ones of them. */
  topics: TopicKnown[];
  scored: (Around & { stages: StagePoints[]; /** When the result was counted again by new rules. */ recounted?: Date | null }) | null;
  /** The checks of stage 3 of point zero; null when it stored nothing. */
  access: Check<string>[] | null;
  /** Those the answers name or cite; null when the site has no competitor. */
  competitors: { name: string; host: string | null }[] | null;
  gaps: ReturnType<typeof notCheckedOf> & { isAsked: boolean };
  done: DoneRow[];
};
