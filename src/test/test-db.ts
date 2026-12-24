import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

// The compose database on localhost:5436; CI gives its own address.
if (!process.env.DATABASE_URL) process.loadEnvFile(".env");

/** `TEST_DB` gives parts of the suite that run at the same time (`--shard`) a database each. */
const NAME = /^\w+$/.exec(process.env.TEST_DB ?? "")?.[0] ?? "echolot_test";
/** The tests' own database next to the app's: what they leave behind must not reach the e2e specs or the local app. */
export const testUrl = (url: string) => Object.assign(new URL(url), { pathname: `/${NAME}` }).href;

/** A new, migrated database for every run. */
export default async function setup() {
  const url = process.env.DATABASE_URL!;
  const main = drizzle({ connection: { connectionString: url } });
  await main.execute(sql.raw(`drop database if exists ${NAME} with (force)`));
  await main.execute(sql.raw(`create database ${NAME}`));
  await main.$client.end();
  const fresh = drizzle({ connection: { connectionString: testUrl(url) } });
  await migrate(fresh, { migrationsFolder: "drizzle" });
  await fresh.$client.end();
}
