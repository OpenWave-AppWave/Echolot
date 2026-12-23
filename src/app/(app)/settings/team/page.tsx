import { TeamSettings } from "@/features/accounts";
import { requireMember } from "@/platform/auth/session";

export default async function TeamPage() {
  const { user } = await requireMember();
  return <TeamSettings viewer={{ id: user.id, role: user.role }} />;
}
