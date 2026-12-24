import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";

export const AddSite = ({ label }: { label: string }) => (
  <Link href="/sites/new" className={buttonVariants()}>
    {label}
  </Link>
);
/** An empty list has the button in its own place. */
export const anySite = async () => (await db.select({ id: site.id }).from(site).limit(1)).length > 0;
