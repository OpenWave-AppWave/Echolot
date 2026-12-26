import { redirect } from "next/navigation";
import { toolsWait } from "@/features/accounts";
import { siteNames } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";

/** Only leads on. Outside the frame of the instance, or its empty page would flash before the site. */
export default async function HomePage() {
  const { user } = await requireMember();
  if (user.role === "admin" && (await withoutQueryValues(toolsWait()))) redirect("/connect");
  const sites = await withoutQueryValues(siteNames());
  redirect(sites.length === 1 ? `/sites/${sites[0].id}` : "/sites");
}
