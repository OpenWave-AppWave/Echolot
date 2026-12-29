import { and, desc, eq, inArray, max, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { isPlainPaid } from "@/platform/db/places";
import { place, run, runPlan, runStep, site, UNDER_WAY, user } from "@/platform/db/schema";
import { draftFor } from "./draft";
import { chosen, pagesToSee, standing } from "./reasons";

/** Everything the list of places shows, from what is stored. Null: there is no such site, or its profile is not confirmed. */
export async function placesView(siteId: string) {
  const [[about], rows, [gathered], [looking], [planned], [looked]] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    db.select({ own: place, by: user.name }).from(place).leftJoin(user, eq(user.id, place.changedById)).where(eq(place.siteId, siteId)),
    db.select({ at: max(runStep.finishedAt) }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.siteId, siteId), eq(runStep.key, "collect_places"), eq(runStep.status, "done"))),
    db.select({ parameters: run.parameters }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "links"), inArray(run.status, [...UNDER_WAY]))).orderBy(desc(run.createdAt)).limit(1),
    db.select({ at: runPlan.startsAt }).from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "links"))),
    // A look at one place says nothing about the others.
    db.select({ at: max(run.finishedAt) }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "links"), inArray(run.status, ["done", "partial"]), sql`${run.parameters}->>'place' is null`)),
  ]);
  if (!about?.confirmedAt) return null;
  const firm = { brand: about.brand!, city: about.city, services: about.services, home: about.displayUrl };
  const { open, taken, waiting } = chosen(rows.map(({ own, by }) => ({ ...own, by })));
  const shown = (one: (typeof open)[number]) => {
    // A message says only what still holds.
    const [reason] = one.standing;
    const written = reason ? draftFor(reason, firm, about.language ?? "") : null;
    return { ...one, written, isPlain: isPlainPaid(one), canLook: pagesToSee(one).length > 0 };
  };
  const hidden = rows.map(({ own }) => own).filter((one) => one.state === "todo" && one.reasons.length > 0 && !standing(one).length);
  return {
    zone: about.timeZone, language: about.language, gatheredAt: gathered.at, checkedAt: looked.at, nextAt: planned?.at ?? null, isLooking: !!looking,
    open: open.map(shown), taken: taken.map(shown), waiting,
    /** Places whose only reasons need our own visit: not opened yet, and opened without seeing the reason. */
    toOpen: hidden.filter(({ checked }) => !checked).length, unseen: hidden.filter(({ checked }) => checked).length,
  };
}
export type View = NonNullable<Awaited<ReturnType<typeof placesView>>>;
export type Shown = View["open"][number];
