import { ToolsSettings } from "@/features/accounts";
import { ModelCheck } from "@/features/answers";
import { requireMember } from "@/platform/auth/session";
import { SiteGuide, type Search } from "../../../sites/[id]/guide";
import { toolGuides } from "../../tool-guides";

export default async function ToolsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { user } = await requireMember();
  const search = await searchParams;
  const admin = user.role === "admin";
  return (
    <>
      <ToolsSettings admin={admin} modelCheck={<ModelCheck admin={admin} />} {...(admin && (await toolGuides(search)))} />
      <SiteGuide id={null} search={search} here="/settings/tools" />
    </>
  );
}
