import Link from "next/link";
import { z } from "zod";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import type { Platform } from "@/platform/db/answer-kinds";
import type { Shown } from "./analysis";
import { Decide } from "./corrections";
import { DecidedBy, Said, VerdictBadge, Why } from "./reading";

/** Rows on the page at once. */
const CLAIMS = 25;
/** The page of the claims, and how many times more names were asked for below them. */
export const SAID = z.object({ claims: z.coerce.number().int().min(1).catch(1), show: z.coerce.number().int().min(1).max(40).catch(1) });
/** Each of the two lists keeps the place of the other. */
export function saidPath(siteId: string, at: z.infer<typeof SAID>) {
  const query = new URLSearchParams(Object.entries(at).flatMap(([key, value]) => (value > 1 ? [[key, `${value}`]] : []))).toString();
  return `/sites/${siteId}/ai/said${query && `?${query}`}`;
}

/** What the assistants say of the firm beside the register, a page at a time. */
export function Claims({ data: { claims }, id: siteId, search, language, timeZone, t }: Shown) {
  const { claims: asked, show } = SAID.parse(search);
  const pages = Math.max(1, Math.ceil(claims.length / CLAIMS));
  const page = Math.min(asked, pages);
  const to = (number: number) => saidPath(siteId, { claims: number, show });
  const name = (platform: Platform) => t(`answers.platform.${platform}`);
  return (
    <Panel variant="plain" title={t("analysis.claims")} description={t("analysis.claimsHelp")}>
      {claims.length === 0 ? (
        <p className="text-sm text-text-secondary">{t("analysis.noClaims")}</p>
      ) : (
        <ul className="grid" data-testid="claims">
          {claims.slice((page - 1) * CLAIMS, page * CLAIMS).map((one) => (
            <li key={`${one.in[0].answerId} ${one.in[0].key}`} data-row tabIndex={-1} className="grid gap-x-6 gap-y-3 border-b border-border py-3 text-sm @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="grid content-start gap-1">
                <Said one={one} language={language} />
                <p className="text-xs text-muted-foreground">{t("analysis.saidIn", { count: one.in.length, platforms: one.platforms.map(name).join(", ") })}</p>
              </div>
              <div className="grid content-start gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><VerdictBadge {...one} /><DecidedBy decided={one.decided} timeZone={timeZone} /></div>
                <Why {...one} />
                <Decide siteId={siteId} statements={one.in} about={one.value} verdict={one.verdict} isPrice={one.type === "price"} decided={!!one.decided} moves />
              </div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 pt-4 text-sm">
          {page > 1 && <Link href={to(page - 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.previous")}</Link>}
          <span>{t("costs.pageOf", { page, pages })}</span>
          {page < pages && <Link href={to(page + 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.next")}</Link>}
        </nav>
      )}
    </Panel>
  );
}
