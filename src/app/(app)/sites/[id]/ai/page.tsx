import { requireMember } from "@/platform/auth/session";
import { type AiProps, aiTitle, AiView } from "./view";

export const generateMetadata = aiTitle;

export default async function RecommendedPage(props: AiProps) {
  await requireMember();
  return <AiView view="recommended" {...props} />;
}
