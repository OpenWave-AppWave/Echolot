import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Ledger } from "@/components/ledger";
import { LinkChip } from "@/components/link-chip";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import type { Joined } from "../content/steps";
import { rangeOf } from "../outside/checks";
import { pageNow, type SitePage } from "../page-now";
import { CardSheet } from "./card-sheet";
import { Changes } from "./changes";
import { Part } from "./check-sheet";
import { markOf } from "./mark";
import { PageFacts } from "./page-facts";

const ANSWERED = { yes: "success", partly: "warning", no: "danger" } as const;

/** What the audit knows of one page. `children`: the parts of other features, which stand before the long lists. */
export async function PageAbout({ siteId, page, joined, children }: { siteId: string; page: SitePage; joined: Joined; children: ReactNode }) {
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(pageNow(siteId, page, joined))]);
  if (!now) return null;
  const { about: { timeZone, language }, measured, isStudied, route, visit, remarks, isChecked, google, questions, card, changes } = now;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  const none = (text: string) => <p className="text-sm text-text-secondary">{text}</p>;
  return (
    <>
      <p className="min-w-0"><LinkChip href={page.url} newTab={t("register.newTab")}>{page.url}</LinkChip></p>
      <Part title={t("page.remarks")}>
        {remarks.length ? (
          <ul className="grid gap-2 text-sm">
            {remarks.map((one) => (
              <li key={one.code} className="flex items-start gap-2">
                <Badge variant={markOf(one)}>{t(`audit.state.${one.state}`)}</Badge>
                <Link href={`/sites/${siteId}?check=${one.code}`} className="min-w-0 underline underline-offset-4">{t(`audit.checks.${one.code}.name`)}</Link>
              </li>
            ))}
          </ul>
        ) : none(t(route?.facts ? "page.noRemarks" : isChecked ? "page.fewChecks" : "audit.noData"))}
      </Part>
      <Part title={t("page.answers")}>
        {!questions ? none(t("audit.noData")) : questions.here.length ? (
          <ul className="grid gap-2 text-sm [overflow-wrap:anywhere]">
            {questions.here.map(({ id, question, state }) => (
              <li key={id} className="flex items-start gap-2">
                <Badge variant={ANSWERED[state!]}>{t(`audit.questions.${state!}`)}</Badge>
                <Link href={`/sites/${siteId}/questions?topic=${id}`} lang={language ?? undefined} className="min-w-0 underline underline-offset-4">{question}</Link>
              </li>
            ))}
          </ul>
        ) : none(t(card ? "page.noAnswers" : "page.notHeld", { count: questions.checked }))}
      </Part>
      <Part title={t("page.google")}>
        {google ? (
          <>
            <p className="text-sm">{t("page.googleIn", { count: google.places.length, read: google.read, when: google.at ? day(google.at) : t("audit.noData") })}</p>
            {google.places.length > 0 && <Ledger rows={google.places.map(({ phrase, rank }) => ({ key: phrase, label: <span lang={language ?? undefined} className="[overflow-wrap:anywhere]">{phrase}</span>, value: t(`audit.range.${rangeOf(rank)}`) }))} />}
          </>
        ) : none(t("audit.noData"))}
      </Part>
      {children}
      <Part title={t("page.closed")}>
        <Facts items={(["index", "clicks", "bots"] as const).map((key) => ({ key, label: t(`page.${key}`), value: t(key === "bots" ? "page.needsLogs" : "page.needsConsole") }))} />
      </Part>
      <Part title={t("audit.changesTitle")}>
        {changes.length ? <Changes changes={changes} timeZone={timeZone} language={language} /> : none(t(isStudied ? "page.noChanges" : "page.notWatched"))}
      </Part>
      <Part title={t("page.read")}>
        {route && measured ? <PageFacts route={route} measured={measured} isCarded={!!card} language={language} /> : (
          <>
            {none(t("page.notRead"))}
            {visit && <p className="text-sm">{t("audit.pageSheet.answer")}: {visit.status === null ? t("audit.noData") : t("audit.answeredWith", { status: `${visit.status}` })}</p>}
          </>
        )}
      </Part>
      {card && <CardSheet siteId={siteId} page={card} isOurs language={card.reading!.language ?? language} />}
    </>
  );
}
