import { Skeleton, SkeletonPage } from "@/components/skeleton";

export default function SettingsLoading() {
  return (
    <SkeletonPage>
      <Skeleton className="h-56" />
      <Skeleton className="h-72" />
    </SkeletonPage>
  );
}
