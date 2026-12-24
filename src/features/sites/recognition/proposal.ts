import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/platform/db/client";
import { BUSINESS_TYPES, GENDERS, type ProposalField, siteProposal, VOICES } from "@/platform/db/schema";
import { COMPETITION } from "./competitors";

const text = z.string();
const market = COMPETITION.shape.market;
const FIELDS = {
  profile: z.object({
    brand: text.nullable(), fullName: text.nullable(), variants: z.array(text), businessType: z.enum(BUSINESS_TYPES).nullable(), country: text.nullable(), language: text.nullable(), city: text.nullable(), cityEnglish: text.nullable(),
    otherCities: z.array(text), services: z.array(text), voice: z.enum(VOICES).nullable(), gender: z.enum(GENDERS).nullable(),
  }),
  technologies: z.object({ groups: z.array(z.object({ group: text, names: z.array(text) })) }),
  domain_age: z.object({ created: text.nullable() }),
  listing: z.object({ found: z.array(z.object({ title: text, city: text.nullable(), category: text.nullable(), phone: text.nullable(), rating: z.number().nullable(), votes: z.number().nullable(), cid: text.nullable(), placeId: text.nullable() })) }),
  /** `ownRank` null: the site is not among the first ten for its own name. */
  brand_search: z.object({ market, query: text, ownRank: z.number().nullable(), others: z.array(z.object({ host: text, rank: z.number() })), listings: z.array(z.object({ name: text, host: text.nullable() })) }),
  competitors: COMPETITION,
} satisfies Record<ProposalField, z.ZodType>;
export type Proposals = { [K in ProposalField]?: z.infer<(typeof FIELDS)[K]> };

/** What the last recognition proposes. A value of an older shape reads as absent. */
export async function proposalsOf(siteId: string, on: Pick<Tx, "select"> = db): Promise<Proposals> {
  const rows = await on.select().from(siteProposal).where(eq(siteProposal.siteId, siteId));
  return Object.fromEntries(rows.flatMap(({ field, value }) => {
    const parsed = FIELDS[field].safeParse(value);
    return parsed.success ? [[field, parsed.data]] : [];
  }));
}

export async function propose<K extends ProposalField>(tx: Tx, { siteId, runId }: { siteId: string; runId: string }, field: K, value: z.infer<(typeof FIELDS)[K]>) {
  const row = { value, runId, at: new Date() };
  await tx.insert(siteProposal).values({ siteId, field, ...row }).onConflictDoUpdate({ target: [siteProposal.siteId, siteProposal.field], set: row });
}

/** The run a proposal comes from. */
export async function proposedBy(on: Pick<Tx, "select">, siteId: string, field: ProposalField) {
  const [row] = await on.select({ runId: siteProposal.runId }).from(siteProposal).where(and(eq(siteProposal.siteId, siteId), eq(siteProposal.field, field)));
  return row?.runId ?? null;
}

/** Which run each proposal comes from and when, since one run may bring only some of them anew. */
export async function proposalDates(siteId: string): Promise<{ [K in ProposalField]?: { runId: string; at: Date } }> {
  const rows = await db.select({ field: siteProposal.field, runId: siteProposal.runId, at: siteProposal.at }).from(siteProposal).where(eq(siteProposal.siteId, siteId));
  return Object.fromEntries(rows.map(({ field, ...row }) => [field, row]));
}
