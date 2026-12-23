import { AccountSettings } from "@/features/accounts";
import { requireMember, signedIn } from "@/platform/auth/session";

export default async function AccountPage() {
  const session = await requireMember();
  return <AccountSettings by={signedIn(session)} name={session.user.name} email={session.user.email} reduceMotion={session.user.reduceMotion} />;
}
