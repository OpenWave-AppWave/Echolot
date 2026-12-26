import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const AddSite = ({ label }: { label: string }) => (
  <Link href="/sites/new" className={buttonVariants()}>
    {label}
  </Link>
);
