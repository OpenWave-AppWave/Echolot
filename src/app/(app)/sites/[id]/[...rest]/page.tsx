import { notFound } from "next/navigation";
import { requireMember } from "@/platform/auth/session";
import { titled } from "../header";

export const generateMetadata = titled("site.noView.title");

/** An address of a site that is no view of it ends inside the frame of the site. */
export default async function UnknownViewPage() {
  await requireMember();
  notFound();
}
