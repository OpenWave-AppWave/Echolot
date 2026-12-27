import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { Figure, FigureRow } from "@/components/figure";
import { Ledger } from "@/components/ledger";
import { LiveFilterForm } from "@/components/live-filter-form";
import { SectionTabs } from "@/components/section-tabs";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { evened } from "@/lib/text";
import { withoutQueryValues } from "@/platform/db/client";
import { FACT_TYPES, type FactType } from "@/platform/db/fact-types";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { asUnit, Conclusion, NumberLink, ShareBar, WhereFrom } from "@/platform/shell/calm";
import { Explain } from "@/platform/shell/explain";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { registerOf } from "../recognition/facts";
import { NextStep, type TaskStep } from "./next-step";
import { AddFact, FactActions, OwnerQuestions } from "./register-forms";
import { sitePage } from "./site-parts";

const PAGE = 25;
/** Rows of the sheet of a figure. */
const LISTED = 30;
const LISTS = ["decide", "all"] as const;
/** The address is typed by anybody: what it does not say well is as if it said nothing. `page` is the sheet of a page of the website, so the pages of this list are `part`. */
const SHOWN = z.object({
  list: z.enum(LISTS).optional().catch(undefined),
  type: z.enum(FACT_TYPES).optional().catch(undefined),
  part: z.coerce.number().int().min(1).catch(1),
  fact: z.uuid().optional().catch(undefined),
  add: z.literal("1").optional().catch(undefined),
  owner: z.literal("1").optional().catch(undefined),
  figure: z.literal("facts_confirmed").optional().catch(undefined),
});

/** Narrow: a row is one block, its parts under each other. The roles keep it a table for a screen reader. */
const cell = "h-auto min-w-0 align-top whitespace-normal [overflow-wrap:anywhere] @max-3xl:block @max-3xl:py-0.5";
const OPENS = "font-medium outline-offset-2 after:absolute after:inset-0";

type Fact = Awaited<ReturnType<typeof registerOf>>["facts"][number];
type Side = { factId: string | null; value: string; address: string | null; read: boolean };
const same = (one: string | null, other: string | null) => evened(one ?? "").toLowerCase() === evened(other ?? "").toLowerCase();
const nameOf = ({ subject, value }: Pick<Fact, "subject" | "value">) => [subject, value].filter(Boolean).join(": ");

/** The fact a side of a contradiction stands on. What several pages say is listed once, under the id of one of them. */
function factOf(facts: Fact[], subject: string | null, { factId, value, address }: Side) {
  if (!factId) return undefined;
  const told = facts.filter((one) => one.source === "site" && same(one.value, value) && address !== null && one.addresses.includes(address));
  return facts.find(({ id }) => id === factId) ?? told.find((one) => same(one.subject, subject)) ?? (told.length === 1 ? told[0] : undefined);
}

/** What the app knows about the firm: what waits for a person, every fact with its source, and what to ask the owner. */
export async function Register({ id, task, search }: { id: string; task: TaskStep; search: Record<string, string | string[] | undefined> }) {
  const { site, rows, words } = await sitePage(id);
  const { t, format } = words;
  const { facts, findings, questions, read, all } = await withoutQueryValues(registerOf(id));
  const shown = SHOWN.parse(search);
  const list = shown.list ?? (findings.length ? "decide" : "all");
  const type = list === "all" ? shown.type : undefined;
  const listed = type ? facts.filter((one) => one.type === type) : facts;
  const total = list === "decide" ? findings.length : listed.length;
  const parts = Math.max(1, Math.ceil(total / PAGE));
  const part = Math.min(shown.part, parts);
  const cut = <T,>(rows: T[]) => rows.slice((part - 1) * PAGE, part * PAGE);
  const [findingRows, factRows] = [list === "decide" ? cut(findings) : [], list === "all" ? cut(listed) : []];

  const address = (to: { list?: string; type?: FactType; part?: number; fact?: string; add?: string; owner?: string; page?: string; figure?: string }) => {
    const query = new URLSearchParams(Object.entries(to).flatMap(([name, value]) => (value && value !== 1 ? [[name, `${value}`]] : []))).toString();
    return `/sites/${id}/facts${query ? `?${query}` : ""}`;
  };
  const here = { list: shown.list, type, part };
  const back = address(here);
  const day = (at: Date, timeZone = site.timeZone) => format.dateTime(at, { dateStyle: "medium", timeZone });
  const pageName = (path: string) => (path === "/" ? t("audit.home") : path);
  /** The name of a page, which opens its sheet. The way back leads to the sheet it was opened from. */
  const pageLink = (path: string, from?: string) => <Link href={address({ ...here, fact: from, page: path })} scroll={false} className="relative z-1 underline underline-offset-4 [overflow-wrap:anywhere]">{pageName(path)}</Link>;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: site.timeZone });
  const givenBy = (one: Fact) => t(`register.sources.${one.source}`, { reference: one.reference ?? "", date: one.sourceDate ? day(new Date(one.sourceDate), "UTC") : "" });
  const verdict = (evidence: string) => t(evidence === "confirmed" ? "register.differs" : "register.toCheck");
  const titleOf = ({ code, details }: (typeof findings)[number]) => t(`register.codes.${code as "price_differs"}`, { subject: (details as { subject: string | null }).subject ?? "" });

  /** Where the keyboard goes when the row of the open sheet is settled. */
  const ids = (list === "decide" ? findingRows : factRows).map((one) => one.id);
  const at = ids.indexOf(shown.fact ?? "");
  const beside = at < 0 ? undefined : (ids[at + 1] ?? ids[at - 1]);
  const next = beside ? `read-${beside}` : "facts-list";

  /** Everything about one fact, with what a person can do about it. */
  const about = (one: Fact, factId = one.id, isAlone = true) => (
    <>
      {one.quote && !same(one.quote, one.value) && <blockquote className="text-sm [overflow-wrap:anywhere]">{t("register.quote", { quote: one.quote })}</blockquote>}
      <Facts
        items={[
          {
            key: "source",
            label: t("register.source"),
            value: (
              <>
                {one.addresses.length ? <ul className="grid gap-1">{one.addresses.map((path) => <li key={path}>{pageLink(path, shown.fact)}</li>)}</ul> : givenBy(one)}
                {one.source === "site" && <span className="block pt-1 text-xs text-muted-foreground">{t(one.inStructuredData === null ? "register.dataNotRead" : one.inStructuredData ? "register.dataToo" : "register.dataNot")}</span>}
              </>
            ),
          },
          { key: "state", label: t("register.state"), value: <><Badge variant={one.confirmedAt ? "success" : "neutral"}>{t(one.confirmedAt ? "register.confirmed" : "register.unconfirmed")}</Badge><span className="block pt-1 text-xs text-muted-foreground">{t("register.list.since", { when: day(one.since) })}</span></> },
        ]}
      />
      <FactActions siteId={id} factId={factId} name={nameOf(one)} confirmed={one.confirmedAt !== null} back={back} next={next} />
      <Explain label={isAlone ? t("register.list.correct") : t("register.list.correctFor", { name: nameOf(one) })}>
        <p>{t("register.list.correctHelp")}</p>
        <AddFact siteId={id} today={today} back={back} next={next} corrects={{ id: factId, type: one.type, subject: one.subject ?? "", value: one.value, source: one.source }} />
      </Explain>
    </>
  );

  const confirmed = facts.filter(({ confirmedAt }) => confirmedAt);
  const ofFacts = t("questions.basketTotal", { name: t("register.figure.all"), count: facts.length });
  /** When a fact was last added or confirmed: the count holds since then. */
  const changed = facts.length ? new Date(Math.max(...facts.flatMap(({ since, confirmedAt }) => [since.getTime(), confirmedAt?.getTime() ?? 0]))) : null;

  /** One sheet at a time: that of a page stands before the one it was opened from. */
  const sheet = (): ReactNode => {
    if (typeof search.page === "string") return null;
    if (shown.add) return <AddressSheet key="add" id="add" list="facts-list" name={t("register.add")} title={t("register.add")} about={t("register.addHelp")} back={back}><AddFact siteId={id} today={today} back={back} next="read-add" /></AddressSheet>;
    if (shown.owner) {
      const said = ({ state, values, more, missing }: (typeof questions)[number]) => {
        if (state === "ask") return [];
        if (state !== "answered") return [state === "not_found" ? t("owner.notFound", { count: all }) : t("owner.notChecked", { read, all })];
        return [t("owner.siteSays", { values: values.join("; ") }), more > 0 && t("owner.more", { count: more }), missing.length > 0 && t("owner.missing", { what: format.list(missing.map((one) => t(`register.types.${one}`))) })].filter((one) => one !== false);
      };
      const lines = questions.map((one, i) => [`${i + 1}. ${t(`owner.questions.${one.key}`)}`, ...said(one).map((line) => `   ${line}`)].join("\n"));
      return <AddressSheet key="owner" id="owner" list="facts-list" name={t("owner.title")} title={t("owner.title")} about={t("owner.help")} back={back}><OwnerQuestions text={`${t("owner.intro", { host: site.host })}\n\n${lines.join("\n")}`} /></AddressSheet>;
    }
    if (shown.figure)
      return (
        <FigureSheet metric="facts_confirmed" value={facts.length ? t("analysis.fraction", { hits: confirmed.length, of: facts.length }) : null} of={ofFacts} measured={changed ? day(changed) : null} back={back}>
          {confirmed.length ? <Ledger rows={confirmed.slice(0, LISTED).map((one) => ({ key: one.id, label: <Link href={address({ ...here, fact: one.id })} scroll={false} className="underline underline-offset-4 [overflow-wrap:anywhere]">{nameOf(one)}</Link>, value: day(one.confirmedAt!) }))} /> : <p className="text-sm text-text-secondary">{t("audit.nothing")}</p>}
          {confirmed.length > LISTED && <p className="text-sm text-text-secondary">{t("figure.shown", { shown: LISTED, total: confirmed.length })}</p>}
        </FigureSheet>
      );
    const fact = facts.find((one) => one.id === shown.fact);
    if (fact) return <AddressSheet key={fact.id} id={fact.id} list="facts-list" name={nameOf(fact)} title={nameOf(fact)} about={t(`register.types.${fact.type}`)} back={back}>{about(fact)}</AddressSheet>;
    const finding = findings.find((one) => one.id === shown.fact);
    if (!finding) return null;
    const { subject, sides } = finding.details as { subject: string | null; sides: Side[] };
    return (
      <AddressSheet key={finding.id} id={finding.id} list="facts-list" name={titleOf(finding)} title={titleOf(finding)} about={t("register.contradictionsHelp")} back={back}>
        <div><Badge variant={finding.evidence === "confirmed" ? "warning" : "neutral"}>{verdict(finding.evidence)}</Badge></div>
        {sides.map((side, i) => {
          const one = factOf(facts, subject, side);
          return (
            <section key={i} className="grid gap-4 border-t border-border pt-4">
              <h3 className="text-base font-medium [overflow-wrap:anywhere]">{side.value}{!side.read && <span className="text-sm font-normal text-text-secondary"> {t("register.notNow")}</span>}</h3>
              {one ? about(one, side.factId!, false) : <p className="text-sm">{side.address ? pageLink(side.address, finding.id) : t("register.inData")}</p>}
              {!one && side.factId && <FactActions siteId={id} factId={side.factId} name={side.value} confirmed={false} back={back} next={next} />}
            </section>
          );
        })}
      </AddressSheet>
    );
  };

  const fromSite = facts.filter(({ source }) => source === "site").length;
  /** While no page is read, also when every reading failed, nobody knows what does not agree. */
  const isRead = read > 0 || findings.length > 0;
  // Green only when every page was read: one that was not may still disagree.
  const isClear = facts.length > 0 && !findings.length && read > 0 && read === all;
  const conclusion = findings.length ? t("register.differ", { count: findings.length }) : !facts.length ? t("register.empty") : isRead ? t("register.list.clear") : t("register.list.unread", { count: facts.length });
  const opens = (label: string, value: number, to: (typeof LISTS)[number]) => <Link href={`${address({ list: to })}#facts-list`} aria-label={`${label}: ${format.number(value)}`} className="inline-block min-h-6 underline-offset-4 hover:underline focus-visible:underline">{format.number(value)}</Link>;
  const partlyRead = isRead && read < all && t("register.list.partly", { read, all });
  const hasState = confirmed.length > 0 && confirmed.length < facts.length;
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      <div className="grid gap-5">
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
          <div className="grid gap-2">
            <div className="flex items-baseline gap-3">
              {isClear && <span aria-hidden data-testid="facts-clear" className="size-2 shrink-0 -translate-y-1 bg-success" />}
              <Conclusion>{conclusion}</Conclusion>
            </div>
            {!facts.length && <p className="text-sm text-text-secondary">{t("register.emptyHelp")}</p>}
          </div>
          <p className="flex flex-wrap gap-2">
            <Link id="read-owner" href={address({ ...here, owner: "1" })} scroll={false} className={buttonVariants({ variant: "secondary" })}>{t("owner.title")}</Link>
            <Link id="read-add" href={address({ ...here, add: "1" })} scroll={false} className={buttonVariants({ variant: "secondary" })}>{t("register.add")}</Link>
          </p>
        </div>
        {(facts.length > 0 || findings.length > 0) && (
          <div className="grid gap-1.5" data-testid="facts-figures">
            <FigureRow primary>
              <Figure size="lg" label={t("register.figure.confirmed")} value={facts.length ? <NumberLink metric="facts_confirmed" href={address({ ...here, figure: "facts_confirmed" })} label={t("register.figure.confirmed")} value={t("analysis.fraction", { hits: confirmed.length, of: facts.length })}>{t.rich("overview.large.of", { hits: confirmed.length, of: facts.length, unit: asUnit })}</NumberLink> : null} note={facts.length ? undefined : t("audit.noData")} />
              <Figure size="lg" label={t("register.figure.differ")} value={isRead ? opens(t("register.figure.differ"), findings.length, "decide") : null} note={isRead ? undefined : t("audit.noData")} />
              <Figure size="lg" label={t("register.figure.all")} value={opens(t("register.figure.all"), facts.length, "all")} />
            </FigureRow>
            {/* Neutral: that nobody confirmed a fact does not make it wrong. */}
            <ShareBar value={confirmed.length} of={facts.length} />
            <p className="text-xs text-muted-foreground first-letter:uppercase">{facts.length > 0 && t("register.ofAll")}{facts.length > 0 && partlyRead && ". "}{partlyRead}</p>
          </div>
        )}
      </div>
      {(facts.length > 0 || findings.length > 0) && (
        <div id="facts-list" tabIndex={-1} role="region" aria-label={t("register.list.label")} className="grid min-w-0 scroll-mt-4 gap-4 focus-visible:outline-offset-4">
          <SectionTabs label={t("register.list.label")} current={address({ list })} tabs={LISTS.map((one) => ({ href: address({ list: one }), label: t(`register.list.${one}`), count: one === "all" ? facts.length : isRead ? findings.length : undefined }))} />
          {list === "all" && (
            <LiveFilterForm keep={["list"]} className="grid gap-1.5 sm:w-72">
              <Label htmlFor="type">{t("register.list.type")}</Label>
              <Select id="type" name="type" defaultValue={type ?? ""} markActive options={[{ value: "", label: t("register.list.allTypes", { count: facts.length }) }, ...FACT_TYPES.flatMap((value) => { const count = facts.filter((one) => one.type === value).length; return count || value === type ? [{ value, label: t("register.list.ofType", { type: t(`register.types.${value}`), count }) }] : []; })]} />
            </LiveFilterForm>
          )}
          {!total ? (
            <EmptyState compact title={t("register.list.empty")} />
          ) : list === "decide" ? (
            <Table role="table" className="@3xl:table-fixed" aria-label={t("register.list.label")} data-testid="contradictions">
              <TableHeader className="@max-3xl:hidden">
                <TableRow>
                  <TableHead className="w-1/3">{t("register.fact")}</TableHead>
                  <TableHead>{t("register.versions")}</TableHead>
                  <TableHead className="w-32 text-right">{t("register.decision")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody role="rowgroup" className="@max-3xl:block">
                {findingRows.map((one) => (
                  <TableRow key={one.id} role="row" className="relative @max-3xl:grid @max-3xl:py-1.5">
                    <TableCell role="cell" className={cn(cell, "py-3")}>
                      <span className="block font-medium">{titleOf(one)}</span>
                      <span className="text-xs text-muted-foreground">{verdict(one.evidence)}</span>
                    </TableCell>
                    <TableCell role="cell" className={cn(cell, "py-3")}>
                      <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                        {(one.details as { sides: Side[] }).sides.map(({ value, address: path, read: seen }, i) => (
                          <li key={i} className="min-w-0">
                            <span className="block">{value}</span>
                            <span className="text-xs text-muted-foreground">{path ? pageLink(path) : t("register.inData")}{!seen && ` ${t("register.notNow")}`}</span>
                          </li>
                        ))}
                      </ul>
                    </TableCell>
                    <TableCell role="cell" className={cn(cell, "py-3 @3xl:text-right")}>
                      <Link id={`read-${one.id}`} href={address({ ...here, fact: one.id })} scroll={false} aria-label={t("register.chooseOf", { name: titleOf(one) })} className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "after:absolute after:inset-0")}>{t("register.choose")}</Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <Table role="table" className="@3xl:table-fixed" aria-label={t("register.list.label")}>
              <TableHeader className="@max-3xl:hidden">
                <TableRow>
                  <TableHead className="w-44">{t("register.form.type")}</TableHead>
                  <TableHead>{t("register.fact")}</TableHead>
                  <TableHead className="w-72">{t("register.source")}</TableHead>
                  {hasState && <TableHead className="w-36">{t("register.state")}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody role="rowgroup" className="@max-3xl:block">
                {factRows.map((one) => (
                  <TableRow key={one.id} role="row" className="relative @max-3xl:grid @max-3xl:py-1.5">
                    <TableCell role="cell" className={cn(cell, "text-muted-foreground")}>{t(`register.types.${one.type}`)}</TableCell>
                    <TableCell role="cell" className={cell}>
                      <Link id={`read-${one.id}`} href={address({ ...here, fact: one.id })} scroll={false} className={OPENS}><span className="line-clamp-2">{nameOf(one)}</span></Link>
                    </TableCell>
                    <TableCell role="cell" className={cn(cell, "text-text-secondary")}>{one.addresses.length ? `${pageName(one.addresses[0])}${one.addresses.length > 1 ? ` ${t("register.list.morePages", { count: one.addresses.length - 1 })}` : ""}` : givenBy(one)}</TableCell>
                    {hasState && <TableCell role="cell" className={cn(cell, "text-muted-foreground @max-3xl:hidden")}>{t(one.confirmedAt ? "register.confirmed" : "register.unconfirmed")}</TableCell>}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {parts > 1 && (
            <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 text-sm">
              {part > 1 && <Link href={address({ ...here, list, part: part - 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.previous")}</Link>}
              <span>{t("costs.pageOf", { page: part, pages: parts })}</span>
              {part < parts && <Link href={address({ ...here, list, part: part + 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.next")}</Link>}
            </nav>
          )}
        </div>
      )}
      <NextStep site={site} rows={rows} words={words} task={task} quiet />
      {facts.length > 0 && (
        <WhereFrom>
          {isRead && !partlyRead && <p>{t("register.list.partly", { read, all })}</p>}
          <Facts
            items={[
              { key: "confirmed", label: t("metrics.facts_confirmed.name"), value: t("metrics.facts_confirmed.what"), wide: true },
              { key: "differ", label: t("metrics.contradictions.name"), value: t("metrics.contradictions.what"), wide: true },
              { key: "site", label: t("register.list.site"), value: t("analysis.fraction", { hits: fromSite, of: facts.length }) },
              { key: "given", label: t("register.list.given"), value: t("analysis.fraction", { hits: facts.length - fromSite, of: facts.length }) },
            ]}
          />
        </WhereFrom>
      )}
      {sheet()}
    </div>
  );
}
