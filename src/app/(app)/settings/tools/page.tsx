import { ToolsSettings } from "@/features/accounts";
import { requireMember } from "@/platform/auth/session";

export default async function ToolsPage() {
  const { user } = await requireMember();
  return <ToolsSettings admin={user.role === "admin"} />;
}
