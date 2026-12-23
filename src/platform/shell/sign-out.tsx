"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { authClient } from "@/platform/auth/auth-client";

/** Whether the session ended; the page says so when it did not. */
export const signOut = () =>
  authClient.signOut().then(
    ({ error }) => !error,
    () => false,
  );

/** For a page outside the frame: signs out and draws the page again. */
export function SignOutButton() {
  const t = useTranslations();
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  return (
    <div className="grid gap-3">
      <Button
        variant="secondary"
        onClick={async () => {
          const done = await signOut();
          setFailed(!done);
          if (done) router.refresh();
        }}
      >
        {t("account.signOut")}
      </Button>
      <FormMessage error={failed ? t("nav.signOutFailed") : null} />
    </div>
  );
}
