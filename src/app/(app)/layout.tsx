import type { ReactNode } from "react";
import { requireMember } from "@/platform/auth/session";
import { Frame } from "@/platform/shell/frame";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { user } = await requireMember();
  return <Frame user={user}>{children}</Frame>;
}
