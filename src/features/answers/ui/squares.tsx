import { cn } from "cn";

const LOOK = { hit: "border-success bg-success", miss: "border-muted-foreground", gap: "border-dashed border-muted-foreground" } as const;

/** One answer as a square: filled, outlined, or dashed where there is no result. The words beside it say the same. */
export function Square({ mark }: { mark: keyof typeof LOOK }) {
  return <span aria-hidden="true" className={cn("inline-block size-3 shrink-0 border forced-color-adjust-none", LOOK[mark])} />;
}

/** A square for each repetition of a question, those that count first. */
export function Squares({ hits, of, gaps }: { hits: number; of: number; gaps: number }) {
  const marks = [...Array<"hit">(hits).fill("hit"), ...Array<"miss">(of - hits).fill("miss"), ...Array<"gap">(gaps).fill("gap")];
  return <span className="inline-flex flex-wrap gap-1">{marks.map((mark, i) => <Square key={i} mark={mark} />)}</span>;
}
