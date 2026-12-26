import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { and, asc, desc, eq, getTableColumns, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { csvRows } from "@/lib/csv";
import { addDays, dayIn } from "@/lib/days";
import { isOwn, type Own, ownOf } from "@/lib/own-address";
import { storable } from "@/lib/storable";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { COPILOT_REPORTS, copilotImport, type CopilotReport, copilotRow, rawResponse, site, user } from "@/platform/db/schema";

// The AI Performance report of Bing Webmaster Tools has no API: a member exports its three files and gives them here.

/** Under the limit of a server action. */
export const MOST_BYTES = 900_000;
const LONGEST_KEY = 2000;
/** More lines than a real report has. */
export const MOST_ROWS = 10_000;
export const PERIOD_DAYS = 28;
export const REMIND_DAYS = 14;
const SHOWN = 10;

type Column = "day" | "key" | "citations" | "pages" | "share";
/**
 * Every set of columns that is taken; any other is refused by name. Bing does not document them: these follow what others
 * write about the English export and wait for a real file. A new set, such as a Polish one, is one more line here.
 */
export const KNOWN_HEADERS: { report: CopilotReport; columns: Record<string, Column> }[] = [
  { report: "daily", columns: { Date: "day", Citations: "citations" } },
  { report: "daily", columns: { Date: "day", Citations: "citations", "Cited Pages": "pages" } },
  { report: "queries", columns: { "Grounding Query": "key", Citations: "citations" } },
  { report: "queries", columns: { "Grounding Query": "key", Citations: "citations", "Citation Share": "share" } },
  { report: "pages", columns: { Page: "key", Citations: "citations" } },
];

type Row = { day: string | null; key: string | null; citations: number; pages: number | null; share: number | null };
/** `detail`: the headers of the file, or its line. */
type Refusal = { ok: false; error: string; detail?: string };
const same = (name: string) => name.trim().toLowerCase();
const count = (text: string) => (/^(?:\d{1,9}|\d{1,3}(?:[ \u00a0\u202f.,]\d{3}){1,2})$/.test(text) ? Number(text.replace(/\D/g, "")) : null);
/** Without the sign nobody knows whether 0.5 is a half or half a percent. */
const percent = (text: string) => (/^\d{1,3}(?:[.,]\d+)?\s?%$/.test(text) ? Number(text.replace(",", ".").replace("%", "")) : null);

/** The days of a file, all written in one way. `null` in the list: no day. Null: 04/05/2026 may be two days, and nothing in the file says which. */
function daysOf(texts: string[]): (string | null)[] | null {
  const slashed = texts.flatMap((text) => /^(\d{1,2})\/(\d{1,2})\/\d{4}$/.exec(text)?.slice(1, 3).map(Number) ?? []);
  const [first, second] = [0, 1].map((at) => slashed.some((one, i) => i % 2 === at && one > 12));
  if (slashed.length && first === second) return null;
  return texts.map((text) => {
    const iso = /^(\d{4})-(\d\d)-(\d\d)(?:[T ]00:00(?::00(?:\.0+)?)?Z?)?$/.exec(text);
    const other = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(text);
    if (!iso && !other) return null;
    const [year, month, day] = iso ? iso.slice(1) : other![2] === "." || first ? [other![4], other![3], other![1]] : [other![4], other![1], other![3]];
    const found = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    const at = new Date(`${found}T12:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(found) && found >= "2020-01-01" ? found : null;
  });
}

/** What an exported file says. One row that cannot be read refuses the whole file, so that no sum is short without a word. */
export function readCopilot(text: string, { own, today }: { own: Own; today: string }): { ok: true; report: CopilotReport; rows: Row[] } | Refusal {
  const all = text.includes("\0") ? null : csvRows(text);
  if (!all) return { ok: false, error: "copilot_not_csv" };
  const [head, ...lines] = all;
  if (!head) return { ok: false, error: "copilot_empty" };
  const names = head.cells.map(same);
  const known = KNOWN_HEADERS.find(({ columns }) => new Set(names).size === names.length && new Set(names).symmetricDifference(new Set(Object.keys(columns).map(same))).size === 0);
  if (!known) return { ok: false, error: "copilot_headers", detail: head.cells.join(", ").slice(0, 300) };
  if (!lines.length) return { ok: false, error: "copilot_empty" };
  if (lines.length > MOST_ROWS) return { ok: false, error: "copilot_too_large" };
  const at = Object.fromEntries(Object.entries(known.columns).map(([name, column]) => [column, names.indexOf(same(name))])) as Partial<Record<Column, number>>;
  const cell = (cells: string[], column: Column) => (at[column] === undefined ? "" : (cells[at[column]] ?? ""));
  const isDaily = known.report === "daily";
  const days = isDaily ? daysOf(lines.map(({ cells }) => cell(cells, "day"))) : [];
  if (!days) return { ok: false, error: "copilot_dates" };
  const rows = new Map<string, Row>();
  for (const [i, { line, cells }] of lines.entries()) {
    const [day, key, citations] = [days[i] ?? null, isDaily ? null : (storable("", cell(cells, "key")) as string), count(cell(cells, "citations"))];
    const pages = at.pages === undefined ? null : count(cell(cells, "pages"));
    const isRead = cells.length === names.length && citations !== null && (isDaily ? day !== null && day <= today : !!key && key.length <= LONGEST_KEY) && (at.pages === undefined || pages !== null);
    if (!isRead) return { ok: false, error: "copilot_row", detail: `${line}` };
    if (known.report === "pages" && (!/^https?:\/\//i.test(key!) || !isOwn(key!, own))) return { ok: false, error: "copilot_elsewhere", detail: `${line}` };
    const row = { day, key, citations, pages, share: percent(cell(cells, "share")) };
    const twin = rows.get((day ?? key)!);
    // The same line twice is one. Two different ones about the same day cannot both be true.
    if (twin && (twin.citations !== row.citations || twin.pages !== row.pages)) return { ok: false, error: "copilot_row", detail: `${line}` };
    rows.set((day ?? key)!, row);
  }
  return { ok: true, report: known.report, rows: [...rows.values()] };
}

/** UTF-16 is what some programs of Microsoft write. */
function textOf(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

const pack = promisify(gzip);
export type Imported = Result<{ report: CopilotReport; rows: number; added: number; changed: number }> | (Refusal & { /** The file says no days: a person has to. */ asks?: CopilotReport });

/** Stores a file. `period`: of which days it is, for a file that does not say. A day that came before is replaced, and counted when its numbers differ. */
export async function importCopilot(siteId: string, bytes: Uint8Array, period: { from: string; to: string } | null, by: string, now = new Date()): Promise<Imported> {
  if (bytes.length > MOST_BYTES) return { ok: false, error: "copilot_too_large" };
  const [about] = await db.select().from(site).where(eq(site.id, siteId));
  if (!about) return { ok: false, error: "site_gone" };
  const text = textOf(bytes);
  if (text === null) return { ok: false, error: "copilot_not_csv" };
  const today = dayIn(now, about.timeZone);
  const read = readCopilot(text, { own: ownOf(about), today });
  if (!read.ok) return read;
  const { report, rows } = read;
  const days = rows.flatMap(({ day }) => day ?? []).sort();
  if (!days.length && !period) return { ok: false, error: "copilot_period", asks: report };
  const [fromDay, toDay] = days.length ? [days[0], days.at(-1)!] : [period!.from, period!.to];
  if (fromDay > toDay || toDay > today) return { ok: false, error: "copilot_period", asks: report };
  const kept = Buffer.from(JSON.stringify({ text }));
  const body = await pack(kept);
  return db.transaction(async (tx) => {
    // Two people may give two files at once.
    const [held] = await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");
    if (!held) return { ok: false as const, error: "site_gone" };
    const before = days.length ? new Map((await tx.select().from(copilotRow).where(and(eq(copilotRow.siteId, siteId), inArray(copilotRow.day, days)))).map((one) => [one.day, one])) : new Map<string | null, Row>();
    const changed = rows.filter(({ day, citations, pages }) => {
      const old = day && before.get(day);
      return old && (old.citations !== citations || (pages !== null && old.pages !== null && old.pages !== pages));
    }).length;
    const added = rows.length - before.size;
    const [{ id: rawResponseId }] = await tx.insert(rawResponse).values({ siteId, body, bytes: kept.length, about: { source: "copilot", property: `${about.host}${about.basePath}`, report, from: fromDay, to: toDay } }).returning({ id: rawResponse.id });
    const [{ id: importId }] = await tx.insert(copilotImport).values({ siteId, report, fromDay, toDay, added, changed, at: now, by, rawResponseId }).returning({ id: copilotImport.id });
    if (days.length) await tx.delete(copilotRow).where(and(eq(copilotRow.siteId, siteId), inArray(copilotRow.day, days)));
    for (let from = 0; from < rows.length; from += 2000) await tx.insert(copilotRow).values(rows.slice(from, from + 2000).map((row) => ({ ...row, siteId, importId })));
    return { ok: true as const, report, rows: rows.length, added, changed };
  });
}

/** The newest file of each report. The older ones are kept and never added to it. */
async function filesOf(siteId: string, report: CopilotReport) {
  return db.select({ ...getTableColumns(copilotImport), name: user.name }).from(copilotImport).innerJoin(user, eq(user.id, copilotImport.by)).where(and(eq(copilotImport.siteId, siteId), eq(copilotImport.report, report))).orderBy(desc(copilotImport.toDay), desc(copilotImport.at)).limit(2);
}

/** What the traffic page shows of the files. */
export async function copilotOf(siteId: string, now = new Date()) {
  const [files, days] = await Promise.all([
    Promise.all(COPILOT_REPORTS.map((report) => filesOf(siteId, report))),
    db.select({ day: sql<string>`${copilotRow.day}`, citations: copilotRow.citations, pages: copilotRow.pages }).from(copilotRow).where(and(eq(copilotRow.siteId, siteId), isNotNull(copilotRow.day))).orderBy(asc(copilotRow.day)),
  ]);
  const remindBefore = new Date(now.getTime() - REMIND_DAYS * 86_400_000);
  const reports = COPILOT_REPORTS.map((report, i) => ({ report, last: files[i].at(0) ?? null, isLate: !!files[i][0] && files[i][0].at < remindBefore }));
  const last = days.at(-1)?.day;
  const part = (from: string, to: string) => {
    const its = days.filter(({ day }) => day >= from && day <= to);
    return its.length ? { citations: its.reduce((sum, one) => sum + one.citations, 0), days: its.length } : null;
  };
  const from = last && addDays(last, 1 - PERIOD_DAYS);
  const shown = from ? days.filter(({ day }) => day >= from) : [];
  const has = new Set(shown.map(({ day }) => day));
  const missing: string[] = [];
  // Days before the very first one were never given, which is not a gap.
  if (last) for (let day = days[0].day > from! ? days[0].day : from!; day < last; day = addDays(day, 1)) if (!has.has(day)) missing.push(day);
  const snapshot = async ([newest, previous]: Awaited<ReturnType<typeof filesOf>>) => {
    if (!newest) return null;
    const rows = await db.select({ key: sql<string>`${copilotRow.key}`, citations: copilotRow.citations, share: copilotRow.share }).from(copilotRow).where(and(eq(copilotRow.importId, newest.id), gt(copilotRow.citations, 0))).orderBy(desc(copilotRow.citations), asc(copilotRow.key));
    const top = rows.slice(0, SHOWN);
    const old = previous && new Map((await db.select({ key: copilotRow.key, citations: copilotRow.citations }).from(copilotRow).where(eq(copilotRow.importId, previous.id))).map((one) => [one.key, one.citations]));
    return { from: newest.fromDay, to: newest.toDay, at: newest.at, count: rows.length, previous: previous ? { from: previous.fromDay, to: previous.toDay, count: [...old!.values()].filter((citations) => citations > 0).length } : null, top: top.map((one) => ({ ...one, before: old?.get(one.key) ?? null })) };
  };
  const [queries, pages] = await Promise.all([snapshot(files[1]), snapshot(files[2])]);
  return {
    reports, queries, pages,
    daily: last ? { from: from!, to: last, days: shown, missing, now: part(from!, last)!, before: part(addDays(from!, -PERIOD_DAYS), addDays(from!, -1)) } : null,
  };
}
export type Copilot = Awaited<ReturnType<typeof copilotOf>>;
