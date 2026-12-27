import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { panelSettings } from "../panels";
import { ConfirmPanelButton } from "./traffic-controls";

type Shown = Awaited<ReturnType<typeof panelSettings>>[number] & { siteId: string };

/** Whether a person has confirmed one setting, since when and who, with the button that says so. `named`: with what there is to look at. */
async function Setting({ siteId, setting, confirmed, named }: Shown & { named?: boolean }) {
  const [t, format] = await Promise.all([getTranslations("panels"), getFormatter()]);
  return (
    // On a narrow screen the action goes under the words, as in the table of sources.
    <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
      <div className="grid min-w-0 flex-1 basis-52 justify-items-start gap-1">
        {named && <span className="font-medium">{t(`settings.${setting}.name`)}</span>}
        {named && <span className="text-text-secondary">{t(`settings.${setting}.what`)}</span>}
        <Badge variant={confirmed ? "success" : "neutral"}>{t(confirmed ? "confirmed" : "notConfirmed")}</Badge>
        {confirmed && <span className="text-text-secondary">{t("confirmedBy", { when: format.dateTime(confirmed.at, { dateStyle: "medium" }), name: confirmed.by })}</span>}
      </div>
      <ConfirmPanelButton siteId={siteId} setting={setting} isConfirmed={!!confirmed} />
    </div>
  );
}

/** The confirmation of the bot settings in Cloudflare, for the last step of its tutorial. */
export async function ConfirmCloudflare({ siteId }: { siteId: string }) {
  const found = (await withoutQueryValues(panelSettings(siteId))).find(({ setting }) => setting === "cloudflare");
  return found ? (
    <div className="text-sm" data-testid="confirm-cloudflare">
      <Setting siteId={siteId} {...found} />
    </div>
  ) : null;
}

/** What no API shows: a person looks at it in its panel and confirms it. The report lists the rest as not checked. `except`: the one whose tutorial is open. `help`: under the unconfirmed Cloudflare row. */
export async function PanelSettings({ siteId, except, help }: { siteId: string; except?: "cloudflare"; help?: ReactNode }) {
  const [t, settings] = await Promise.all([getTranslations("panels"), withoutQueryValues(panelSettings(siteId))]);
  return (
    <Panel data-testid="panel-settings">
      <p className="max-w-[56ch] pb-4 text-xs text-muted-foreground">{t("about")}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-full">{t("setting")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {settings.filter(({ setting }) => setting !== except).map((one) => (
            <TableRow key={one.setting} data-testid={`panel-${one.setting}`}>
              <TableCell className="whitespace-normal">
                <Setting siteId={siteId} {...one} named />
                {one.setting === "cloudflare" && !one.confirmed && help}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}
