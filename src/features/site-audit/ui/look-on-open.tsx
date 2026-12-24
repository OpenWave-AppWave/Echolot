"use client";

import { useEffect } from "react";
import { lookAction } from "../actions/look";

/** Coming in starts a look at the website; its stored events are what the page shows of it. */
export function LookOnOpen({ siteId }: { siteId: string }) {
  useEffect(() => {
    // Offline or during a deployment: the next visit looks.
    lookAction(siteId).catch(() => {});
  }, [siteId]);
  return null;
}
