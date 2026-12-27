import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { ownOf } from "@/lib/own-address";
import { db, withoutQueryValues } from "@/platform/db/client";
import { type LiveSource, page, site, siteProbe } from "@/platform/db/schema";
import { Closed } from "@/platform/shell/explain";
import { nextSnippet, nodeSnippet, TOKEN_NAME } from "../snippets";
import { INSTALL_PATH } from "../install";
import { proposedPath, type Way, WAYS } from "../path";
import { testOf } from "../test-visit";
import { liveSource, logsOf, PERIOD_DAYS } from "../view";
import { TestVisit } from "./test-visit";
import { KeepToken, TokenButtons } from "./token-buttons";
import { UploadForm } from "./upload-form";
import { wordsOf } from "./words";

const DAY = 86_400_000;
/** In the unit in which it does not round down to nothing: a few lines that are stuck must not read as none. */
const sizeOf = (bytes: number) => {
  const [divisor, unit] = bytes >= 1_000_000 ? [1_000_000, "megabyte"] : bytes >= 1000 ? [1000, "kilobyte"] : [1, "byte"];
  return [bytes / divisor, { style: "unit", unit, maximumFractionDigits: 1 }] as const;
};

const siteOf = async (siteId: string) => (await withoutQueryValues(db.select().from(site).where(eq(site.id, siteId))))[0];

/** The files of the log, read in the browser. Used by the card and by the tutorial of the hosting panel. */
export async function UploadLogs({ siteId }: { siteId: string }) {
  const about = await siteOf(siteId);
  return about ? <UploadForm siteId={siteId} own={ownOf(about)} site={`${about.host}${about.basePath}`} timeZone={about.timeZone} /> : null;
}

/** How the host of the website called itself when its home page was read last. A reading that repeats the one before keeps no headers. */
const serverOf = async (siteId: string) =>
  (
    await db
      .select({ server: sql<string | null>`${siteProbe.facts}->'headers'->>'server'` })
      .from(siteProbe)
      .innerJoin(page, eq(page.id, siteProbe.pageId))
      .where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), eq(page.kind, "home"), isNotNull(siteProbe.statusCode), sql`${siteProbe.facts}->'headers' is not null`))
      .orderBy(desc(siteProbe.at))
      .limit(1)
  )[0]?.server ?? null;

const PLACES = { server: ["server"], app: ["next", "node"] } as const;

/** What the server or the app sends by itself: its last words, the token and what to paste. `only`: one of the two. `children`: the heading above it. */
export async function LiveLogs({ siteId, admin, only, children }: { siteId: string; admin: boolean; only?: LiveSource; children?: ReactNode }) {
  const about = await siteOf(siteId);
  if (!about) return null;
  const [{ t, at, format }, source] = await Promise.all([wordsOf(about.timeZone), withoutQueryValues(liveSource(siteId))]);
  const url = new URL("/api/ingest/logs", process.env.BETTER_AUTH_URL).href;
  const scriptUrl = new URL(INSTALL_PATH, url).href;
  const hosts = [...new Set(ownOf(about).map(({ host }) => host.replace(/:\d+$/, "")))];
  const commands = `curl -fsS -o echolot-logs.sh ${scriptUrl}\nless echolot-logs.sh\nsudo sh echolot-logs.sh install ${hosts.join(" ")}`;
  return (
    <section className="grid max-w-2xl min-w-0 gap-3 text-sm" data-testid="logs-live">
      {children}
      {source && (!only || only === source.kind) && (
        <Facts
          items={[
            // Of a silent sender the card has said the time of its last call already.
            ...(source.silentSince ? [] : [{ key: "heartbeat", label: t("live.heartbeat"), value: source.heartbeatAt ? at(source.heartbeatAt) : t("noData") }]),
            { key: "line", label: t("live.line"), value: source.lineAt ? at(source.lineAt) : t("noData") },
            // Only a sender on a server reads a log and says how it is.
            ...(source.kind === "server"
              ? [
                  { key: "written", label: t("live.written"), value: source.writtenAt ? at(source.writtenAt) : t("noData") },
                  { key: "backlog", label: t("live.backlog"), value: source.backlogBytes === null ? t("noData") : format.number(...sizeOf(source.backlogBytes)) },
                ]
              : []),
          ]}
        />
      )}
      {admin && <TokenButtons siteId={siteId} kind={source?.kind ?? null} places={only && PLACES[only]} tokenName={TOKEN_NAME} scriptUrl={scriptUrl} snippets={{ server: commands, next: nextSnippet(url), node: nodeSnippet(url) }} />}
      {/* The card, which draws one way at a time, says it once for all of them. */}
      {!admin && !only && <p className="text-text-secondary">{t("live.forAdmin")}</p>}
    </section>
  );
}

/**
 * The logs of the website's server: how they stand, the one way that fits this website, and the others closed. Optional, so it
 * never holds back the next step of a new site. `help`: the way to the tutorial, while there are no logs.
 */
export async function LogsCard({ siteId, admin, help }: { siteId: string; admin: boolean; help?: ReactNode }) {
  const about = await siteOf(siteId);
  if (!about) return null;
  const now = new Date();
  const [words, logs, source, test, server] = await Promise.all([wordsOf(about.timeZone), withoutQueryValues(logsOf(siteId)), withoutQueryValues(liveSource(siteId, now)), withoutQueryValues(testOf(siteId, now)), withoutQueryValues(serverOf(siteId))]);
  const { t, day, at, format } = words;
  const proposed = proposedPath({ platform: about.platform, server, sender: source?.kind ?? null });
  const trouble = words.trouble(source);
  const state = !source ? null : !source.heartbeatAt ? "waiting" : source.silentSince ? "silent" : trouble ? "stale" : "working";
  const inFiles = logs && [t("card.days", { from: day(logs.from), to: day(logs.to), count: logs.count, when: at(logs.receivedAt) }), !source && t("card.byFile"), logs.last ? t("card.last", { bot: logs.last.bot, when: at(logs.last.at) }) : t("card.noneConfirmed")].filter(Boolean).join(" ");
  const line = trouble ?? (state !== "working" ? (inFiles ?? t("unknown")) : logs?.last ? t("card.lastSeen", { bot: logs.last.bot, when: format.relativeTime(logs.last.at, now) }) : (inFiles ?? t("connectedNoDay")));
  const flags = source ? [source.clockAheadAt && t("card.clockAhead", { when: at(source.clockAheadAt) }), source.limitedAt && now.getTime() - source.limitedAt.getTime() < PERIOD_DAYS * DAY && t("card.limited", { day: at(source.limitedAt) })].filter((one) => typeof one === "string") : [];
  // A test that failed long ago says nothing of the connection now, nor does one that found the sender working once it is silent.
  const isOld = test.state === "missing" && (now.getTime() - source!.testStartedAt!.getTime() > DAY || ((test.reason === "nothing" || test.reason === "quiet") && !!source!.silentSince));
  // The logs come however the website answered, and only an answer with the page may be called an opening.
  const answer = test.state !== "arrived" ? null : test.status === null ? "unknown" : (test.status >= 200 && test.status < 300) || test.status === 304 ? "opened" : "answered";
  const said =
    isOld || test.state === "none" ? null
    : test.state === "pending" ? t("test.waiting", { when: at(test.since) })
    : test.state === "arrived" ? t(`test.arrived.${answer!}`, { path: test.path, when: at(test.at), status: String(test.status) })
    : t(`test.missing.${test.reason}`);
  const way = (one: Way) => {
    const title = <h3 className="font-medium">{t(`card.proposed.${one}`)}</h3>;
    return one === "upload" ? (
      <section key={one} className="grid gap-3 text-sm" data-testid="logs-way-upload">
        {title}
        <UploadLogs siteId={siteId} />
      </section>
    ) : (
      <div key={one} data-testid={`logs-way-${one}`}>
        <LiveLogs siteId={siteId} admin={admin} only={one}>
          {title}
        </LiveLogs>
      </div>
    );
  };
  return (
    <Panel id="logs" className="scroll-mt-20" title={t("card.title")} description={t("card.about")} data-testid="logs-card">
      <KeepToken>
        <div className="grid grid-cols-1 gap-5">
          <div className="grid max-w-[56ch] justify-items-start gap-1 text-sm">
            <Badge variant={state === "silent" || state === "stale" ? "warning" : state === "working" || (!state && logs) ? "success" : "neutral"}>{t(state ? `card.states.${state}` : logs ? "card.given" : "card.notGiven")}</Badge>
            <span className="text-text-secondary">{line}</span>
            {state === "silent" && <span className="text-text-secondary">{t(`check.${source!.kind}`)}</span>}
            {flags.map((one) => <span key={one} className="text-warning">{one}</span>)}
            <span className="text-text-secondary">{t("live.about")}{!admin && ` ${t("live.forAdmin")}`}</span>
          </div>
          {!logs && !source && help}
          {way(proposed)}
          {source?.heartbeatAt && <TestVisit siteId={siteId} address={about.displayUrl} state={isOld ? "none" : test.state} said={said} isWarning={test.state === "missing" || answer === "answered"} />}
          <Closed title={t("card.other")}>{WAYS.filter((one) => one !== proposed).map(way)}</Closed>
          <Closed title={t("card.where")}>
            <div className="grid max-w-2xl gap-3 text-sm">
              <p className="text-text-secondary">{t("card.ask")}</p>
              <Facts items={(["panel", "nginx", "apache", "docker"] as const).map((key) => ({ key, label: t(`card.places.${key}`), value: t(`card.paths.${key}`), wide: true }))} />
              <p className="text-text-secondary">{t("card.format")}</p>
            </div>
          </Closed>
        </div>
      </KeepToken>
    </Panel>
  );
}
