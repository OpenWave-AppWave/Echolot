import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { Facts } from "@/components/facts";
import { Badge } from "@/components/ui/badge";
import { reasonText } from "@/platform/providers/reasons";
import type { Check, Route } from "../checks";
import type { Measured } from "../stage";
import { Part } from "./check-sheet";
import { markOf } from "./mark";

/** What one page says to a machine. All of it is a stranger's text. */
export function PageSheet({ route, measured, checkLink, language }: { route: Route; measured: Measured; checkLink: (code: Check["code"]) => string; language: string | null }) {
  const [t, all, format] = [useTranslations("audit"), useTranslations(), useFormatter()];
  const { got, facts, plain, js } = route;
  const remarks = measured.checks.filter(({ state, routes }) => (state === "wrong" || state === "maybe") && routes.includes(route.address));
  const words = (value: number | null | undefined) => (value === null || value === undefined ? t("noData") : format.number(value));
  const said = (value: string | null) => (value ? <span lang={language ?? undefined}>{value}</span> : t("nothing"));
  const list = (values: string[]) => (values.length ? values.join(", ") : t("nothing"));
  const asked = measured.material.markdown.filter(({ address, got: one }) => address === route.address && one.status !== null);
  const markdown = asked.some(({ got: one }) => one.status === 200 && !/text\/html/i.test(one.headers["content-type"] ?? ""));
  const headers = Object.entries(got?.headers ?? {});
  return (
    <>
      {got?.problem && <p className="text-sm">{t("pageSheet.unread", { reason: reasonText(all, got.problem) })}</p>}
      <Part title={t("pageSheet.remarks")}>
        {remarks.length ? (
          <ul className="grid gap-2 text-sm">
            {remarks.map((one) => (
              <li key={one.code} className="flex flex-wrap items-center gap-2">
                <Badge variant={markOf(one)}>{t(`state.${one.state}`)}</Badge>
                <Link href={checkLink(one.code)} scroll={false} className="underline underline-offset-4">{t(`checks.${one.code}.name`)}</Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-secondary">{t(facts ? "pageSheet.noRemarks" : "noData")}</p>
        )}
      </Part>
      <Facts
        items={[
          { key: "status", label: t("pageSheet.answer"), value: got?.status ? (got.challenge ? t("challenged") : t("answeredWith", { status: `${got.status}` })) : t("noData") },
          ...(got?.hops.length ? [{ key: "leads", label: t("pageSheet.leads"), value: got.final ?? t("noData"), wide: true }] : []),
          { key: "plain", label: t("wordsPlain"), value: words(plain?.words) },
          { key: "js", label: t("wordsJs"), value: words(js?.words) },
          ...(facts
            ? [
                { key: "title", label: t("pageSheet.title"), value: said(facts.title), wide: true },
                { key: "description", label: t("pageSheet.description"), value: said(facts.description), wide: true },
                { key: "canonical", label: t("pageSheet.canonical"), value: facts.canonical ?? t("nothing"), wide: true },
                { key: "robots", label: t("pageSheet.robots"), value: facts.directives.length ? facts.directives.map(({ of, asks }) => `${of}: ${asks.join(", ")}`).join("; ") : t("pageSheet.noRobots") },
                { key: "size", label: t("pageSheet.size"), value: t("kilobytes", { size: Math.ceil(facts.bytes / 1024) }) },
                { key: "counts", label: t("pageSheet.headings"), value: t("pageSheet.headingCounts", facts.counts) },
                { key: "own", label: t("pageSheet.words"), value: words(facts.words) },
                { key: "amounts", label: t("pageSheet.amounts"), value: list(facts.amounts.map((one) => one.toUpperCase())), wide: true },
                { key: "types", label: t("pageSheet.types"), value: list(facts.types), wide: true },
              ]
            : []),
          { key: "markdown", label: t("pageSheet.markdown"), value: t(!asked.length ? "noData" : markdown ? "yes" : "no") },
        ]}
      />
      {got?.status && (
        <Part title={t("pageSheet.headers")}>
          {headers.length ? <Facts items={headers.map(([name, value]) => ({ key: name, label: <code>{name}</code>, value, wide: true }))} /> : <p className="text-sm text-text-secondary">{t("pageSheet.noHeaders")}</p>}
        </Part>
      )}
    </>
  );
}
