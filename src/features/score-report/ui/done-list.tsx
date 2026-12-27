import { Badge } from "@/components/ui/badge";
import type { DoneRow, DoneState } from "../done-list";
import type { Format, T } from "./guide-text";

const MARK = { verified: "success", not_verified: "warning", needs_access: "neutral" } as const satisfies Record<DoneState, string>;

/** What of the whole project is finished, as far as the app can tell. */
export function DoneList({ rows, isCycle, timeZone, t, format }: { rows: DoneRow[]; isCycle: boolean; timeZone: string; t: T; format: Format }) {
  return (
    <section className="grid gap-2" data-testid="done-list">
      <h3 className="font-medium">{t("report.done.title")}</h3>
      <p className="max-w-[56ch] text-text-secondary">{t("report.done.help")}</p>
      <ul>
        {rows.map((one) => (
          <li key={one.item} className="grid break-inside-avoid gap-1 border-b border-border py-2 [overflow-wrap:anywhere]">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-medium">{t(`report.done.item.${one.item}`)}</span><Badge variant={MARK[one.state]}>{t(`report.done.state.${one.state}`)}</Badge></p>
            <p className="max-w-[56ch]">{t(`report.done.note.${one.note}`, one.values)}{one.also && ` ${t(`report.done.note.${one.also}`)}`}</p>
            <p className="text-xs text-muted-foreground">{t(isCycle && one.asOf === "point_zero" ? "report.cycle.asOf" : `report.done.asOf.${one.asOf}`, { when: format.dateTime(one.at, { dateStyle: "medium", timeZone }) })}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
