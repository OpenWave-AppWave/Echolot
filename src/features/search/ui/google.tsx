import type { ComponentProps } from "react";
import { getTranslations } from "next-intl/server";
import { SectionTabs } from "@/components/section-tabs";
import type { MapsFigure } from "../metrics";
import { placesNow } from "./headline";
import { Maps } from "./maps";
import { Positions } from "./positions";

/** The places in the results and, for a firm that is read there, those in Maps: one of the two at a time. */
export async function Google({ siteId, isMaps, mapsFigure, mapsPhrase, ...asked }: ComponentProps<typeof Positions> & { isMaps: boolean; mapsFigure?: MapsFigure; mapsPhrase?: string }) {
  const [t, maps] = await Promise.all([getTranslations(), placesNow(siteId, "maps")]);
  // The list to choose from is a step of its own.
  if (asked.choose || !maps?.phrases.length) return <Positions siteId={siteId} {...asked} />;
  const tabs = { google: `/sites/${siteId}/google`, maps: `/sites/${siteId}/google?surface=maps` };
  return (
    <div className="grid min-w-0 grid-cols-1 gap-8">
      <SectionTabs label={t("positions.tabs")} current={tabs[isMaps ? "maps" : "google"]} tabs={(["google", "maps"] as const).map((of) => ({ href: tabs[of], label: t(`positions.tab.${of}`) }))} />
      {isMaps ? <Maps siteId={siteId} figure={mapsFigure} phrase={mapsPhrase} /> : <Positions siteId={siteId} {...asked} />}
    </div>
  );
}
