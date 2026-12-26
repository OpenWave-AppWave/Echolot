import { evened, inFull, numbersIn, plain } from "@/lib/text";
import type { RegisterRow } from "./prompt";

/** The most rows of the register that go with one answer. */
export const MOST_ROWS = 60;

/** Numbers with what they count, in a form that survives declension: "12 miesięcy" and "12 miesiącami" are "12 mies". */
export const measuresIn = (text: string) => [...inFull(evened(text)).matchAll(/(\d[\d .,-]{0,40})(\p{L}+)/gu)].map(([, number, unit]) => `${numbersIn(number).at(-1)} ${plain(unit).slice(0, 4)}`);

/** What a row can be recognised by: its numbers, alone and with their units, and its words, names and cities among them. */
const signsOf = ({ subject, value }: RegisterRow) => {
  const words = `${subject ?? ""} ${value}`;
  return [...new Set([...numbersIn(words), ...measuresIn(words), ...(words.toLowerCase().match(/\p{L}{3,}/gu) ?? [])])];
};

/**
 * Whether a word of the register may stand in the answer: they share their beginning, all but the last two letters. A search
 * for the forms of every word of a long register would hold the worker for seconds, and a row left out is still asked about
 * before anything is called invented or out of date.
 */
function startsIn(text: string): (word: string) => boolean {
  const starts = new Set<string>();
  for (const word of plain(text).split(" ")) for (let end = 2; end <= Math.min(word.length, 40); end++) starts.add(word.slice(0, end));
  return (word) => starts.has(plain(word).slice(0, Math.max(2, Math.min(word.length - 2, 40))));
}

/**
 * The rows an answer may speak of, in the order of the register: those that share the most with it, where a sign that few
 * rows have weighs more. Every type of fact has at least one, so that "it does not say" can still be told. A register that is
 * short enough goes whole.
 */
export function rowsFor(text: string, register: RegisterRow[]): RegisterRow[] {
  if (register.length <= MOST_ROWS) return register;
  const [says, amounts] = [startsIn(text), new Set([...numbersIn(text), ...measuresIn(text)])];
  const signs = register.map(signsOf);
  const counts = new Map<string, number>();
  for (const sign of signs.flat()) counts.set(sign, (counts.get(sign) ?? 0) + 1);
  const weights = new Map([...counts].map(([sign, count]) => [sign, (/\d/.test(sign) ? amounts.has(sign) : says(sign)) ? Math.log(1 + register.length / count) : 0]));
  const ranked = register.map((row, i) => ({ row, points: signs[i].reduce((sum, sign) => sum + weights.get(sign)!, 0) })).sort((a, b) => b.points - a.points);
  const first = [...new Map(ranked.toReversed().map(({ row }) => [row.type, row])).values()];
  const chosen = new Set([...new Set([...first, ...ranked.flatMap(({ row, points }) => (points ? [row] : []))])].slice(0, MOST_ROWS));
  return register.filter((row) => chosen.has(row));
}
