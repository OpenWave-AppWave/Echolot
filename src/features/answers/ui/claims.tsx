import Link from "next/link";
import { z } from "zod";
import { Gauge } from "@/components/gauge";
import { SectionTabs } from "@/components/section-tabs";
import { buttonVariants } from "@/components/ui/button";
import { code } from "@/platform/db/question-kinds";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { FigureLink } from "@/platform/shell/figure-sheet";
import type { AnswerNow } from "../analysis/judged";
import type { Claim } from "../analysis/page";
import type { Shown, T } from "./analysis";
import { Decide } from "./corrections";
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

/** What the assistants say of the firm beside the register: how much of it agrees, and what waits for a person. */
export function Claims({ data, id: siteId, search, phase, measuredAt, language, timeZone, t, format }: Shown) {
  const { claims, figures, report: { answers } } = data;
  const { figure, ...at } = SAID.parse(search);
  const { verdict, claims: asked, claim, show, names } = at;
  const waits = claims.filter(TABS.decide).length;
  const tab = verdict ?? (waits ? "decide" : "all");
  const rows = claims.filter(TABS[tab]);
  const pages = Math.max(1, Math.ceil(rows.length / ROWS));
  const page = Math.min(asked, pages);
  const to = (of: keyof typeof TABS) => saidPath(siteId, { verdict: of, show, names });
  const opened = claim && claimAt(claim, claims, answers);
  const correct = figures.find(({ name }) => name === "facts_correct");
  // The two are never added up. What the models remember speaks only when no answer with a web search does.
  const isMemory = correct?.searched.state !== "known" && correct?.memory.state === "known";
  const value = isMemory ? correct.memory : correct?.searched;
  const known = !phase && value?.state === "known" && value.fraction;
  const says = phase ? t(`score.conclusion.${phase}`) : !claims.length ? t("analysis.noClaims") : known ? t(known.hits ? "analysis.claim.known" : "analysis.claim.never", known) : t(claims.some((one) => one.verdict) ? "analysis.claim.unclear" : "analysis.claim.unknown");
  const unplaced = answers.filter((one) => holdsName(one) && one.outcome.standing === "uncertain").length;
  const lang = (words: React.ReactNode) => <span lang={language} className="font-medium text-foreground">{words}</span>;
  return (
    <section className="grid min-w-0 grid-cols-1 gap-6">
      <div className="grid gap-2">
        <h2 className="max-w-4xl text-2xl font-medium text-balance" data-testid="conclusion">{says}</h2>
        {known && <Gauge value={known.hits} of={known.of} className="max-w-4xl" />}
        <p className="flex flex-wrap items-center gap-x-4 text-xs text-muted-foreground">
          {known && <span>{t(isMemory ? "analysis.memory" : "analysis.searched")}. {t("analysis.claim.counted")}</span>}
          {waits > 0 && <span>{t("analysis.claim.waits", { count: waits })}</span>}
          {known && <FigureLink metric="facts_correct" href={saidPath(siteId, { ...at, claim: undefined, figure: "facts_correct" })} />}
        </p>
      </div>
      {claims.length > 0 && (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <SectionTabs label={t("analysis.claim.label")} current={to(tab)} tabs={NAMES.map((of) => ({ href: to(of), label: t(`analysis.claim.tabs.${of}`), count: claims.filter(TABS[of]).length }))} />
          <div id={LIST} tabIndex={-1}>
            {!rows.length && <p className="py-3 text-sm text-text-secondary">{t("analysis.claim.empty")}</p>}
            <ul className="grid" data-testid="claims">
              {rows.slice((page - 1) * ROWS, page * ROWS).map((one) => {
                const [address, about] = [addressOf(one, answers), `${subjectOf(one, t)}: ${one.value}`];
                const isOpen = !one.decided && one.verdict !== "correct";
                return (
                  <li key={address} className="grid items-center gap-x-6 gap-y-1 border-b border-border py-1.5 text-sm @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_auto]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <VerdictBadge {...one} />
                      <span className="first-letter:uppercase [overflow-wrap:anywhere]">{subjectOf(one, t)}</span>
                    </div>
                    {/* Without a verdict nothing is known of the register's side, which is not "none". */}
                    <p className="flex flex-wrap gap-x-4 text-text-secondary [overflow-wrap:anywhere]">
                      {one.known ? <span>{t.rich("analysis.claim.ours", { value: one.known.value, b: lang })}</span> : one.verdict === "invented" && <span>{t("analysis.claim.oursNone")}</span>}
                      <span>{t.rich("analysis.claim.theirs", { value: one.value, b: lang })}</span>
                    </p>
                    <span className="text-text-secondary tabular-nums">{t("analysis.claim.inAnswers", { count: answersOf(one).size })}</span>
                    <Link id={`read-${address}`} href={saidPath(siteId, { ...at, claim: address })} scroll={false} aria-label={t(isOpen ? "analysis.claim.settleOf" : "analysis.changeOf", { about })} className={`${buttonVariants({ variant: "ghost", size: "sm" })} justify-self-start`}>{t(isOpen ? "analysis.claim.settle" : "analysis.change")}</Link>
                  </li>
                );
              })}
            </ul>
          </div>
          <Pages page={page} pages={pages} to={(number) => saidPath(siteId, { verdict, claims: number, show, names })} t={t} />
        </div>
      )}
      {unplaced > 0 && <Link href={`${saidPath(siteId, { verdict, claims: page, show, names: "1" })}#names`} className="justify-self-start text-sm underline underline-offset-4">{t("analysis.claim.unplaced", { count: unplaced })}</Link>}
      {figure && <Counted name={figure} data={data} siteId={siteId} back={saidPath(siteId, { ...at, claim: undefined })} measured={measuredAt} language={language} t={t} format={format} />}
      {opened && !figure && (
        <AddressSheet key={claim} id={claim} list={LIST} name={opened.value} title={<span lang={language}>{opened.value}</span>} about={t("analysis.claim.inAnswers", { count: answersOf(opened).size })} back={saidPath(siteId, { ...at, claim: undefined })}>
          {/* The one row of its list: a change of its buttons leaves the keyboard here. */}
          <div>
            <div data-row tabIndex={-1} className="grid gap-3 text-sm">
              <Said one={opened} language={language} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><VerdictBadge {...opened} /><DecidedBy decided={opened.decided} timeZone={timeZone} /></div>
              <Why {...opened} />
              <Decide siteId={siteId} statements={opened.in} about={opened.value} verdict={opened.verdict} isPrice={opened.type === "price"} decided={!!opened.decided} moves />
            </div>
          </div>
          <SaidIn answers={answers.filter(({ id }) => answersOf(opened).has(id))} siteId={siteId} t={t} />
        </AddressSheet>
      )}
    </section>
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
