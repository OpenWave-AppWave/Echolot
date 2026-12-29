import type { ComponentProps } from "react";
import type { MapsFigure } from "../metrics";
import { GoogleTabs } from "./google-tabs";
import { placesNow } from "./headline";
import { Maps } from "./maps";
import { Positions } from "./positions";

/** The places in the results and, for a firm that is read there, those in Maps: one of the two at a time. */
export async function Google({ siteId, isMaps, mapsFigure, mapsPhrase, ...asked }: ComponentProps<typeof Positions> & { isMaps: boolean; mapsFigure?: MapsFigure; mapsPhrase?: string }) {
  // The list to choose from is a step of its own.
  if (asked.choose) return <Positions siteId={siteId} {...asked} />;
  const isThere = isMaps && !!(await placesNow(siteId, "maps"))?.phrases.length;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-8">
      <GoogleTabs siteId={siteId} current={isThere ? "maps" : "google"} />
      {isThere ? <Maps siteId={siteId} figure={mapsFigure} phrase={mapsPhrase} /> : <Positions siteId={siteId} {...asked} />}
    </div>
  );
}
