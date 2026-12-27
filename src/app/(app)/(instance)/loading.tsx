import { Skeleton, SkeletonPage, SkeletonTable } from "@/components/skeleton";

export default function Loading() {
  return (
    <SkeletonPage>
      <Skeleton className="h-8 max-w-3xl" />
      <SkeletonTable cols={2} />
    </SkeletonPage>
  );
}
