import { and, desc, eq, inArray, max } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { isPlainPaid } from "@/platform/db/places";
import { place, run, runPlan, runStep, site, UNDER_WAY, user } from "@/platform/db/schema";
import { draftFor } from "./draft";
import { chosen, pagesToSee } from "./reasons";

/** Everything the list of places shows, from what is stored. Null: there is no such site, or its profile is not confirmed. */
export async function placesView(siteId: string) {
  const [[about], rows, [gathered], [looking], [planned]] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    db.select({ own: place, by: user.name }).from(place).leftJoin(user, eq(user.id, place.changedById)).where(eq(place.siteId, siteId)),
    db.select({ at: max(runStep.finishedAt) }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(run.siteId, siteId), eq(runStep.key, "collect_places"), eq(runStep.status, "done"))),
    db.select({ parameters: run.parameters }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "links"), inArray(run.status, [...UNDER_WAY]))).orderBy(desc(run.createdAt)).limit(1),
    db.select({ at: runPlan.startsAt }).from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "links"))),
  ]);
  if (!about?.confirmedAt) return null;
  const firm = { brand: about.brand!, city: about.city, services: about.services, home: about.displayUrl };
  const { open, taken, waiting } = chosen(rows.map(({ own, by }) => ({ ...own, by })));
  const shown = (one: (typeof open)[number]) => {
    const [reason] = one.standing.length ? one.standing : one.reasons;
    const written = reason ? draftFor(reason, firm, about.language ?? "") : null;
    return { ...one, written, isPlain: isPlainPaid(one), canLook: pagesToSee(one).length > 0 };
  };
  const checks = rows.flatMap(({ own }) => own.checked?.at ?? []).sort();
  return {
    zone: about.timeZone, language: about.language, gatheredAt: gathered.at, checkedAt: checks.at(-1) ?? null, nextAt: planned?.at ?? null, isLooking: !!looking,
    open: open.map(shown), taken: taken.map(shown), waiting,
    /** Places whose only reasons our own visit has not seen yet, or could not see. */
    unseen: rows.filter(({ own }) => own.state === "todo" && own.reasons.length > 0).length - open.length - waiting,
  };
}
export type View = NonNullable<Awaited<ReturnType<typeof placesView>>>;
export type Shown = View["open"][number];
