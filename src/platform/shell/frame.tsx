import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { FrameShell } from "./frame-shell";
import { type Menu, SIDEBAR_COLLAPSED, SIDEBAR_COOKIE } from "./nav";

/** The frame around every signed-in page. */
export async function Frame({ user, children, ...menu }: Menu & { user: { name: string; email: string }; children: ReactNode }) {
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === SIDEBAR_COLLAPSED;
  return (
    <FrameShell collapsed={collapsed} user={{ name: user.name, email: user.email }} {...menu} key={menu.site?.id}>
      {children}
    </FrameShell>
  );
}
