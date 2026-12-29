import type { LiveSource } from "@/platform/db/schema";

const HOUR = 3_600_000;
/** The script on a server calls every minute. The code in Next.js and in WordPress calls only when somebody visits, so a quiet night is no silence. */
const WINDOW: Record<LiveSource, number> = { server: 3 * HOUR, app: 24 * HOUR, wordpress: 24 * HOUR };

/** The last call of a sender that should have called again by now. Null: it works, or it never called. */
export const silentSince = ({ kind, heartbeatAt }: { kind: LiveSource; heartbeatAt: Date | null }, now: Date): Date | null => (heartbeatAt && now.getTime() - heartbeatAt.getTime() > WINDOW[kind] ? heartbeatAt : null);

/** A script on a server that calls beside a log nobody writes to proves nothing. The others read no log. */
export const isLogStale = ({ kind, writtenAt }: { kind: LiveSource; writtenAt: Date | null }, now: Date): boolean => kind === "server" && (!writtenAt || now.getTime() - writtenAt.getTime() >= 24 * HOUR);
