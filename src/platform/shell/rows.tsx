import type { ReactNode } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Explain } from "./explain";

/** `isTitled`: off where the heading above already says what the rows are; the table keeps its name. `isClosed`: they stand closed under their name, while there are any. `note`: what belongs to them, under them. */
export function Rows({ isClosed, ...list }: Parameters<typeof Listed>[0] & { isClosed?: boolean }) {
  if (!isClosed || !list.rows.length) return <Listed {...list} />;
  return <Explain isWide label={list.label}><div className="pt-1 text-foreground"><Listed {...list} isTitled={false} /></div></Explain>;
}

function Listed({ label, head, rows, empty, isTitled = true, note }: { label: string; isTitled?: boolean; note?: ReactNode; head: string[]; rows: { key: string; cells: ReactNode[] }[]; empty: string }) {
  return (
    <section className="grid grid-cols-1 min-w-0 gap-2">
      {isTitled && <h3 className="text-sm font-medium">{label}</h3>}
      {!rows.length ? (
        <p className="text-sm text-text-secondary">{empty}</p>
      ) : (
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              {head.map((one, i) => (
                <TableHead key={one} scope="col" className={i ? "py-2 text-right whitespace-normal @3xl/main:min-w-40" : "w-full"}>
                  {one}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ key, cells: [first, ...rest] }) => (
              <TableRow key={key}>
                {/* Text of a visitor or of a website: shown as text, broken where it has to be. */}
                <TableHead scope="row" className="h-auto min-w-32 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">
                  {first}
                </TableHead>
                {rest.map((cell, i) => (
                  <TableCell key={i} className="text-right align-top tabular-nums">
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {note}
    </section>
  );
}
