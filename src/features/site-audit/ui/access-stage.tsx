import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { TimelineList } from "@/components/timeline-list";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { type Check, gateOf, refused, type Route, type StageVerdict } from "../checks";
import { AUDIT_CODES } from "../codes";
import { type Measured, stageNow } from "../stage";
import { CheckSheet } from "./check-sheet";
import { markOf } from "./mark";
import { PageSheet } from "./page-sheet";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;

/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ check: z.enum(AUDIT_CODES).optional().catch(undefined), page: z.string().max(2048).optional().catch(undefined), all: z.literal("1").optional().catch(undefined) });
const VERDICT = { works: "success", partial: "warning", gap: "danger", needs_access: "neutral", none: "neutral" } as const satisfies Record<Exclude<StageVerdict, null> | "none", string>;
const LIST = "audit-checks";

/** Stage 3: whether the bots of the assistants can come in and read, with the evidence of every check and page. */
export async function AccessStage({ id, disagreements, search }: { id: string; /** Open ones between the facts of the website; null when they were not read. */ disagreements: number | null; search: Record<string, string | string[] | undefined> }) {
  const shown = SHOWN.parse(search);
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(stageNow(id))]);
  if (!now) return null;
  const { measured, changes, about: { timeZone, language } } = now;
  if (!measured) return <EmptyState title={t("audit.empty")} description={t("audit.emptyHelp")} />;
  const { run, material, checks, bots, verdict, first } = measured;
  const word = verdict ?? "none";
  const address = (to: { check?: string; page?: string }) => {
    const query = new URLSearchParams([...(shown.all ? [["all", "1"]] : []), ...Object.entries(to)]).toString();
    return `/sites/${id}${query ? `?${query}` : ""}`;
  };
  const open = checks.filter(({ state }) => state === "wrong" || state === "maybe");
  const quiet = checks.filter(({ state }) => state === "good" || state === "note");
  const listed = shown.all ? [...open, ...quiet] : open;
  const notChecked = checks.filter(({ state }) => state === "unknown" || state === "access");
  const check = checks.find(({ code }) => code === shown.check);
  const route = material.routes.find((one) => one.address === shown.page);
  const nameOf = (code: Check["code"]) => t(`audit.checks.${code}.name`);
  // A lone "/" is hard to hit and says nothing when it is read out.
  const pageName = ({ kind, address: path }: Pick<Route, "kind" | "address">) => (kind === "home" ? t("audit.home") : path);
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
          <Badge variant={VERDICT[word]} data-testid="verdict">{t(`audit.verdict.${word}`)}</Badge>
          <p>{t(`audit.lead.${word}`, { first: first ? nameOf(first) : "" })}</p>
          {homeProblem && <p>{t("audit.homeProblem", { reason: reasonText(t, homeProblem) })}</p>}
        </div>
        <div className="mt-6 grid max-w-2xl gap-3" data-testid="gate">
          <h3 className="text-sm font-medium">{t(gate.passed ? "audit.gate.passed" : gate.passed === false ? "audit.gate.failed" : "audit.gate.open")}</h3>
          <Facts items={(["enters", "opens", "same", "agrees"] as const).map((key) => ({ key, label: t(`audit.gate.${key}`), value: t(gate[key] === null ? "audit.noData" : gate[key] ? "audit.gate.met" : "audit.gate.unmet") }))} />
        </div>
      </Panel>
      <Panel variant="plain" headingLevel={3} title={<span id={LIST} tabIndex={-1}>{t("audit.checksTitle")}</span>} description={t("audit.checksHelp")}>
        <div className="grid min-w-0 gap-3">
          {!open.length && verdict === "works" && <p className="text-sm">{t("audit.nothingWrong")}</p>}
          {listed.length > 0 && (
            <Table aria-label={t("audit.checksTitle")}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t("audit.check")}</TableHead>
                  <TableHead scope="col">{t("audit.outcome")}</TableHead>
                  <TableHead scope="col" className="hidden @xl:table-cell">{t("audit.where")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listed.map((one) => (
                  <TableRow key={one.code}>
                    <TableCell className="min-w-40 whitespace-normal">
                      <Link id={`read-${one.code}`} href={address({ check: one.code })} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4">{nameOf(one.code)}</Link>
                      <span className="block text-xs text-muted-foreground">{t(`audit.strength.${one.strength}`)}</span>
                    </TableCell>
                    <TableCell><Badge variant={markOf(one)}>{t(`audit.state.${one.state}`)}</Badge></TableCell>
                    <TableCell className="hidden text-text-secondary @xl:table-cell">{one.routes.length ? t("audit.onPages", { count: one.routes.length }) : t("audit.wholeSite")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {quiet.length > 0 && <Link href={`/sites/${id}${shown.all ? "" : "?all=1"}`} scroll={false} className="justify-self-start text-sm underline underline-offset-4">
            {shown.all ? t("audit.showLess") : t("audit.showAll", { count: quiet.length })}
          </Link>}
        </div>
      </Panel>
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
      <Panel variant="plain" headingLevel={3} title={t("audit.notCheckedTitle")} description={t("audit.notCheckedHelp")}>
        <ul className="grid max-w-2xl gap-2 text-sm" data-testid="not-checked">
          {notChecked.map(({ code, state }) => (
            <li key={code}>
              <Link id={`read-${code}`} href={address({ check: code })} scroll={false} className="underline underline-offset-4">{nameOf(code)}</Link>
              {state === "access" && <span className="text-text-secondary">. {t(`audit.missing.${code === "cloudflare_training" ? "cloudflare" : "logs"}`)}</span>}
            </li>
          ))}
          {(["other_pages", "amounts", "previews"] as const).map((key) => <li key={key}>{t(`audit.always.${key}`)}</li>)}
        </ul>
      </Panel>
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
          <CheckSheet check={check} measured={measured} pageName={pageName} pageLink={(page) => address({ page })} timeZone={timeZone} language={language} />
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
