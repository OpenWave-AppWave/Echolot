import { drizzle } from "drizzle-orm/node-postgres";

// Without a timeout a stalled database would hang every request, health checks included.
export const db = drizzle({
  connection: { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 },
});

// A connection the database ends (a restart) says so in an event, and one nobody listens to ends the process. The pool
// opens a new one by itself; a query under way on the old one still fails where it was asked.
db.$client.on("error", (error: Error & { code?: string }) => console.error(`database connection lost (${error.code ?? "unknown"})`));
db.$client.on("connect", (client) => client.on("error", () => {}));
