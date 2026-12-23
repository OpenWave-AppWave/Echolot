import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/toast";
import { FrameShell } from "./frame-shell";
import { SIDEBAR_COLLAPSED, SIDEBAR_COOKIE } from "./nav";

/** The frame around every signed-in page. */
export async function Frame({ user, children }: { user: { name: string; email: string }; children: ReactNode }) {
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === SIDEBAR_COLLAPSED;
  return (
    <ToastProvider>
      <FrameShell collapsed={collapsed} user={{ name: user.name, email: user.email }}>
        {children}
      </FrameShell>
    </ToastProvider>
  );
}
