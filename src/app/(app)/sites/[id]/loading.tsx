import { Skeleton, SkeletonPage, SkeletonTable } from "@/components/skeleton";
import { FirstView } from "./first-view";

export default function SiteLoading() {
  return (
    <SkeletonPage className="gap-10">
      <FirstView />
      <Skeleton className="h-48" />
      <SkeletonTable rows={5} />
    </SkeletonPage>
  );
}
