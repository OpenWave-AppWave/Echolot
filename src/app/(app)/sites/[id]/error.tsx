"use client";

import { type ComponentProps, use } from "react";
import { PageHeader } from "@/components/page-header";
import { OpenSite } from "@/platform/shell/open-site";
import AppError from "../../(instance)/error";

/** The header of the page is lost with it, so this one says which site did not load. */
export default function SiteError(props: ComponentProps<typeof AppError>) {
  return (
    <>
      <PageHeader title={<span className="[overflow-wrap:anywhere]">{use(OpenSite)}</span>} />
      <AppError {...props} />
    </>
  );
}
