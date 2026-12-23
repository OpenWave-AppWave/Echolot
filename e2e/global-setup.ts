import { execFileSync } from "node:child_process";

/**
 * Specs make their own members and never remove them. Those of earlier runs lose access here, so that the team page stays
 * short; a run that is still going keeps its own.
 */
export default function globalSetup() {
  // Another target has no local database to tidy.
  if (process.env.BASE_URL) return;
  const query = `update "user" set deactivated_at = now() where deactivated_at is null and email like '%@example.com' and created_at < now() - interval '15 minutes';`;
  execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "echolot", "-d", "echolot", "-c", query], { encoding: "utf8" });
}
