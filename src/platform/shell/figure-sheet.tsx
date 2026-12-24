import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { METRICS } from "@/lib/metrics";
import { AddressSheet } from "./address-sheet";

export type Metric = keyof typeof METRICS;

/** Opens what a figure is counted from. It stands in the note of the figure. */
export function FigureLink({ metric, href }: { metric: Metric; href: string }) {
  const t = useTranslations();
  return (
    <Link id={`read-figure-${metric}`} href={href} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4">
      {t("figure.open")}
      <span className="sr-only">: {t(`metrics.${metric}.name`)}</span>
    </Link>
  );
}

/** One figure: what it means, its unit, what it is counted from, when, beside what, and the stored rows behind it. */
export function FigureSheet({ metric, value, of, measured, reference, note, back, children }: { metric: Metric; /** Null: there is no data. Left out: every row has its own. */ value?: ReactNode; /** What weakens the value, or why there is none. */ note?: ReactNode; /** What it is counted from. */ of: ReactNode; measured: string | null; /** What it is compared with; without one it is a single measurement. */ reference?: ReactNode; back: string; /** The rows. */ children: ReactNode }) {
  const t = useTranslations();
  const { unit, source } = METRICS[metric];
  const name = t(`metrics.${metric}.name`);
  return (
    <AddressSheet key={metric} id={`figure-${metric}`} name={name} title={name} about={t(`metrics.${metric}.what`)} back={back}>
      <Facts
        items={[
          ...(value === undefined && !note ? [] : [{ key: "value", label: t("figure.value"), value: <>{value ?? t("audit.noData")}{note && <span className="block text-text-secondary">{note}</span>}</>, wide: true }]),
          { key: "unit", label: t("figure.unit"), value: t(`figure.units.${unit}`) },
          { key: "of", label: t("figure.of"), value: of },
          { key: "measured", label: t("figure.measured"), value: measured ?? t("audit.noData") },
          { key: "source", label: t("figure.source"), value: t(`figure.sources.${source}`) },
          { key: "reference", label: t("figure.reference"), value: reference ?? t("analysis.noReference"), wide: true },
        ]}
      />
      <section className="grid gap-2" data-testid="figure-rows">
        <h3 className="text-sm font-medium">{t("figure.rows")}</h3>
        {children}
      </section>
    </AddressSheet>
  );
}
