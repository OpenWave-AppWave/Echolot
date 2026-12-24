import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { TimelineList } from "@/components/timeline-list";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { type Check, gateOf, refused, type Route } from "../checks";
import { AUDIT_CODES, SETTLED_BY } from "../codes";
import { type Measured, stageNow } from "../stage";
import { CheckSheet } from "./check-sheet";
import { PageSheet } from "./page-sheet";
import { Checks, NotChecked, type T, Verdict } from "./stage-parts";

/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ check: z.enum(AUDIT_CODES).optional().catch(undefined), page: z.string().max(2048).optional().catch(undefined), all: z.literal("1").optional().catch(undefined) });
const LIST = "audit-checks";

/** Stage 3: whether the bots of the assistants can come in and read, with the evidence of every check and page. */
export async function AccessStage({ id, disagreements, search }: { id: string; /** Open ones between the facts of the website; null when they were not read. */ disagreements: number | null; search: Record<string, string | string[] | undefined> }) {
  const shown = SHOWN.parse(search);
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(stageNow(id))]);
  if (!now) return null;
  const { measured, changes, about: { timeZone, language } } = now;
  if (!measured) return <EmptyState title={t("audit.empty")} description={t("audit.emptyHelp")} />;
  const { run, material, checks, bots, verdict, first } = measured;
  const isAll = !!shown.all;
  const address = (to: Record<string, string>) => {
    const query = new URLSearchParams([...(isAll ? [["all", "1"]] : []), ...Object.entries(to)]).toString();
    return `/sites/${id}${query ? `?${query}` : ""}`;
  };
  const check = checks.find(({ code }) => code === shown.check);
  const route = material.routes.find((one) => one.address === shown.page);
  const nameOf = (code: Check["code"]) => t(`audit.checks.${code}.name`);
  const named = first ? nameOf(first) : "";
  // A lone "/" is hard to hit and says nothing when it is read out.
  const pageName = ({ kind, address: path }: Pick<Route, "kind" | "address">) => (kind === "home" ? t("audit.home") : path);
  /** An old address that leads elsewhere is no studied page. */
  const pageLinkOf = (page: string) => {
    const one = material.routes.find((candidate) => candidate.address === page);
    return one ? { href: address({ page }), name: pageName(one) } : null;
  };
  const homeProblem = material.routes.find(({ kind }) => kind === "home")?.got?.problem;
  const gate = gateOf(material, checks, disagreements);
  const number = (value: number | null) => (value === null ? t("audit.noData") : format.number(value));
  return (
    <div className="grid min-w-0 gap-10" data-testid="access-stage">
      <Panel
        variant="plain"
        title={t("audit.title")}
        description={t("audit.measured", { when: format.dateTime(run.createdAt, { dateStyle: "long", timeStyle: "short", timeZone }), run: t(`runs.kinds.${run.kind}`) })}
      >
        <div className="grid max-w-2xl justify-items-start gap-2 text-sm">
          <Verdict verdict={verdict} lead={{ works: t("audit.lead.works"), partial: t("audit.lead.partial", { first: named }), gap: t("audit.lead.gap", { first: named }), needs_access: t("audit.lead.needs_access"), none: t("audit.lead.none") }} testId="verdict" t={t} />
          {homeProblem && <p>{t("audit.homeProblem", { reason: reasonText(t, homeProblem) })}</p>}
        </div>
        <div className="mt-6 grid max-w-2xl gap-3" data-testid="gate">
          <h3 className="text-sm font-medium">{t(gate.passed ? "audit.gate.passed" : gate.passed === false ? "audit.gate.failed" : "audit.gate.open")}</h3>
          <Facts items={(["enters", "opens", "same", "agrees"] as const).map((key) => ({ key, label: t(`audit.gate.${key}`), value: t(gate[key] === null ? "audit.noData" : gate[key] ? "audit.gate.met" : "audit.gate.unmet") }))} />
        </div>
      </Panel>
      <Checks checks={checks} id={id} list={LIST} stage={t("audit.title")} all="1" isAll={isAll} address={address} where={(one) => (one.routes.length ? t("audit.onPages", { count: one.routes.length }) : t("audit.wholeSite"))} verdict={verdict} help={t("audit.checksHelp")} t={t} />
      <Panel variant="plain" headingLevel={3} title={t("audit.pagesTitle")} description={t("audit.pagesHelp")}>
        <Table aria-label={t("audit.pagesTitle")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("audit.page")}</TableHead>
              <TableHead scope="col" className="text-right whitespace-normal">{t("audit.wordsPlain")}</TableHead>
              <TableHead scope="col" className="text-right whitespace-normal">{t("audit.wordsJs")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {material.routes.map((one) => (
              <TableRow key={one.address}>
                <TableCell className="min-w-40 whitespace-normal">
                  <Link id={`read-${one.address}`} href={address({ page: one.address })} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]">{pageName(one)}</Link>
                </TableCell>
                <TableCell className="text-right">{number(one.plain?.words ?? null)}</TableCell>
                <TableCell className="text-right">{number(one.js?.words ?? null)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
      <Panel variant="plain" headingLevel={3} title={t("audit.botsTitle")} description={t("audit.botsHelp")}>
        <Bots bots={bots} pages={material.routes.length} t={t} />
      </Panel>
      <NotChecked checks={checks} address={address} always={(["other_pages", "amounts", "previews"] as const).map((key) => t(`audit.always.${key}`))} missing={({ code }) => t(`audit.missing.${code === "cloudflare_training" ? "cloudflare" : "logs"}`)} testId="not-checked" t={t} />
      {changes.length > 0 && (
        <Panel variant="plain" headingLevel={3} title={t("audit.changesTitle")} description={t("audit.changesHelp")}>
          <TimelineList
            label={t("audit.changesTitle")}
            items={changes.map(({ id: key, at, field, before, after, address: page }) => ({
              id: key,
              at: at.toISOString(),
              time: format.dateTime(at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }),
              marker: "neutral",
              title: <span className="[overflow-wrap:anywhere]">{t(`audit.changed.${field!}`, { page })}</span>,
              children: (
                <dl className="grid gap-1 text-sm [overflow-wrap:anywhere]">
                  {([["before", before], ["after", after]] as const).map(([name, value]) => (
                    <div key={name} className="flex gap-2">
                      <dt className="w-12 shrink-0 text-muted-foreground">{t(`audit.${name}`)}</dt>
                      <dd lang={value ? (language ?? undefined) : undefined}>{(field === "price" ? value?.toUpperCase() : value) ?? t("audit.nothing")}</dd>
                    </div>
                  ))}
                </dl>
              ),
            }))}
          />
        </Panel>
      )}
      {check && (
        <AddressSheet key={check.code} id={check.code} list={LIST} name={nameOf(check.code)} title={nameOf(check.code)} about={t(`audit.strength.${check.strength}`)} back={address({})}>
          <CheckSheet check={check} proof={check.rawId ? (measured.proofs.get(check.rawId) ?? null) : null} missing={t(`audit.missing.${check.code === "cloudflare_training" ? "cloudflare" : "logs"}`)} settledBy={t(`audit.settledBy.${SETTLED_BY[check.code] ?? "another_measurement"}`)} link={pageLinkOf} timeZone={timeZone} language={language} />
        </AddressSheet>
      )}
      {!check && route && (
        <AddressSheet key={route.address} id={route.address} list={LIST} name={pageName(route)} title={pageName(route)} about={t("audit.pageSheet.about", { when: format.dateTime(route.got?.at ?? run.createdAt, { dateStyle: "long", timeStyle: "short", timeZone }) })} back={address({})}>
          <PageSheet route={route} measured={measured} checkLink={(code) => address({ check: code })} language={language} />
        </AddressSheet>
      )}
    </div>
  );
}

/** What robots.txt tells each bot and how the server answers to its name: two different things. */
function Bots({ bots, pages, t }: { bots: Measured["bots"]; pages: number; t: T }) {
  const answerOf = (got: Measured["bots"][number]["got"]) => {
    if (!got || got.status === null) return t("audit.noData");
    if (got.challenge) return t("audit.challenged");
    if (refused(got)) return t("audit.refusedWith", { status: `${got.status}` });
    return got.status === 200 ? t("audit.noBlock") : t("audit.answeredWith", { status: `${got.status}` });
  };
  const rulesOf = (closed: string[] | null) => (closed === null ? t("audit.rulesUnknown") : !closed.length ? t("audit.allowed") : closed.length === pages ? t("audit.banned") : `${t("audit.banned")}, ${t("audit.onPages", { count: closed.length })}`);
  return (
    <Table aria-label={t("audit.botsTitle")}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t("audit.bot")}</TableHead>
          <TableHead scope="col">{t("audit.rulesColumn")}</TableHead>
          <TableHead scope="col">{t("audit.answerColumn")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {bots.map(({ token, role, closed, got }) => (
          <TableRow key={token}>
            <TableCell className="whitespace-normal">
              {token}
              <span className="block text-xs text-muted-foreground">{t(`audit.role.${role}`)}</span>
            </TableCell>
            <TableCell className={closed?.length ? "text-destructive" : undefined}>{rulesOf(closed)}</TableCell>
            <TableCell className={got && refused(got) ? "whitespace-normal text-destructive" : "whitespace-normal"}>{answerOf(got)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
