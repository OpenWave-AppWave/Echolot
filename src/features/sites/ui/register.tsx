import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { Figure, FigureRow } from "@/components/figure";
import { Gauge } from "@/components/gauge";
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
import { Explain } from "@/platform/shell/explain";
import { registerOf } from "../recognition/facts";
import { NextStep, type TaskStep } from "./next-step";
import { AddFact, FactActions, OwnerQuestions } from "./register-forms";
import { sitePage } from "./site-parts";

const PAGE = 25;
const LISTS = ["decide", "all"] as const;
/** The address is typed by anybody: what it does not say well is as if it said nothing. `page` is the sheet of a page of the website, so the pages of this list are `part`. */
const SHOWN = z.object({
  list: z.enum(LISTS).optional().catch(undefined),
  type: z.enum(FACT_TYPES).optional().catch(undefined),
  part: z.coerce.number().int().min(1).catch(1),
  fact: z.uuid().optional().catch(undefined),
  add: z.literal("1").optional().catch(undefined),
  owner: z.literal("1").optional().catch(undefined),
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

  const address = (to: { list?: string; type?: FactType; part?: number; fact?: string; add?: string; owner?: string; page?: string }) => {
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
  const verdict = (evidence: string) => <Badge variant={evidence === "confirmed" ? "warning" : "neutral"}>{t(evidence === "confirmed" ? "register.differs" : "register.toCheck")}</Badge>;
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
    const fact = facts.find((one) => one.id === shown.fact);
    if (fact) return <AddressSheet key={fact.id} id={fact.id} list="facts-list" name={nameOf(fact)} title={nameOf(fact)} about={t(`register.types.${fact.type}`)} back={back}>{about(fact)}</AddressSheet>;
    const finding = findings.find((one) => one.id === shown.fact);
    if (!finding) return null;
    const { subject, sides } = finding.details as { subject: string | null; sides: Side[] };
    return (
      <AddressSheet key={finding.id} id={finding.id} list="facts-list" name={titleOf(finding)} title={titleOf(finding)} about={t("register.contradictionsHelp")} back={back}>
        <div>{verdict(finding.evidence)}</div>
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
  const conclusion = findings.length ? t("register.list.waiting", { count: findings.length }) : !facts.length ? t("register.empty") : t(isRead ? "register.list.clear" : "register.list.unread", { count: facts.length });
  const share = (label: string, value: number) => <Figure label={label} value={t("analysis.fraction", { hits: value, of: facts.length })} note={<Gauge value={value} of={facts.length} />} />;
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      <NextStep site={site} rows={rows} words={words} task={task} quiet />
      <div className="grid gap-2">
        <h2 className="max-w-4xl text-2xl font-medium text-balance" data-testid="conclusion">{conclusion}</h2>
        {isRead && read < all && <p className="text-sm text-text-secondary">{t("register.list.partly", { read, all })}</p>}
        {!facts.length && <p className="text-sm text-text-secondary">{t("register.emptyHelp")}</p>}
        <p className="-ml-2 flex flex-wrap gap-2">
          <Link id="read-add" href={address({ ...here, add: "1" })} scroll={false} className={buttonVariants({ size: "sm", variant: "ghost" })}>{t("register.add")}</Link>
          <Link id="read-owner" href={address({ ...here, owner: "1" })} scroll={false} className={buttonVariants({ size: "sm", variant: "ghost" })}>{t("owner.title")}</Link>
        </p>
      </div>
      {(facts.length > 0 || findings.length > 0) && (
        <>
          <FigureRow primary>
            <Figure label={t("register.list.decide")} value={isRead ? format.number(findings.length) : null} note={isRead ? undefined : t("audit.noData")} />
            {share(t("register.list.site"), fromSite)}
            {share(t("register.list.given"), facts.length - fromSite)}
          </FigureRow>
          <div id="facts-list" tabIndex={-1} role="region" aria-label={t("register.list.label")} className="grid min-w-0 gap-4 focus-visible:outline-offset-4">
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
              <ul className="-mx-2 grid" data-testid="contradictions">
                {findingRows.map((one) => (
                  <li key={one.id} className="relative grid min-w-0 gap-x-4 gap-y-1.5 border-b border-border px-2 py-3 text-sm [overflow-wrap:anywhere] hover:bg-accent lg:grid-cols-[8rem_minmax(0,2fr)_minmax(0,3fr)]">
                    <span>{verdict(one.evidence)}</span>
                    <Link id={`read-${one.id}`} href={address({ ...here, fact: one.id })} scroll={false} className={OPENS}>{titleOf(one)}</Link>
                    <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                      {(one.details as { sides: Side[] }).sides.map(({ value, address: path, read: seen }, i) => (
                        <li key={i} className="min-w-0">
                          <span className="block">{value}</span>
                          <span className="text-xs text-muted-foreground">{path ? pageLink(path) : t("register.inData")}{!seen && ` ${t("register.notNow")}`}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : (
              <Table role="table" className="@3xl:table-fixed" aria-label={t("register.list.label")}>
                <TableHeader className="@max-3xl:hidden">
                  <TableRow>
                    <TableHead className="w-44">{t("register.form.type")}</TableHead>
                    <TableHead>{t("register.fact")}</TableHead>
                    <TableHead className="w-72">{t("register.source")}</TableHead>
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
        </>
      )}
      {sheet()}
    </div>
  );
}
