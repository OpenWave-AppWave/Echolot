import type { Part, Results } from "./material";

/** How far each search of the results looks. */
export const ASKED = { site: 30, name: 10, phrase: 20 } as const;

/**
 * Whether a search answer can say that something is not in it. One that was refused, has no ordinary results, broke off,
 * or ends far short both of what was asked and of what Google says it holds, cannot: it was not read, which is no "none".
 */
export function denies(got: Part<Results>, asked: number): boolean {
  const organic = got?.facts?.organic;
  if (!organic?.length || got!.isPartial) return false;
  const { total } = got!.facts!;
  return organic.length >= asked / 2 || (total !== null && total > 0 && total <= organic.length);
}
