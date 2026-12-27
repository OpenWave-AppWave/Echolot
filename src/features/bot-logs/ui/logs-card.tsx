import { eq } from "drizzle-orm";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { ownOf } from "@/lib/own-address";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { nextSnippet, nodeSnippet, TOKEN_NAME } from "../snippets";
import { INSTALL_PATH } from "../install";
import { liveSource, logsOf } from "../view";
import { TokenButtons } from "./token-buttons";
import { UploadForm } from "./upload-form";
import { wordsOf } from "./words";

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

/** What the server or the app sends by itself: its last words, the token and what to paste. `children`: the heading above it. */
export async function LiveLogs({ siteId, admin, children }: { siteId: string; admin: boolean; children?: ReactNode }) {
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
      {source && (
        <Facts
          items={[
            { key: "heartbeat", label: t("live.heartbeat"), value: source.heartbeatAt ? at(source.heartbeatAt) : t("noData") },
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
      {admin ? <TokenButtons siteId={siteId} kind={source?.kind ?? null} tokenName={TOKEN_NAME} scriptUrl={scriptUrl} snippets={{ server: commands, next: nextSnippet(url), node: nodeSnippet(url) }} /> : <p className="text-text-secondary">{t("live.forAdmin")}</p>}
    </section>
  );
}

/** The logs of the website's server, given as files or sent by the app of the website. Optional, so it never holds back the next step of a new site. `help`: the way to the tutorial, while there are no logs. */
export async function LogsCard({ siteId, admin, help }: { siteId: string; admin: boolean; help?: ReactNode }) {
  const about = await siteOf(siteId);
  if (!about) return null;
  const [{ t, day, at }, logs, source] = await Promise.all([wordsOf(about.timeZone), withoutQueryValues(logsOf(siteId)), withoutQueryValues(liveSource(siteId))]);
  return (
    <Panel id="logs" className="scroll-mt-20" title={t("card.title")} description={t("card.about")} data-testid="logs-card">
      <div className="grid gap-5">
        <div className="grid max-w-[56ch] justify-items-start gap-1 text-sm">
          <Badge variant={logs ? "success" : "neutral"}>{t(logs ? "card.given" : "card.notGiven")}</Badge>
          <span className="text-text-secondary">
            {logs ? `${t("card.days", { from: day(logs.from), to: day(logs.to), count: logs.count, when: at(logs.receivedAt) })} ${source ? "" : `${t("card.byFile")} `}${logs.last ? t("card.last", { bot: logs.last.bot, when: at(logs.last.at) }) : t("card.noneConfirmed")}` : t("unknown")}
          </span>
        </div>
        {!logs && help}
        <section className="grid max-w-2xl gap-3 text-sm">
          <h3 className="font-medium">{t("card.where")}</h3>
          <p className="text-text-secondary">{t("card.ask")}</p>
          <Facts items={(["panel", "nginx", "apache", "docker"] as const).map((key) => ({ key, label: t(`card.places.${key}`), value: t(`card.paths.${key}`), wide: true }))} />
          <p className="text-text-secondary">{t("card.format")}</p>
        </section>
        <UploadLogs siteId={siteId} />
        <LiveLogs siteId={siteId} admin={admin}>
          <h3 className="font-medium">{t("live.title")}</h3>
          <p className="text-text-secondary">{t("live.about")}</p>
        </LiveLogs>
      </div>
    </Panel>
  );
}
