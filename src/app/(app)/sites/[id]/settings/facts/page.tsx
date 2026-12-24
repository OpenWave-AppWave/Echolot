import { Register } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../../next";

export default async function FactsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  return <Register id={id} task={await nextOf(id)} />;
}
