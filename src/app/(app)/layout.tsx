import type { ReactNode } from "react";
import { ToastProvider } from "@/components/toast";
import { requireMember } from "@/platform/auth/session";

/** The frame itself comes from the layouts below; toasts stay when it changes. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  await requireMember();
  return <ToastProvider>{children}</ToastProvider>;
}
