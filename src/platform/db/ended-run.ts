import { and, inArray, ne, or } from "drizzle-orm";
import { run } from "./schema";

/** The run is over and what it stored may be shown. A cycle that failed is not: it started by itself, and the result before it stays. */
export const isEnded = () => and(inArray(run.status, ["done", "partial", "failed"]), or(ne(run.kind, "cycle"), ne(run.status, "failed")));
