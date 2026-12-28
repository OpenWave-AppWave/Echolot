import type { ReactNode } from "react";
import { servesPlace } from "@/platform/db/listing";
import { Live } from "./live";
import { sitePage } from "./site-parts";

/** Around every page of a site: the stream that keeps it true. */
export async function SiteFrame({ id, children }: { id: string; children: ReactNode }) {
  const { site, after } = await sitePage(id);
  return (
    // Once the page lost its connection, nobody knows whether work goes on: the marks stand still.
    <div className="grid min-w-0 gap-6 [&:has([data-disconnected])_.animate-live]:animate-none">
      <div className="contents print:hidden">
        <Live siteId={site.id} timeZone={site.timeZone} after={after} />
      </div>
      {children}
    </div>
  );
}

/** Whether the page of its listing is there. */
export const siteServesPlace = async (id: string) => sitePage(id).then(({ site }) => servesPlace(site) && site.confirmedAt !== null);
export const siteName = async (id: string) => sitePage(id).then(({ site }) => site.host + site.basePath);
