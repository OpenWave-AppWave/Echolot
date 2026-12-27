import { cn } from "cn";
import Link from "next/link";
import { z } from "zod";
import { SectionTabs } from "@/components/section-tabs";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { code } from "@/platform/db/question-kinds";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Conclusion } from "@/platform/shell/calm";
import type { AnswerNow } from "../analysis/judged";
import type { Claim } from "../analysis/page";
import type { Shown, T } from "./analysis";
import { isBroad } from "./answer-funnel";
import { Decide } from "./corrections";
import { FactBar } from "./fact-bar";
import { FigureTable, HeldAgainst } from "./figure-table";
import { isOpenWrong } from "./now";
import { DecidedBy, Said, VerdictBadge, Why } from "./reading";
import { Counted } from "./recommended";

/** Rows on the page at once. */
export const ROWS = 25;
const LIST = "claims-list";

/** What each tab holds. The first is what the menu counts. */
const TABS = {
  decide: isOpenWrong,
  open: ({ verdict }) => !verdict,
  correct: ({ verdict }) => verdict === "correct",
  all: () => true,
} satisfies Record<string, (claim: Claim) => boolean>;
const NAMES = Object.keys(TABS) as (keyof typeof TABS)[];

/** The tab and the page of the claims, the one that is open, and how many times more names were asked for below them. `names`: that part is open. `figure`: what the conclusion is counted from. */
export const SAID = z.object({
  verdict: z.enum(NAMES).optional().catch(undefined),
  claims: z.coerce.number().int().min(1).catch(1),
  claim: z.string().regex(/^[0-9a-f-]{36}\.\d{1,4}$/).optional().catch(undefined),
  show: z.coerce.number().int().min(1).max(40).catch(1),
  names: z.literal("1").optional().catch(undefined),
  figure: z.literal("facts_correct").optional().catch(undefined),
});
/** Each of the two lists keeps the place of the other. */
export function saidPath(siteId: string, at: Partial<z.infer<typeof SAID>>) {
  const query = new URLSearchParams(Object.entries(at).flatMap(([key, value]) => (value && value !== 1 ? [[key, `${value}`]] : []))).toString();
  return `/sites/${siteId}/ai/said${query && `?${query}`}`;
}

/** An answer that holds the firm's name, or that somebody took for one that does. */
export const holdsName = ({ outcome, isUs }: AnswerNow) => outcome.matches.length > 0 || isUs !== null || outcome.standing === "collision";

/** The address of a claim: the first statement in it, by its place in its answer. It stays the same when a person judges it. */
const addressOf = ({ in: [{ answerId, key }] }: Claim, answers: AnswerNow[]) => `${answerId}.${answers.find(({ id }) => id === answerId)!.statements.findIndex((one) => one.key === key)}`;
export function claimAt(address: string, claims: Claim[], answers: AnswerNow[]) {
  const [id, at] = address.split(".");
  const key = answers.find((one) => one.id === id)?.statements[Number(at)]?.key;
  return claims.find((one) => one.in.some((said) => said.answerId === id && said.key === key));
}

/** What the claim is about: the service in the register, or the kind of the fact. */
function subjectOf({ type, known, priceOf }: Claim, t: T) {
  if (priceOf && priceOf !== "firm") return t(`analysis.choices.${priceOf}`);
  return known?.subject ?? (type === "rating" || type === "reviews" ? t(`analysis.kinds.${type}`) : t(`register.types.${type}`));
}
const answersOf = (claim: Claim) => new Set(claim.in.map(({ answerId }) => answerId));

/** Which part of the bar each verdict belongs to: every statement is in one of them, so that they add up to all. */
const PART = { correct: "right", stale: "wrong", invented: "wrong", incomplete: "part", collision: "other" } as const;
export function partsOfClaims(claims: Pick<Claim, "verdict">[]) {
  const counts = { right: 0, wrong: 0, part: 0, other: 0, open: 0 };
  for (const { verdict } of claims) counts[verdict ? PART[verdict] : "open"] += 1;
  return counts;
}

/** The sentence of the page, and whether the bar under it may say the same in colour. */
function conclusionOf(claims: Claim[], answers: AnswerNow[], phase: Shown["phase"], t: T): { says: string; parts: ReturnType<typeof partsOfClaims> | null } {
  if (phase) return { says: t(`score.conclusion.${phase}`), parts: null };
  if (!claims.length) return { says: t("analysis.noClaims"), parts: null };
  const parts = partsOfClaims(claims);
  const of = parts.right + parts.wrong + parts.part;
  if (!of) return { says: t(parts.other ? "analysis.claim.unclear" : "analysis.claim.unknown"), parts };
  // Compared, but only in answers that may speak of another firm.
  const compared = new Set(claims.flatMap((one) => (one.verdict && one.verdict !== "collision" ? one.in.map(({ answerId }) => answerId) : [])));
  const ours = answers.filter(({ id, outcome }) => outcome.standing === "ours" && compared.has(id));
  if (!ours.length) return { says: t("analysis.claim.unclear"), parts: null };
  // One question or one assistant denies nothing.
  if (!parts.right && !isBroad(ours)) return { says: t("analysis.said.few", { of }), parts: null };
  return { says: parts.right ? t("analysis.said.said", { right: parts.right, all: claims.length }) : t("analysis.said.never", { of }), parts };
}

/** Narrow: a row is one block, its parts under each other. The roles keep it a table for a screen reader. */
export const STACKED = "@max-3xl:block @max-3xl:h-auto @max-3xl:min-w-0 @max-3xl:px-0 @max-3xl:py-0 @max-3xl:text-left @max-3xl:whitespace-normal";

/** What the assistants say of the firm beside the register: how much of it agrees, and what waits for a person. */
export function Claims({ data, id: siteId, search, phase, under, next, measuredAt, language, timeZone, t, format }: Shown) {
  const { claims, report: { answers } } = data;
  const { figure, ...at } = SAID.parse(search);
  const { verdict, claims: asked, claim, show, names } = at;
  const waits = claims.filter(TABS.decide).length;
  const tab = verdict ?? (waits ? "decide" : "all");
  const rows = claims.filter(TABS[tab]);
  const pages = Math.max(1, Math.ceil(rows.length / ROWS));
  const page = Math.min(asked, pages);
  const to = (of: keyof typeof TABS) => saidPath(siteId, { verdict: of, show, names });
  const opened = claim && claimAt(claim, claims, answers);
  const { says, parts } = conclusionOf(claims, answers, phase, t);
  const unplaced = answers.filter((one) => holdsName(one) && one.outcome.standing === "uncertain").length;
  const isCalm = !waits && (tab === "decide" || !verdict);
  return (
    <section className="grid min-w-0 grid-cols-1 gap-10">
      <div className="grid gap-3">
        <Conclusion>{says}</Conclusion>
        {under}
        {parts && <div className="pt-2"><FactBar {...parts} /></div>}
      </div>
      {claims.length > 0 && (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <SectionTabs label={t("analysis.claim.label")} current={to(tab)} tabs={NAMES.map((of) => ({ href: to(of), label: t(`analysis.claim.tabs.${of}`), count: claims.filter(TABS[of]).length }))} />
          <div id={LIST} tabIndex={-1} className="min-w-0">
            {isCalm ? <p className="py-3 text-sm text-text-secondary">{t("changes.nothingOpen")}</p> : !rows.length && <p className="py-3 text-sm text-text-secondary">{t("analysis.claim.empty")}</p>}
            {rows.length > 0 && (
              <Table role="table" aria-label={t("analysis.claim.label")} data-testid="claims">
                <TableHeader role="rowgroup" className="@max-3xl:hidden">
                  <TableRow role="row">
                    <TableHead role="columnheader" scope="col" className="w-1/2">{t("analysis.said.columns.claim")}</TableHead>
                    <TableHead role="columnheader" scope="col" className="text-right">{t("analysis.said.columns.answers")}</TableHead>
                    <TableHead role="columnheader" scope="col" className="min-w-44">{t("analysis.said.columns.ours")}</TableHead>
                    <TableHead role="columnheader" scope="col">{t("analysis.claim.label")}</TableHead>
                    <TableHead role="columnheader" scope="col"><span className="sr-only">{t("analysis.claim.settle")}</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody role="rowgroup" className="@max-3xl:block">
                  {rows.slice((page - 1) * ROWS, page * ROWS).map((one) => {
                    const [address, about] = [addressOf(one, answers), `${subjectOf(one, t)}: ${one.value}`];
                    const isOpen = !one.decided && one.verdict !== "correct";
                    // Without a verdict nothing is known of the register's side, which is not "none".
                    const ours = one.known?.value ?? (one.verdict === "invented" ? t("analysis.claim.oursNone") : null);
                    return (
                      <TableRow key={address} role="row" className="@max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:gap-x-4 @max-3xl:gap-y-1 @max-3xl:py-3">
                        <TableHead role="rowheader" scope="row" className={cn(STACKED, "h-auto py-2 text-sm whitespace-normal text-foreground [overflow-wrap:anywhere] @max-3xl:col-span-2")}>
                          <span lang={language}>{one.value}</span>
                          <span className="block text-xs font-normal text-muted-foreground first-letter:uppercase @3xl:ml-3 @3xl:inline-block">{subjectOf(one, t)}</span>
                        </TableHead>
                        <TableCell role="cell" className={cn(STACKED, "h-auto text-right @max-3xl:col-span-2")}><span className="text-muted-foreground @3xl:hidden">{t("analysis.said.columns.answers")}: </span>{format.number(answersOf(one).size)}</TableCell>
                        <TableCell role="cell" className={cn(STACKED, "h-auto whitespace-normal [overflow-wrap:anywhere] @max-3xl:col-span-2", !ours && "@max-3xl:hidden")}>
                          <span className="text-muted-foreground @3xl:hidden">{t("analysis.said.columns.ours")}: </span>
                          {ours ? <span lang={one.known ? language : undefined}>{ours}</span> : <><span aria-hidden className="text-muted-foreground">—</span><span className="sr-only">{t("audit.noData")}</span></>}
                        </TableCell>
                        <TableCell role="cell" className={cn(STACKED, "h-auto")}><VerdictBadge verdict={one.verdict} unchecked={one.unchecked} /></TableCell>
                        <TableCell role="cell" className={cn(STACKED, "h-auto")}><Link id={`read-${address}`} href={saidPath(siteId, { ...at, claim: address })} scroll={false} aria-label={t(isOpen ? "analysis.claim.settleOf" : "analysis.changeOf", { about })} className={buttonVariants({ variant: "ghost", size: "sm" })}>{t(isOpen ? "analysis.claim.settle" : "analysis.change")}</Link></TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
          <Pages page={page} pages={pages} to={(number) => saidPath(siteId, { verdict, claims: number, show, names })} t={t} />
        </div>
      )}
      {next}
      {unplaced > 0 && <Link href={`${saidPath(siteId, { verdict, claims: page, show, names: "1" })}#names`} className="justify-self-start text-sm underline underline-offset-4">{t("analysis.claim.unplaced", { count: unplaced })}</Link>}
      {figure && <Counted name={figure} data={data} siteId={siteId} back={saidPath(siteId, { ...at, claim: undefined })} measured={measuredAt} language={language} t={t} format={format} />}
      {opened && !figure && (
        <AddressSheet key={claim} id={claim} list={LIST} name={opened.value} title={<span lang={language}>{opened.value}</span>} about={t("analysis.claim.inAnswers", { count: answersOf(opened).size })} back={saidPath(siteId, { ...at, claim: undefined })}>
          {/* The one row of its list: a change of its buttons leaves the keyboard here. */}
          <div>
            <div data-row tabIndex={-1} className="grid gap-3 text-sm">
              <Said one={opened} language={language} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><VerdictBadge verdict={opened.verdict} unchecked={opened.unchecked} /><DecidedBy decided={opened.decided} timeZone={timeZone} /></div>
              <Why verdict={opened.verdict} unchecked={opened.unchecked} />
              <Decide siteId={siteId} statements={opened.in} about={opened.value} verdict={opened.verdict} isPrice={opened.type === "price"} decided={!!opened.decided} />
            </div>
          </div>
          <SaidIn answers={answers.filter(({ id }) => answersOf(opened).has(id))} siteId={siteId} t={t} />
        </AddressSheet>
      )}
    </section>
  );
}

const FACTS = ["facts_correct"] as const;
/** What explains the numbers of this view: every statement counts once here, and in the older figure once for every answer. */
export function ClaimNotes({ data, id, search, against, t }: Shown) {
  return (
    <>
      <p>{t("metrics.claims_correct.what")}</p>
      <FigureTable data={data} names={[...FACTS]} against={against} hrefOf={() => saidPath(id, { ...SAID.parse(search), claim: undefined, figure: "facts_correct" })} />
      <HeldAgainst against={against} names={[...FACTS]} />
    </>
  );
}

/** The answers that say it, by assistant. Each opens as it was stored. */
function SaidIn({ answers, siteId, t }: { answers: AnswerNow[]; siteId: string; t: T }) {
  return (
    <section className="grid gap-2 text-sm">
      <h3 className="font-medium">{t("analysis.claim.answers")}</h3>
      <ul className="grid">
        {[...Map.groupBy(answers, ({ platform }) => platform)].map(([platform, of]) => (
          <li key={platform} className="flex flex-wrap gap-x-3 gap-y-1 border-b border-border py-2">
            <span>{t(`answers.platform.${platform}`)}</span>
            {of.map((one) => <Link key={one.id} href={`/sites/${siteId}/ai/answers?answer=${one.id}`} className="underline underline-offset-4">{code(one.position)}, {t("analysis.answerNumber", { number: one.repetition })}</Link>)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The way through a list that is longer than one page. */
export function Pages({ page, pages, to, t }: { page: number; pages: number; to: (page: number) => string; t: T }) {
  if (pages < 2) return null;
  return (
    <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 pt-2 text-sm">
      {page > 1 && <Link href={to(page - 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.previous")}</Link>}
      <span>{t("costs.pageOf", { page, pages })}</span>
      {page < pages && <Link href={to(page + 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.next")}</Link>}
    </nav>
  );
}
