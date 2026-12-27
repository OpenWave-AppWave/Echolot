import { useFormatter, useTranslations } from "next-intl";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Compared } from "@/lib/comparison";
import { NumberLink, NumberRow } from "@/platform/shell/calm";
import { MovedWord, spreadText } from "@/platform/shell/moved";
import { type FigureName, RANK_NEEDS } from "../analysis/figures";
import type { Analysis, Value } from "../analysis/page";
import type { Format, T } from "./analysis";

/** What weakens a value, or why there is none, one sentence each. */
export function aboutValue(value: Value, t: T, format: Format): string[] {
  const why =
    value.state === "known"
      ? [
          value.decided > 0 && t("analysis.decidedOf", { count: value.decided }),
          value.unclear > 0 && t("analysis.cell.uncertain", { count: value.unclear }),
          value.noise !== null && t("analysis.noise", { points: format.number(value.noise * 100, { maximumFractionDigits: 0 }) }),
        ]
      : value.state === "rank"
        ? [t("analysis.value.rank", RANK_NEEDS), t("analysis.rankBasis", { hits: value.fraction.hits, of: value.fraction.of, cited: value.cited, platforms: value.platforms })]
        : [t(`analysis.value.${value.state}`)];
  return [...why, !!value.unconfirmed && t("analysis.unconfirmed", { count: value.unconfirmed })].filter((one) => one !== false);
}

const SIDES = ["searched", "memory"] as const;
/** These figures under one another: what each says now and what point zero said. Answers with a web search and those from memory are never added up, so they stand in rows of their own. `against`: this measurement held against point zero; null: nothing is before it. `hrefOf`: where a figure opens what it is counted from. */
export function FigureTable({ data: { figures, measured }, names, against, hrefOf }: { data: Pick<Analysis, "figures" | "measured">; names?: FigureName[]; against: Compared | null; hrefOf: (name: FigureName) => string }) {
  const [t, format] = [useTranslations(), useFormatter()];
  const shown = names ? figures.filter(({ name }) => names.includes(name)) : figures;
  return (
    <Table role="table" aria-label={t("analysis.whom.all")} className="block @xl:table" data-testid="figures">
      <TableHeader role="rowgroup" className="hidden @xl:table-header-group">
        <TableRow role="row">{(["figure", "now", "zero"] as const).map((key) => <TableHead key={key} role="columnheader" scope="col">{t(`overview.table.${key}`)}</TableHead>)}</TableRow>
      </TableHeader>
      <TableBody role="rowgroup" className="block @xl:table-row-group">
        {shown.flatMap((one) => {
          const label = t(`metrics.${one.name}.name`);
          // The models are asked about the firm alone: that they have nothing on the other questions is no news.
          const sides = SIDES.filter((side) => one[side].state !== "apart" && (side === "searched" || one.memory.state !== "none" || one.searched.state === "apart"));
          return sides.map((side, i) => {
            const value = one[side];
            const said = value.state === "known" ? t("analysis.fraction", value.fraction) : t("audit.noData");
            const moved = value.state === "known" && against?.state === "ok" ? against.figures.find(({ metric, basis }) => metric === one.name && basis === side) : undefined;
            return (
              <NumberRow
                key={side}
                id={`row-${one.name}${i ? "-memory" : ""}`}
                label={label}
                notes={
                  <span className="grid max-w-[56ch] text-xs text-muted-foreground [&>span]:first-letter:uppercase">
                    {!i && <span>{t(`metrics.${one.name}.what`)}</span>}
                    <span>{t(`analysis.${side}`)}</span>
                    {aboutValue(value, t, format).map((line) => <span key={line}>{line}</span>)}
                  </span>
                }
                // One link for both rows: what it opens shows both.
                now={i ? said : <NumberLink metric={one.name} href={hrefOf(one.name)} label={label} value={said} />}
                zero={!against ? (measured.run.kind === "point_zero" ? said : null) : against.state !== "ok" ? t("overview.notCompared") : moved?.then.of && moved.now.of ? <MovedWord moved={moved} against="zero" isUnder /> : t("audit.noData")}
                previous={null}
                hasPrevious={false}
              />
            );
          });
        })}
      </TableBody>
    </Table>
  );
}

/** How this measurement is held against point zero, or that nothing is before it. */
export function HeldAgainst({ against, names }: { against: Compared | null; names?: FigureName[] }) {
  const t = useTranslations();
  if (!against) return <p>{t("analysis.noReference")}</p>;
  if (against.state !== "ok") return <p>{t(`compared.not.${against.state}`)}</p>;
  const spread = spreadText(against.figures.filter(({ metric }) => !names || (names as string[]).includes(metric)).map(({ noise }) => noise));
  return (
    <>
      {against.pairs.shared < against.pairs.of && <p>{t("compared.pairs", against.pairs)}</p>}
      <p>{spread === null ? t("compared.noNoise") : t("compared.noise", { points: spread })}</p>
    </>
  );
}
