import { Skeleton, SkeletonPage, SkeletonTable } from "@/components/skeleton";
import { FirstView } from "./first-view";
import { LoadingHeader } from "./loading-header";

export default function SiteLoading({ path }: { path?: string }) {
  return (
    <>
      <LoadingHeader path={path} />
      <SkeletonPage className="gap-10">
        <FirstView />
        <Skeleton className="h-48" />
        <SkeletonTable rows={5} />
      </SkeletonPage>
    </>
  );
}
