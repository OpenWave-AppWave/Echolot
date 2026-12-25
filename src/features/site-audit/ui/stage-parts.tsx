import type { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isOwn, ownOf } from "@/lib/own-address";
import type { Check, StageVerdict } from "../checks";
import type { AuditCode, ContentCode, OutsideCode } from "../codes";
import { markOf } from "./mark";

export type T = Awaited<ReturnType<typeof getTranslations<never>>>;
export type AnyCheck = Check<AuditCode | OutsideCode | ContentCode>;
/** For these, "noted" means that there was nothing to hold against anything: the name of a problem would state one. */
const NOTHING = ["price_in_data", "price_in_file", "article_signed", "data_entity", "answer_from_page", "ahead_of_cited"] as const;
export const nothingOf = ({ code, state }: Pick<AnyCheck, "code" | "state">) => (state === "note" ? NOTHING.find((one) => one === code) : undefined);
const VERDICT = { works: "success", partial: "warning", gap: "danger", needs_access: "neutral", none: "neutral" } as const satisfies Record<Exclude<StageVerdict, null> | "none", string>;

type Site = Parameters<typeof ownOf>[0];
/** Opens the sheet of a page of this website; null for the address of somebody else. */
export const pageLink = (site: Site, address: (to: { page: string }) => string, t: T) => (page: string) =>
  page.startsWith("/") || isOwn(page, ownOf(site)) ? { href: address({ page }), name: page === "/" ? t("audit.home") : page } : null;

/** The word of a stage and the sentence that says why. */
export function Verdict({ verdict, lead, testId, t }: { verdict: StageVerdict; lead: Record<Exclude<StageVerdict, null> | "none", string>; testId: string; t: T }) {
  const word = verdict ?? "none";
  return (
    <>
      <Badge variant={VERDICT[word]} data-testid={testId}>{t(`audit.verdict.${word}`)}</Badge>
      <p>{lead[word]}</p>
    </>
  );
}

/** What needs attention first; what is in order and what is only noted after a link. `all`: the value in the address that shows both. */
export function Checks({ checks, id, list, stage, all, isAll, address, where, verdict, help, t }: { checks: AnyCheck[]; id: string; list: string; /** The title of the stage, which tells its table and links from those of the others. */ stage: string; all: string; isAll: boolean; address: (to: Record<string, string>) => string; /** The last column, when it says anything. */ where?: (check: AnyCheck) => string; verdict: StageVerdict; help: string; t: T }) {
  const open = checks.filter(({ state }) => state === "wrong" || state === "maybe");
  const quiet = checks.filter(({ state }) => state === "good" || state === "note");
  const listed = isAll ? [...open, ...quiet] : open;
  const nameOf = (one: AnyCheck) => {
    const nothing = nothingOf(one);
    return nothing ? t(`audit.checks.${nothing}.none`) : t(`audit.checks.${one.code}.name`);
  };
  return (
    <Panel variant="plain" headingLevel={3} title={<span id={list} tabIndex={-1}>{t("audit.checksTitle")}</span>} description={help}>
      <div className="grid min-w-0 gap-3">
        {!open.length && quiet.length > 0 && <p className="text-sm">{t(verdict === "works" ? "audit.nothingWrong" : "audit.nothingFound")}</p>}
        {listed.length > 0 && (
          <Table aria-label={`${t("audit.checksTitle")}: ${stage}`}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("audit.check")}</TableHead>
                <TableHead scope="col">{t("audit.outcome")}</TableHead>
                {where && <TableHead scope="col" className="hidden @xl:table-cell">{t("audit.where")}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {listed.map((one) => (
                <TableRow key={one.code}>
                  <TableCell className="min-w-40 whitespace-normal">
                    <Link id={`read-${one.code}`} href={address({ check: one.code })} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4">{nameOf(one)}</Link>
                    <span className="block text-xs text-muted-foreground">{t(`audit.strength.${one.strength}`)}</span>
                  </TableCell>
                  <TableCell><Badge variant={markOf(one)}>{t(nothingOf(one) ? "audit.notApplicable" : `audit.state.${one.state}`)}</Badge></TableCell>
                  {where && <TableCell className="hidden text-text-secondary @xl:table-cell">{where(one)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {quiet.length > 0 && (
          <Link href={`/sites/${id}${isAll ? "" : `?all=${all}`}`} scroll={false} className="justify-self-start text-sm underline underline-offset-4">
            {isAll ? t("audit.showLess") : t("audit.showAll", { count: quiet.length })}
            <span className="sr-only">: {stage}</span>
          </Link>
        )}
      </div>
    </Panel>
  );
}

/** Never empty: what nobody could check from outside, and what this stage does not look at. */
export function NotChecked({ checks, address, always, missing, testId, t }: { checks: AnyCheck[]; address: (to: Record<string, string>) => string; always: string[]; missing: (check: AnyCheck) => string; testId: string; t: T }) {
  return (
    <Panel variant="plain" headingLevel={3} title={t("audit.notCheckedTitle")} description={t("audit.notCheckedHelp")}>
      <ul className="grid max-w-2xl gap-2 text-sm" data-testid={testId}>
        {checks.filter(({ state }) => state === "unknown" || state === "access").map((one) => (
          <li key={one.code}>
            <Link id={`read-${one.code}`} href={address({ check: one.code })} scroll={false} className="underline underline-offset-4">{t(`audit.checks.${one.code}.name`)}</Link>
            {(one.state === "access" || one.code === "bing_current") && <span className="text-text-secondary">. {missing(one)}</span>}
          </li>
        ))}
        {always.map((text) => <li key={text}>{text}</li>)}
      </ul>
    </Panel>
  );
}
