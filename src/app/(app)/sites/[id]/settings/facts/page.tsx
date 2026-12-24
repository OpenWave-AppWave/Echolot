import { Register } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export default async function FactsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  return <Register id={(await params).id} />;
}
