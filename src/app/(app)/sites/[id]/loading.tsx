import { Skeleton, SkeletonPage } from "@/components/skeleton";

export default function SiteLoading() {
  return (
    <SkeletonPage>
      <Skeleton className="h-72" />
      <Skeleton className="h-32" />
    </SkeletonPage>
  );
}
