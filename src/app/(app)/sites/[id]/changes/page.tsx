import { ChangesAndAlerts } from "@/features/cycles";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { roundDeps } from "../round-deps";

export const generateMetadata = titled("site.tabs.changes");

export default async function ChangesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Header id={id} title="site.tabs.changes" />
      <ChangesAndAlerts siteId={id} deps={roundDeps} search={search} />
    </>
  );
}
