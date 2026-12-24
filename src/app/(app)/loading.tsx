import { SkeletonPage, SkeletonTable } from "@/components/skeleton";

export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonTable cols={2} />
    </SkeletonPage>
  );
}
