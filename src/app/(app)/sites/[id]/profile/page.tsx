import { ProfileStep } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextStepOf } from "../next";

export const generateMetadata = titled("setup.firm");

export default async function ProfilePage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  return (
    <>
      <Header id={id} title="setup.firm" />
      <ProfileStep id={id} nextStep={await nextStepOf(id)} />
    </>
  );
}
