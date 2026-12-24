import { Skeleton, SkeletonPage, SkeletonTable } from "@/components/skeleton";

export default function ReportLoading() {
  return (
    <SkeletonPage>
      <Skeleton className="h-40 max-w-work" />
      <Skeleton className="h-32 max-w-work" />
      <SkeletonTable />
    </SkeletonPage>
  );
}
