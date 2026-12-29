import { and, asc, eq } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { type Look, type Recheck, recheck } from "@/features/site-audit/server";
import { loose } from "@/lib/text";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { site, task, taskDecision, type TaskReason } from "@/platform/db/schema";
import { lastDecision } from "./decide";
import { canLook, checkOf, MATTERS } from "./matters";
import { placeOf } from "./proposals";

// "Done, check it": the app looks at what it can see at once and closes the task only when it saw the change.

export const CHECK = z.object({ taskId: z.uuid(), /** The newest decision the member saw; null when there was none. */ seen: z.uuid().nullable() });

/** One flaw in one place. `address` is empty for what has no page of its own: robots.txt, the sitemap, the bots. */
type Spot = { code: string; address: string };
/** What a look at a task found, as the decision keeps it. Texts of the website in it are data. */
export type Checked = {
  /** `seen`: the change is there. `still`: the flaw is there. `unread`: nobody can say, and `why` tells the reason. */
  outcome: "seen" | "still" | "unread";
  /** The task is closed: nothing the app can see is left. */
  isDone: boolean;
  /** A code of `runs.reasons`; only of `unread`. */
  why: string | null;
  asked: string | null; status: number | null; at: string;
  good: Spot[];
  still: (Spot & { details: Record<string, unknown> })[];
  /** Reasons that one look cannot show, and what will. */
  later: { code: string; by: "next_measurement" | "person" }[];
  /** Other pages of the same task, one for each next look. */
  left: string[];
  /** When the rest of the website, with which this was compared, was measured. */
  comparedAt: string | null;
};
type Task = Pick<typeof task.$inferSelect, "matter" | "reasons">;
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((one) => typeof one === "string") : []);
const isSame = (one: Spot, other: Spot) => one.code === other.code && one.address === other.address;

/** What is to be looked at. The sitemap is found through robots.txt, so both are read then. */
function kindOf(reasons: TaskReason[]) {
  const kinds = reasons.filter(canLook).map(({ code }) => checkOf(code));
  return (["sitemap", "robots", "bot", "page"] as const).find((kind) => kinds.includes(kind)) ?? null;
}
const covers = (kind: Look["kind"], reason: TaskReason) => canLook(reason) && (checkOf(reason.code) === kind || (kind === "sitemap" && checkOf(reason.code) === "robots"));
const spotsOf = (kind: Look["kind"], { code, details }: TaskReason, host: string): Spot[] => {
  const routes = kind === "page" ? texts(details.routes) : [];
  return (routes.length ? [...new Set(routes.map((one) => placeOf(one, host)))] : [kind === "page" ? "/" : ""]).map((address) => ({ code, address }));
};

/** What to read now: of several pages the first whose change was not seen yet. Null when the app cannot see any of it. */
export function lookFor({ reasons }: Pick<Task, "reasons">, host: string, seen: Spot[]): Look | null {
  const kind = kindOf(reasons);
  if (!kind) return null;
  const own = reasons.filter((one) => covers(kind, one));
  if (kind === "bot") return { kind, bots: own.flatMap(({ details }) => texts(details.bots)) };
  if (kind !== "page") return { kind };
  const spots = own.flatMap((one) => spotsOf(kind, one, host));
  return { kind, address: (spots.find((spot) => !seen.some((one) => isSame(one, spot))) ?? spots[0]).address };
}

const isFlaw = (state: string) => state === "wrong" || state === "maybe";
/** One reason held against what was read. A price or a statement is judged by itself: the page may hold those of other tasks. */
function judge({ code, details }: TaskReason, { checks, offers, statements, status, problem }: Recheck): { state: string; details: Record<string, unknown> } {
  if (code === "price_in_data" || code === "data_price_differs") {
    const name = texts(details.services)[0] ?? (typeof details.subject === "string" ? details.subject : null);
    const its = offers.filter((one) => !name || (one.name !== null && loose(one.name) === loose(name)));
    const differ = its.filter(({ state }) => state === "differs" || state === "maybe");
    return differ.length ? { state: "wrong", details: { prices: differ.map(({ said, page }) => `${said} / ${page ?? "–"}`) } } : { state: its.length && its.every(({ state }) => state === "agree") ? "good" : "unknown", details: {} };
  }
  if (code === "answer_from_page") {
    const its = statements.filter(({ said }) => texts(details.wrong).includes(said));
    const there = its.filter(({ isThere }) => isThere).map(({ said }) => said);
    return there.length ? { state: "wrong", details: { wrong: there } } : { state: its.length ? "good" : "unknown", details: {} };
  }
  // A permanent redirect to the right page mends the links of all others at once.
  if (code === "linked_dead") return { state: status === 404 || status === 410 ? "wrong" : status !== null && status < 400 && problem !== "website_address_refused" ? "good" : "unknown", details: {} };
  const check = checks.find((one) => one.code === code);
  return check ? { state: check.state, details: check.details } : { state: "unknown", details: {} };
}

/** What the look says of the task. `seen`: what earlier looks saw mended on its other pages. */
export function checkedOf({ matter, reasons }: Task, look: Look, got: Recheck | null, host: string, seen: Spot[]): Checked {
  const address = look.kind === "page" ? look.address : "";
  const own = reasons.filter((one) => covers(look.kind, one));
  const here = got ? own.filter((one) => spotsOf(look.kind, one, host).some((spot) => spot.address === address)).map((reason) => ({ code: reason.code, address, ...judge(reason, got) })) : [];
  // Mended one way and broken another is not mended.
  const added = (got?.checks ?? []).filter(({ code, state }) => state === "wrong" && MATTERS[code]?.matter === matter && MATTERS[code].scope !== "service" && !own.some((one) => one.code === code)).map(({ code, state, details }) => ({ code, address, state, details }));
  const still = [...here, ...added].filter(({ state }) => isFlaw(state)).map(({ code, details }) => ({ code, address, details }));
  const isSeen = !!got?.isAnswered && here.length > 0 && !added.length && here.every(({ state }) => state === "good");
  const good = got?.isAnswered && !added.length ? [...new Set(here.map(({ code }) => code))].filter((code) => here.every((one) => one.code !== code || one.state === "good")).map((code) => ({ code, address })) : [];
  const outcome = still.length ? "still" : isSeen ? "seen" : "unread";
  const left = own.flatMap((one) => spotsOf(look.kind, one, host)).filter((spot) => ![...seen, ...good].some((one) => isSame(one, spot)) && spot.address !== address);
  const later = [
    ...reasons.filter((one) => !own.includes(one) || (one.code === "page_elements" && texts(one.details.proposed).length > 0)).map(({ code }) => ({ code, by: checkOf(code) === "person" ? ("person" as const) : ("next_measurement" as const) })),
    ...(got?.isAnswered && !got.problem ? here.filter(({ state }) => !isFlaw(state) && state !== "good").map(({ code }) => ({ code, by: "next_measurement" as const })) : []),
  ];
  return {
    outcome, isDone: outcome === "seen" && !left.length,
    why: outcome !== "unread" ? null : got ? (got.problem ?? "shows_later") : "site_not_read",
    asked: got?.asked ?? null, status: got?.status ?? null, at: (got?.at ?? new Date()).toISOString(),
    good, still, later: [...new Map(later.map((one) => [one.code, one])).values()], left: [...new Set(left.map((one) => one.address))], comparedAt: got?.comparedAt.toISOString() ?? null,
  };
}

/** What earlier looks saw mended, since the task was last opened and since each flaw was last measured. */
async function seenBefore(taskId: string, reasons: TaskReason[]): Promise<Spot[]> {
  const rows = await db.select({ kind: taskDecision.kind, result: taskDecision.result }).from(taskDecision).where(eq(taskDecision.taskId, taskId)).orderBy(asc(taskDecision.at), asc(taskDecision.id));
  return rows.slice(rows.findLastIndex(({ kind }) => kind === "reopened") + 1).flatMap(({ kind, result }) => {
    if (kind !== "checked") return [];
    const { good, at } = result as Checked;
    return good.filter(({ code }) => reasons.every((one) => one.code !== code || new Date(one.measuredAt) < new Date(at)));
  });
}

export async function check(siteId: string, by: string, { taskId, seen }: z.infer<typeof CHECK>): Promise<Result<{ checked: Checked }>> {
  const [found] = await db.select({ own: task, host: site.host }).from(task).innerJoin(site, eq(site.id, task.siteId)).where(and(eq(task.id, taskId), eq(task.siteId, siteId)));
  if (!found) return { ok: false, error: "task_gone" };
  const { own, host } = found;
  const isOpen = ({ state }: typeof own) => state === "open" || state === "accepted";
  if (((await lastDecision(taskId))?.id ?? null) !== seen || !isOpen(own)) return { ok: false, error: "task_changed" };
  const before = await seenBefore(taskId, own.reasons);
  const look = lookFor(own, host, before);
  if (!look) return { ok: false, error: "task_not_visible" };
  // The website may take most of a minute, so nothing is locked meanwhile.
  const got = await recheck(siteId, look);
  const checked = checkedOf(own, look, got, host, before);
  return db.transaction(async (tx): Promise<Result<{ checked: Checked }>> => {
    const [now] = await tx.select().from(task).where(eq(task.id, taskId)).for("update");
    if (!now) return { ok: false, error: "task_gone" };
    // A choice of somebody else, or a measurement that found something new.
    if (((await lastDecision(taskId, tx))?.id ?? null) !== seen || !isOpen(now) || !isDeepStrictEqual(now.reasons, own.reasons)) return { ok: false, error: "task_changed" };
    if (checked.isDone) await tx.update(task).set({ state: "done", doneHow: "seen", doneAt: new Date() }).where(eq(task.id, taskId));
    await tx.insert(taskDecision).values({ taskId, kind: "checked", result: checked, rawResponseId: got?.rawId, by });
    return { ok: true, checked };
  });
}
