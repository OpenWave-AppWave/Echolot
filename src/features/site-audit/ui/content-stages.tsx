import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { CITATION_CODES, CONTENT_SETTLED_BY, UNDERSTANDING_CODES } from "../codes";
import { isRead, sellingPages } from "../content/checks";
import { MEASURED_OFFERS } from "../content/limits";
import type { CitedPage, ContentPage } from "../content/material";
import { contentNow } from "../content/stage";
import type { Joined } from "../content/steps";
import { CardSheet } from "./card-sheet";
import { CheckSheet } from "./check-sheet";
import { Comparison, Crawl, Pictures, Questions } from "./content-tables";
import { type AnyCheck, Checks, NotChecked, nothingOf, type T, Verdict } from "./stage-parts";

export type ContentNow = NonNullable<Awaited<ReturnType<typeof contentNow>>>;

/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ check: z.enum([...UNDERSTANDING_CODES, ...CITATION_CODES]).optional().catch(undefined), card: z.string().max(2048).optional().catch(undefined), all: z.enum(["understanding", "citation", "questions"]).optional().catch(undefined) });
const CARDS = "audit-cards";

/** Stages 4 and 5: whether a passage of a page can be cut out and cited, and whether there is a reason to cite it. */
export async function ContentStages({ id, joined, search }: { id: string; joined: Joined; search: Record<string, string | string[] | undefined> }) {
  const shown = SHOWN.parse(search);
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(contentNow(id, joined))]);
  // Another stage says that nothing was measured yet.
  if (!now) return null;
  const { run, content, understanding, citation, proofs, firms, about: { timeZone, language } } = now;
  const address = (to: Record<string, string>) => {
    const query = new URLSearchParams([...(shown.all ? [["all", shown.all]] : []), ...Object.entries(to)]).toString();
    return `/sites/${id}${query ? `?${query}` : ""}`;
  };
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeStyle: "short", timeZone });
  const measured = t("audit.measured", { when: day(run.createdAt), run: t(`runs.kinds.${run.kind}`) });
  const nameOf = (code: AnyCheck["code"] | null) => (code ? t(`audit.checks.${code}.name`) : "");
  const titleOf = (one: AnyCheck) => {
    const nothing = nothingOf(one);
    return nothing ? t(`audit.checks.${nothing}.none`) : nameOf(one.code);
  };
  const check = [...understanding.checks, ...citation.checks].find(({ code }) => code === shown.check);
  const pageOf = (path: string) => content.pages.find((one) => one.address === path);
  const pageName = ({ kind, address: path }: Pick<ContentPage, "kind" | "address">) => (kind === "home" ? t("audit.home") : path);
  const linkOf = (path: string) => {
    const page = pageOf(path);
    return page?.reading ? { href: address({ card: path }), name: pageName(page) } : null;
  };
  const firm = content.firms.find(({ url, reading }) => url === shown.card && reading);
  const page = shown.card ? pageOf(shown.card) : undefined;
  const open = firm ?? (page?.reading ? page : undefined);
  const list = check && understanding.checks.some(({ code }) => code === check.code) ? "understanding-checks" : "citation-checks";
  const missing = () => "";
  return (
    <>
      <div className="grid min-w-0 gap-10" data-testid="understanding-stage">
        <Panel variant="plain" title={t("audit.understanding.title")} description={measured}>
          <div className="grid max-w-2xl justify-items-start gap-2 text-sm">
            <Verdict verdict={understanding.verdict} lead={{ works: t("audit.understanding.lead.works"), partial: t("audit.understanding.lead.partial", { first: nameOf(understanding.first) }), gap: t("audit.understanding.lead.gap"), needs_access: "", none: t("audit.lead.none") }} testId="understanding-verdict" t={t} />
          </div>
        </Panel>
        <Cards now={now} link={(path) => address({ card: path })} nameOf={pageName} t={t} />
        <Pictures siteId={id} pictures={content.pictures} nameOf={(path) => (pageOf(path) ? pageName(pageOf(path)!) : path)} t={t} />
        <Crawl content={content} timeZone={timeZone} t={t} format={format} />
        <Checks checks={understanding.checks} id={id} list="understanding-checks" stage={t("audit.understanding.title")} all="understanding" isAll={shown.all === "understanding"} address={address} verdict={understanding.verdict} help={t("audit.outsideHelp")} t={t} />
        <NotChecked checks={understanding.checks} address={address} always={(["tab", "focus", "scroll", "other_pages", "descriptions", ...(sellingPages(now.content).length > MEASURED_OFFERS ? (["other_offers"] as const) : [])] as const).map((key) => t(`audit.understanding.always.${key}`))} missing={missing} testId="understanding-not-checked" t={t} />
      </div>
      <div className="grid min-w-0 gap-10" data-testid="citation-stage">
        <Panel variant="plain" title={t("audit.citation.title")} description={measured}>
          <div className="grid max-w-2xl justify-items-start gap-2 text-sm">
            <Verdict verdict={citation.verdict} lead={{ works: t("audit.citation.lead.works"), partial: t("audit.citation.lead.partial", { first: nameOf(citation.first) }), gap: t("audit.citation.lead.gap"), needs_access: "", none: t("audit.lead.none") }} testId="citation-verdict" t={t} />
          </div>
        </Panel>
        <Comparison now={now} nameOf={pageName} link={(path) => address({ card: path })} t={t} format={format} />
        <Questions topics={content.topics} pages={content.pages.filter(isRead).length} isAll={shown.all === "questions"} siteId={id} link={linkOf} language={language} t={t} />
        <Checks checks={citation.checks} id={id} list="citation-checks" stage={t("audit.citation.title")} all="citation" isAll={shown.all === "citation"} address={address} verdict={citation.verdict} help={t("audit.outsideHelp")} t={t} />
        <NotChecked checks={citation.checks} address={address} always={(["firms", "pages"] as const).map((key) => t(`audit.citation.always.${key}`))} missing={missing} testId="citation-not-checked" t={t} />
      </div>
      {check && (
        <AddressSheet key={check.code} id={check.code} list={list} name={titleOf(check)} title={titleOf(check)} about={t(`audit.strength.${check.strength}`)} back={address({})}>
          <CheckSheet check={check} proof={check.rawId ? (proofs.get(check.rawId) ?? null) : null} missing="" settledBy={t(`audit.settledBy.${CONTENT_SETTLED_BY[check.code as "card_low"] ?? "another_measurement"}`)} link={linkOf} timeZone={timeZone} language={language} />
        </AddressSheet>
      )}
      {!check && open && (
        <AddressSheet key={shown.card} id={`card-${shown.card}`} list={CARDS} name={t("audit.card.of", { page: shown.card! })} title={firm ? (firms.get(firm.firmId) ?? firm.url) : pageName(open as ContentPage)} about={t(firm ? "audit.card.aboutFirm" : "audit.card.about", { when: day(run.createdAt) })} back={address({})}>
          <CardSheet siteId={id} page={open} isOurs={!firm} language={open.reading!.language ?? (firm ? null : language)} />
        </AddressSheet>
      )}
    </>
  );
}

/** What stands in place of points: why there are none. */
export const whyNone = ({ reading, problem, status }: Pick<ContentPage | CitedPage, "reading" | "problem" | "status">, t: T) => (reading ? t("audit.card.noText") : problem === "robots_refused" ? t("audit.card.robots") : status && status !== 200 ? t("audit.answeredWith", { status: `${status}` }) : t("audit.noData"));

function Cards({ now: { content }, link, nameOf, t }: { now: ContentNow; link: (address: string) => string; nameOf: (page: ContentPage) => string; t: T }) {
  // One count is said for all pages only when it is the same for all.
  const counts = [...new Set(content.pages.flatMap(({ lighthouse }) => lighthouse?.times ?? []))];
  const times = counts.length === 1 ? counts[0] : 0;
  const points = (value: number | null | undefined) => (value == null ? t("audit.noData") : t("audit.card.points", { points: value, all: 100 }));
  return (
    <Panel variant="plain" headingLevel={3} title={<span id={CARDS} tabIndex={-1}>{t("audit.card.title")}</span>} description={<>{t("audit.card.help")}{times ? ` ${t("audit.card.times", { count: times })}` : ""}<span className="@xl:hidden"> {t("audit.card.narrow")}</span></>}>
      <Table aria-label={t("audit.card.title")}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{t("audit.page")}</TableHead>
            <TableHead scope="col" className="whitespace-normal">{t("metrics.card_points.name")}</TableHead>
            <TableHead scope="col" className="hidden whitespace-normal @xl:table-cell">{t("metrics.page_accessibility.name")}</TableHead>
            <TableHead scope="col" className="hidden whitespace-normal @xl:table-cell">{t("metrics.page_performance.name")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {content.pages.map((page) => (
            <TableRow key={page.address}>
              <TableCell className="min-w-32 whitespace-normal">
                {page.reading ? <Link id={`read-card-${page.address}`} href={link(page.address)} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]">{nameOf(page)}</Link> : <span className="[overflow-wrap:anywhere]">{nameOf(page)}</span>}
              </TableCell>
              <TableCell className="whitespace-normal">
                {page.card ? (
                  <>
                    {t("audit.card.points", { points: page.card.card.points, all: page.card.card.judged * 2 })}
                    <span className="block text-xs text-muted-foreground">{t("audit.card.judged", { count: page.card.card.judged, all: 12 })}</span>
                  </>
                ) : whyNone(page, t)}
              </TableCell>
              <TableCell className="hidden @xl:table-cell">{points(page.lighthouse?.accessibility)}</TableCell>
              <TableCell className="hidden @xl:table-cell">
                {points(page.lighthouse?.performance)}
                {!times && page.lighthouse && <span className="block text-xs text-muted-foreground">{t("audit.card.measured", { count: page.lighthouse.times })}</span>}
                {page.lighthouse?.spread && <span className="block text-xs text-muted-foreground">{t("audit.card.spread", { low: page.lighthouse.spread[0], high: page.lighthouse.spread[1] })}</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}
