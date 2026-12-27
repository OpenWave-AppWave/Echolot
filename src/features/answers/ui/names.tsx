import { asc, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { normalized } from "@/lib/normalized";
import { db, withoutQueryValues } from "@/platform/db/client";
import { code } from "@/platform/db/question-kinds";
import { siteLookalike } from "@/platform/db/schema";
import { Closed } from "@/platform/shell/explain";
import type { AnswerNow } from "../analysis/judged";
import { siteNow } from "../reports";
import { holdsName, ROWS as AT_ONCE, SAID, saidPath } from "./claims";
import { AddLookalike, type Corrected, DropLookalike, Rule } from "./corrections";
import { analysisNow, isRead } from "./now";

const AROUND = 90;
/** First what nobody can place, then what was left out, then the hits. */
const ORDER = ["uncertain", "collision", "absent", "ours", "unknown"] as const;

/** Where the answers hold the firm's name: what was taken for the firm, what was not and why, and what it is not to be confused with. */
export async function Names({ id, search, corrected }: { id: string; search: Record<string, string | string[] | undefined>; corrected: Corrected }) {
  if (!z.uuid().safeParse(id).success) notFound();
  const { verdict, claims, show, names } = SAID.parse(search);
  const [t, site, data, lookalikes] = await Promise.all([getTranslations(), siteNow(id), analysisNow(id), withoutQueryValues(db.select().from(siteLookalike).where(eq(siteLookalike.siteId, id)).orderBy(asc(siteLookalike.kind), asc(siteLookalike.value)))]);
  if (!site) notFound();
  const language = site.language ?? "und";
  const found = (data?.report.answers ?? []).filter((one) => holdsName(one) && ORDER.includes(one.outcome.standing as "ours")).sort((a, b) => ORDER.indexOf(a.outcome.standing as "ours") - ORDER.indexOf(b.outcome.standing as "ours"));
  // While nothing is read nobody knows whether the name is there.
  const isKnown = found.length > 0 || (!!data && isRead(data));
  return (
    <Closed id="names" title={t("analysis.claim.names")} count={isKnown ? found.length : undefined} open={!!names || search.show !== undefined}>
      {isKnown &&
        (found.length === 0 ? (
          <EmptyState compact headingLevel={3} title={t("analysis.foundEmpty")} description={t("analysis.foundEmptyHelp")} action={<Link href={`/sites/${id}/settings`} className={buttonVariants({ variant: "secondary" })}>{t("analysis.foundEmptyAction")}</Link>} />
        ) : (
          <div className="grid min-w-0 grid-cols-1">
            <p className="text-xs text-muted-foreground">{t("analysis.foundHelp")}</p>
            <ul className="grid" data-testid="names">
              {found.slice(0, show * AT_ONCE).map((one) => (
                <li key={one.id} data-row tabIndex={-1} className="grid gap-x-6 gap-y-3 border-b border-border py-3 text-sm @2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                  <Found answer={one} language={language} t={t} />
                  <div className="grid content-start justify-items-start gap-2">
                    <Badge variant={one.outcome.standing === "ours" ? "success" : one.outcome.standing === "collision" ? "danger" : one.outcome.standing === "uncertain" ? "warning" : "neutral"}>{t(`analysis.standing.${one.outcome.standing}`)}</Badge>
                    {one.isUs !== null && <p className="text-xs text-muted-foreground">{t(one.isUs ? "analysis.ruledUs" : "analysis.ruledNotUs")}</p>}
                    <Rule siteId={id} answerId={one.id} about={`${code(one.position)}, ${t(`answers.platform.${one.platform}`)}, ${t("analysis.answerNumber", { number: one.repetition })}`} isUs={one.isUs} moves />
                  </div>
                </li>
              ))}
            </ul>
            {found.length > show * AT_ONCE && <Link href={saidPath(id, { verdict, claims, show: show + 1 })} scroll={false} className={`${buttonVariants({ variant: "secondary" })} mt-4 justify-self-start`}>{t("answers.more")}</Link>}
          </div>
        ))}
      <Panel headingLevel={3} title={<span id="lookalikes" tabIndex={-1}>{t("analysis.lookalikes")}</span>} description={t("analysis.lookalikesHelp")}>
        <div className="@container grid gap-6">
          {lookalikes.length > 0 && (
            <ul className="grid" data-testid="lookalikes">
              {lookalikes.map(({ kind, value }) => (
                <li key={`${kind} ${value}`} className="flex items-center justify-between gap-4 border-b border-border py-2 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{value} <span className="text-text-secondary">{t(`analysis.lookalikeKinds.${kind}`)}</span></span>
                  <DropLookalike siteId={id} kind={kind} value={value} corrected={corrected} />
                </li>
              ))}
            </ul>
          )}
          <AddLookalike siteId={id} corrected={corrected} />
        </div>
      </Panel>
    </Closed>
  );
}

/** The words with a little of the text around them, and why each was taken for the firm or not. */
function Found({ answer: { text, position, platform, repetition, outcome }, language, t }: { answer: AnswerNow; language: string; t: Awaited<ReturnType<typeof getTranslations<never>>> }) {
  const whole = normalized(text);
  const why = [...new Set(outcome.matches.map((one) => one.why))];
  const [first, ...rest] = outcome.matches;
  const snippet = ({ at, words }: (typeof outcome.matches)[number]) => (
    <p key={at} lang={language} className="[overflow-wrap:anywhere]">
      {at > AROUND && "…"}{whole.slice(Math.max(0, at - AROUND), at)}<strong className="font-medium underline underline-offset-4">{words}</strong>{whole.slice(at + words.length, at + words.length + AROUND)}{at + words.length + AROUND < whole.length && "…"}
    </p>
  );
  return (
    <div className="grid min-w-0 content-start gap-1">
      <span className="text-xs text-muted-foreground">{[code(position), t(`answers.platform.${platform}`), t("analysis.answerNumber", { number: repetition })].join(", ")}</span>
      {first && snippet(first)}
      {rest.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer py-0.5 text-xs text-muted-foreground">{t("analysis.claim.snippets", { count: rest.length })}</summary>
          <div className="grid gap-1 pt-1">{rest.map(snippet)}</div>
        </details>
      )}
      {why.map((one) => <p key={one} className="text-text-secondary">{t(one === "named" && outcome.standing === "uncertain" ? "analysis.nameOnly" : `analysis.why.${one}`)}</p>)}
    </div>
  );
}
