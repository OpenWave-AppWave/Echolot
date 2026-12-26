import { BASKETS, type Basket } from "@/platform/db/question-kinds";
import { ASKING } from "../platforms";
import type { Fraction } from "./figures";
import type { AnswerNow } from "./judged";
import { type Analysis, cellOf } from "./page";

type Cell = ReturnType<typeof cellOf>;
type Data = Pick<Analysis, "measured"> & { report: Pick<Analysis["report"], "answers" | "rivals"> };
export type Row = Fraction & { id: string; position: number; text: string; basket: Basket; /** One for each column. Null: the platform is not asked. */ cells: (Cell | null)[]; /** Whom the answers recommend most where none of them recommends the firm: a competitor that was chosen or proven, or nobody. */ rival: { name: string; hits: number } | null };
export type Column = Fraction & { platform: AnswerNow["platform"]; isAsked: boolean };

/** Rows of the table of buying questions on one page. */
export const TABLE_ROWS = 25;

/** Answers of a field that count neither for nor against: they never came, nobody read them, or nobody can tell whom they mean. */
export const gapsOf = ({ here, of, missing, none }: Cell) => here.length - of + missing + none;

/** One answer in the words of its field, so that the two can never disagree. */
export function markOf(one: AnswerNow, measured: Data["measured"]): "hit" | "miss" | "gap" {
  const { hits, of } = cellOf([one], measured, one.questionId, one.platform);
  return !of ? "gap" : hits ? "hit" : "miss";
}

const sum = (of: Fraction[]): Fraction => of.reduce((all, one) => ({ hits: all.hits + one.hits, of: all.of + one.of }), { hits: 0, of: 0 });
const share = ({ hits, of }: Fraction) => (of ? hits / of : -1);

/** Of the questions with at least two answers and two assistants that count, those that never recommend the firm: one reading is too little to deny anything (U.1). */
export function neverIn(rows: Pick<Row, "hits" | "of" | "cells">[]) {
  const spoken = rows.filter(({ cells }) => cells.filter((cell) => cell?.of).length >= 2);
  return { count: spoken.filter(({ hits }) => !hits).length, of: spoken.length };
}

/** Questions of these baskets by platform, those that searched or those that only remember, with the total of each. The best question goes first. */
export function matrixOf({ measured, report: { answers, rivals } }: Data, baskets: Basket[], memory = false): { columns: Column[]; rows: Row[] } {
  const platforms = measured.platforms.filter(({ platform }) => !!ASKING[platform].memory === memory);
  const shown = new Set(platforms.map(({ platform }) => platform));
  const asked = [...answers.filter(({ platform }) => shown.has(platform)).map(({ questionId: id, position, question: text, basket }) => ({ id, position, text, basket })), ...platforms.flatMap(({ missing }) => missing)];
  const rows = [...new Map(asked.map(({ id, position, text, basket }) => [id, { id, position, text, basket }])).values()]
    .filter(({ basket }) => baskets.includes(basket))
    .map((one): Row => {
      const cells = platforms.map(({ platform, plan }) => (plan?.state === "not_asked" ? null : cellOf(answers, measured, one.id, platform)));
      const total = sum(cells.filter((cell) => cell !== null));
      const counted = total.of && !total.hits ? cells.flatMap((cell) => cell?.here ?? []).filter((answer) => markOf(answer, measured) !== "gap") : [];
      const [first] = rivals.map(({ id, name }) => ({ name, hits: counted.filter((answer) => answer.rivals.includes(id)).length })).filter(({ hits }) => hits).sort((a, b) => b.hits - a.hits);
      return { ...one, ...total, cells, rival: first ?? null };
    })
    .sort((a, b) => BASKETS.indexOf(a.basket) - BASKETS.indexOf(b.basket) || share(b) - share(a) || a.position - b.position);
  const columns = platforms.map(({ platform, plan }, i): Column => ({ platform, isAsked: plan?.state !== "not_asked", ...sum(rows.flatMap(({ cells }) => cells[i] ?? [])) }));
  return { columns, rows };
}
