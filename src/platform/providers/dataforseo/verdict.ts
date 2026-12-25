import { z } from "zod";
import type { CallState } from "@/platform/db/schema";
import { type Meaning, meaningOf } from "./codes";
import { encodeQuestion, type Endpoint } from "./endpoints";

const TASK = z.looseObject({
  id: z.string().regex(/^[\w-]{1,100}$/).optional().catch(undefined),
  status_code: z.int32(),
  cost: z.number().nonnegative().optional().catch(undefined),
  data: z.record(z.string(), z.unknown()).nullish().catch(null),
  result: z.array(z.unknown()).nullish(),
});
export type Task = z.infer<typeof TASK>;
const ENVELOPE = z.looseObject({ status_code: z.int32(), cost: z.number().optional().catch(undefined), tasks: z.array(TASK).nullish() });

/** What is wrong with a whole request, or its tasks. The provider answers 200 also when it refuses, so its own status counts. */
export function openAnswer({ httpStatus, json }: { httpStatus: number; json: unknown }): { tasks: Task[] } | { meaning: Meaning; code: string; statusCode: number | null } {
  const parsed = ENVELOPE.safeParse(json);
  if (parsed.success) {
    const { status_code: statusCode, cost, tasks } = parsed.data;
    const said = meaningOf(statusCode);
    if (said.meaning === "done" && tasks) return { tasks };
    // Refused, and yet something was charged or may have been: nobody may take it for free and ask again.
    if (cost || tasks?.some((task) => task.cost !== 0)) return { meaning: "unknown", code: said.code ?? "not_understood", statusCode };
    return said.meaning === "done" ? { meaning: "unknown", code: "not_understood", statusCode } : { ...said, statusCode };
  }
  if (httpStatus === 401) return { ...meaningOf(40100), statusCode: null };
  if (httpStatus === 402) return { ...meaningOf(40200), statusCode: null };
  if (httpStatus === 429) return { ...meaningOf(40202), statusCode: null };
  return { meaning: "unknown", code: "not_understood", statusCode: null };
}

/** "2026-12-23 08:15:00 +00:00" */
const TIME = z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d\d:\d\d$/).transform((text) => new Date(text.replace(" ", "T").replace(" ", ""))).refine((at) => !Number.isNaN(at.getTime()));
// What the database cannot store reads as absent.
const text = z.string().refine((value) => !value.includes("\0")).nullish().catch(null);
const RESULT = z.looseObject({
  keyword: text,
  location_code: z.int32().nullish().catch(null),
  language_code: text,
  datetime: TIME.nullish().catch(null),
  items_count: z.int().nullish().catch(null),
  total_count: z.int().nullish().catch(null),
  count: z.int().nullish().catch(null),
  crawl_progress: text,
  item_types: z.array(z.unknown()).nullish().catch(null),
  items: z.array(z.looseObject({ fetch_time: TIME.nullish().catch(null) }).catch({})).nullish().catch(null),
});

/** Our own parameters coming back: all that an answer without a result can say about its place. */
const ECHO = z.looseObject({ location_code: z.int32().nullish().catch(null), language_code: text });

export type Asked = { endpoint: Endpoint; parameters: Record<string, unknown> };
export type Verdict = {
  state: Exclude<CallState, "sending" | "ordered" | "unknown" | "lost"> | "queued";
  meaning: Meaning;
  code: string | null;
  statusCode: number;
  returnedLocation: number | null;
  returnedLanguage: string | null;
  /** When the provider read it; null when it does not say. */
  readAt: Date | null;
};

const same = (a: string, b: string) => a.normalize("NFC").trim().toLowerCase() === b.normalize("NFC").trim().toLowerCase();

/**
 * What one task gave. An answer for another place, language, device or question is never given on, and neither is one that
 * should name its place and does not: without a place the provider answers for the United States and says nothing.
 */
export function judge(task: Task, asked: Asked | null): Verdict {
  const { meaning, code } = meaningOf(task.status_code);
  const first = RESULT.safeParse(task.result?.[0]).data;
  const place = first ?? (meaning === "empty" ? ECHO.safeParse(task.data).data : undefined);
  const base = { meaning, statusCode: task.status_code, returnedLocation: place?.location_code ?? null, returnedLanguage: place?.language_code ?? null, readAt: first?.datetime ?? first?.items?.[0]?.fetch_time ?? null };
  // An ordered crawl answers with what it has while it is still under way.
  if (meaning === "queued" || (meaning === "done" && asked?.endpoint.queue && first?.crawl_progress === "in_progress")) return { ...base, state: "queued", code: null };
  if (meaning === "empty") return { ...base, state: wrong(task, first, asked, false) ? "wrong_place" : "empty", code };
  if (meaning === "done" || meaning === "partial") {
    const problem = wrong(task, first, asked, true);
    if (problem) return { ...base, state: problem === "question_changed" ? "failed" : "wrong_place", code: problem };
    // Only a counted zero says that there is nothing. A list that is missing, cut or cannot be read is a broken answer.
    const unread = !first || (!first.items?.length && ("items" in first || first.items_count != null)) || (first.items_count ?? 0) > (first.items?.length ?? 0);
    // A search of a list, such as of business listings, counts in other words.
    const isNone = first?.items_count === 0 || (first?.items_count == null && first?.total_count === 0 && first.count === 0);
    if (meaning === "done" && isNone && !first?.items?.length && !first?.item_types?.length) return { ...base, state: "empty", code: asked?.endpoint.family === "dataforseo_labs" ? "confirm_live" : "no_results" };
    if (meaning === "done" && unread) return { ...base, state: "failed", code: "not_understood" };
    return { ...base, state: meaning, code: meaning === "partial" ? code : null };
  }
  // Not charged, so it may be asked again; a charge, or no word about it, makes this the end for the question.
  const free = task.cost === 0 && (meaning === "passing" || meaning === "busy" || meaning === "stopped");
  return { ...base, state: free ? "released" : "failed", code };
}

function wrong(task: Task, first: z.infer<typeof RESULT> | undefined, asked: Asked | null, complete: boolean): "wrong_place" | "place_unconfirmed" | "question_changed" | null {
  if (!asked) return null;
  const { endpoint, parameters } = asked;
  const echo = task.data ?? {};
  const differs = (name: string, returned: unknown) => parameters[name] !== undefined && returned !== undefined && returned !== null && returned !== parameters[name];
  for (const name of ["location_code", "language_code", "device"]) if (differs(name, echo[name])) return "wrong_place";
  if (differs("location_code", first?.location_code) || differs("language_code", first?.language_code)) return "wrong_place";
  if (complete && endpoint.confirms === "result" && task.result?.length && (first?.location_code == null || first.language_code == null)) return "place_unconfirmed";
  if (complete && endpoint.confirms === "echo" && ["location_code", "language_code"].some((name) => parameters[name] !== undefined && echo[name] == null)) return "place_unconfirmed";
  const question = parameters.keyword;
  const returned = first?.keyword ?? (typeof echo.keyword === "string" ? echo.keyword : null);
  if (typeof question === "string" && returned !== null && !same(returned, question) && !same(returned, encodeQuestion(question))) return "question_changed";
  return null;
}
