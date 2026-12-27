"use client";

import { useEffect } from "react";
import { markVisitAction } from "../actions/visit";

/** Coming to the overview is a visit; the next one counts what is new from here. */
export function VisitMark({ siteId }: { siteId: string }) {
  useEffect(() => {
    // Offline or during a deployment: the next visit is stored.
    markVisitAction(siteId).catch(() => {});
  }, [siteId]);
  return null;
}
