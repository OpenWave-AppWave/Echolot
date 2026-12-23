import { DrizzleQueryError } from "drizzle-orm/errors";
import { drizzle } from "drizzle-orm/node-postgres";
import { DatabaseError } from "pg";

// Without a timeout a stalled database would hang every request, health checks included.
export const db = drizzle({
  connection: { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 },
});

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// A connection the database ends (a restart) says so in an event, and one nobody listens to ends the process. The pool
// opens a new one by itself; a query under way on the old one still fails where it was asked.
db.$client.on("error", (error: Error & { code?: string }) => console.error(`database connection lost (${error.code ?? "unknown"})`));
db.$client.on("connect", (client) => client.on("error", () => {}));

class QueryFailed extends Error {
  override name = "QueryFailed";
  constructor(readonly code: string) {
    super(`database query failed (${code})`);
  }
}

/** The database failed, not the code that asked it: the same work can be done again later. A wrong value or query stays wrong. */
export function isDatabaseError(error: unknown): boolean {
  const query = error instanceof DrizzleQueryError ? error.cause : error;
  if (query instanceof QueryFailed || query instanceof DatabaseError || query !== error) return !/^(22|23|42)/.test((query as { code?: string } | undefined)?.code ?? "");
  // A transaction that gets no connection fails with the bare error of the driver or of Node.js.
  const { message = "", code = "" } = error instanceof Error ? (error as Error & { code?: string }) : {};
  return /^(timeout exceeded when trying to connect|Connection terminated)/.test(message) || /^E(CONN|TIMEDOUT|HOSTUNREACH|PIPE|AI_AGAIN|NOTFOUND)/.test(code);
}

/**
 * Drizzle errors carry every bound value in their message, and Next.js logs errors that escape an action.
 * Awaits `work` and rethrows query failures as a plain error with only the Postgres code.
 */
export async function withoutQueryValues<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof DrizzleQueryError)) throw error;
    const code = (error.cause as { code?: string } | undefined)?.code ?? "unknown";
    throw new QueryFailed(code);
  }
}
