import { InstanceSettings } from "@/features/accounts";
import { requireAdmin } from "@/platform/auth/session";

export default async function InstancePage() {
  await requireAdmin();
  return <InstanceSettings />;
}
