import type { ConnectableTool } from "@/features/accounts";
import { GuideHint, type GuideKey } from "@/features/guides";
import { withoutQueryValues } from "@/platform/db/client";
import * as dataforseo from "@/platform/providers/dataforseo";
import { googleConnection } from "@/platform/providers/google";
import * as openrouter from "@/platform/providers/openrouter";
import { guideIn, type Search } from "../sites/[id]/guide";

const TOOL_OF: Partial<Record<GuideKey, ConnectableTool>> = { dataforseo: "dataforseo", openrouter: "openrouter", google_client: "google_oauth" };

/** What an admin's rows of the tools say about their tutorials, and which row is left out while its form is open in one. */
export async function toolGuides(search: Search) {
  const [data, model, google] = await Promise.all([withoutQueryValues(dataforseo.connection()), withoutQueryValues(openrouter.connection()), withoutQueryValues(googleConnection())]);
  const open = guideIn(search);
  const hint = (guide: GuideKey, isMissing: boolean) => <GuideHint guide={guide} href={`?guide=${guide}`} withCost={isMissing} />;
  return {
    help: { dataforseo: hint("dataforseo", !data.from), openrouter: hint("openrouter", !model.from), google_oauth: hint("google_client", !google.account.from && !google.client.from) },
    except: open && TOOL_OF[open],
  };
}
