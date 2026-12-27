import { Skeleton, SkeletonPage, SkeletonTable } from "@/components/skeleton";

export default function RoundLoading() {
  return (
    <SkeletonPage>
      <Skeleton className="h-20 max-w-work" />
      <SkeletonTable />
    </SkeletonPage>
  );
}
