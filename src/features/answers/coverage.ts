import type { AnswerState, Platform } from "@/platform/db/answer-kinds";
import type { answer, question, RunKind } from "@/platform/db/schema";
import { ASKING } from "./platforms";

type Row = Pick<typeof question.$inferSelect, "id" | "position" | "text" | "basket">;
export type Asked = Row & { repetition: number };

/** Buying answers change from one time to the next, so they are asked three times; at point zero those about the firm too. */
export const timesOf = (basket: Row["basket"], kind: RunKind) => (basket === "buying" || (basket === "brand" && kind === "point_zero") ? 3 : 1);

/** Every question a run asks on a platform, the first repetition of each before the second. Memory is asked about the firm only. */
export function questionsFor(platform: Platform, kind: RunKind, questions: Row[]): Asked[] {
  const asked = questions.filter(({ basket }) => !ASKING[platform].memory || basket === "brand");
  return [1, 2, 3].flatMap((repetition) => asked.filter(({ basket }) => repetition <= timesOf(basket, kind)).map((one) => ({ ...one, repetition })));
}

type Record = Pick<typeof answer.$inferSelect, "platform" | "questionId" | "repetition" | "attempt" | "state" | "reason">;
type Missing = Asked & { reason: string | null };
export type Coverage = { platform: Platform; asked: number; valid: number; /** The questions Google shows no answer to, once for each time. */ none: string[]; missing: Missing[] };

/**
 * What a run holds of what it was to ask. A question with no usable record is named with the reason, so that nobody takes
 * it for an answer in which the firm is absent. The last attempt counts.
 */
export function coverageOf(platform: Platform, kind: RunKind, questions: Row[], records: Record[]): Coverage {
  const asked = questionsFor(platform, kind, questions);
  const own = records.filter((one) => one.platform === platform);
  const last = asked.map((one) => ({ one, record: own.filter(({ questionId, repetition }) => questionId === one.id && repetition === one.repetition).sort((a, b) => b.attempt - a.attempt)[0] as Record | undefined }));
  const count = (state: AnswerState) => last.filter(({ record }) => record?.state === state).length;
  return { platform, asked: asked.length, valid: count("valid"), none: last.flatMap(({ one, record }) => (record?.state === "none" ? [one.id] : [])), missing: last.filter(({ record }) => !record || record.state === "error").map(({ one, record }) => ({ ...one, reason: record?.reason ?? null })) };
}

/** How much of what a measurement was to ask is there. A platform that is not asked owes nothing; no answer shown by Google is an answer to that. */
export function collectedOf(platforms: (Pick<Coverage, "asked" | "valid" | "none"> & { plan: { state: string } | null })[]) {
  const asked = platforms.filter(({ plan }) => plan?.state !== "not_asked");
  return { total: asked.reduce((sum, one) => sum + one.asked, 0), collected: asked.reduce((sum, one) => sum + one.valid + one.none.length, 0) };
}
