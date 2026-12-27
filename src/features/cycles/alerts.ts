export type Alert = {
  code: "change" | "outage" | "out_of_index" | "bots_refused" | "no_bot_visits";
  since: Date;
  values: Record<string, string | number>;
  href: string;
  changeId?: string;
};

/** The open alerts of a site, told from what is stored: the page, the overview and the menu count the same ones. */
export const alertsOf: (siteId: string, now?: Date) => Promise<Alert[]> = async () => [];
