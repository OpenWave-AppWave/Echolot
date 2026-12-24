import { checksOf, gateOf } from "./checks";
import { materialOf } from "./material";

/** The gate of stage 3 as one run saw the studied pages; null when it asked the website nothing. */
export async function gateOfRun(siteId: string, runId: string) {
  const found = await materialOf(siteId, runId);
  if (!found) return null;
  const { enters, opens, same } = gateOf(found.material, checksOf(found.material), null);
  return { pages: found.material.routes.length, enters, opens, same };
}
export type RunGate = NonNullable<Awaited<ReturnType<typeof gateOfRun>>>;
