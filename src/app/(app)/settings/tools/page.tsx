import { ToolsSettings } from "@/features/accounts";
import { ModelCheck } from "@/features/answers";
import { requireMember } from "@/platform/auth/session";

export default async function ToolsPage() {
  const { user } = await requireMember();
  const admin = user.role === "admin";
  return <ToolsSettings admin={admin} modelCheck={<ModelCheck admin={admin} />} />;
}
