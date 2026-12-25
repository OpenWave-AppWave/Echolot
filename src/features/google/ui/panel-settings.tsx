import { getFormatter, getTranslations } from "next-intl/server";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { panelSettings } from "../panels";
import { ConfirmPanelButton } from "./traffic-controls";

/** What no API shows: a person looks at it in its panel and confirms it. The report lists the rest as not checked. */
export async function PanelSettings({ siteId }: { siteId: string }) {
  const [t, format, settings] = await Promise.all([getTranslations("panels"), getFormatter(), withoutQueryValues(panelSettings(siteId))]);
  return (
    <Panel title={t("title")} description={t("about")} data-testid="panel-settings">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-full">{t("setting")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {settings.map(({ setting, confirmed }) => (
            <TableRow key={setting} data-testid={`panel-${setting}`}>
              <TableCell className="whitespace-normal">
                {/* On a narrow screen the action goes under the words, as in the table of sources. */}
                <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                  <div className="grid min-w-0 flex-1 basis-52 justify-items-start gap-1">
                    <span className="font-medium">{t(`settings.${setting}.name`)}</span>
                    <span className="text-text-secondary">{t(`settings.${setting}.what`)}</span>
                    <Badge variant={confirmed ? "success" : "neutral"}>{t(confirmed ? "confirmed" : "notConfirmed")}</Badge>
                    {confirmed && <span className="text-text-secondary">{t("confirmedBy", { when: format.dateTime(confirmed.at, { dateStyle: "medium" }), name: confirmed.by })}</span>}
                  </div>
                  <ConfirmPanelButton siteId={siteId} setting={setting} isConfirmed={!!confirmed} />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}
