import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/platform/db/client";

export async function GET() {
  await connection();
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, db: "up" });
  } catch {
    // The cause may name the host and the user of the database: it stays out of the answer and the log.
    console.error("health: the database does not answer");
    return Response.json({ ok: false, db: "down" }, { status: 503 });
  }
}
