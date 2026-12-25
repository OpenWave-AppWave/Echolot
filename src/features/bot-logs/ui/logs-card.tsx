import { eq } from "drizzle-orm";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { ownOf } from "@/lib/own-address";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { logsOf } from "../view";
import { UploadForm } from "./upload-form";
import { wordsOf } from "./words";

/** The logs of the website's server, given as files. Optional, so it never holds back the next step of a new site. */
export async function LogsCard({ siteId }: { siteId: string }) {
  const [about] = await withoutQueryValues(db.select().from(site).where(eq(site.id, siteId)));
  if (!about) return null;
  const [{ t, day, at }, logs] = await Promise.all([wordsOf(about.timeZone), withoutQueryValues(logsOf(siteId))]);
  return (
    <Panel id="logs" className="scroll-mt-20" title={t("card.title")} description={t("card.about")} data-testid="logs-card">
      <div className="grid gap-5">
        <div className="grid max-w-2xl justify-items-start gap-1 text-sm">
          <Badge variant={logs ? "success" : "neutral"}>{t(logs ? "card.given" : "card.notGiven")}</Badge>
          <span className="text-text-secondary">
            {logs ? `${t("card.days", { from: day(logs.from), to: day(logs.to), count: logs.count, when: at(logs.receivedAt) })} ${logs.last ? t("card.last", { bot: logs.last.bot, when: at(logs.last.at) }) : t("card.noneConfirmed")}` : t("unknown")}
          </span>
        </div>
        <section className="grid max-w-2xl gap-3 text-sm">
          <h3 className="font-medium">{t("card.where")}</h3>
          <p className="text-text-secondary">{t("card.ask")}</p>
          <Facts items={(["panel", "nginx", "apache", "docker"] as const).map((key) => ({ key, label: t(`card.places.${key}`), value: t(`card.paths.${key}`), wide: true }))} />
          <p className="text-text-secondary">{t("card.format")}</p>
        </section>
        <UploadForm siteId={siteId} own={ownOf(about)} site={`${about.host}${about.basePath}`} timeZone={about.timeZone} />
      </div>
    </Panel>
  );
}
