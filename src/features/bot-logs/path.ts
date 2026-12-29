import type { LiveSource, site } from "@/platform/db/schema";

export const WAYS = ["server", "app", "wordpress", "upload"] as const;
export type Way = (typeof WAYS)[number];

/** The one way to give the logs that the card proposes. `server`: how the host of the website calls itself. `sender`: what sends them already. */
export function proposedPath({ platform, server, sender }: { platform: typeof site.$inferSelect.platform; server: string | null; sender: LiveSource | null }): Way {
  if (sender) return sender;
  // Hosts that let nobody log in to a server.
  if (server && /vercel|netlify/i.test(server)) return "app";
  return platform === "wordpress" ? "wordpress" : "server";
}
