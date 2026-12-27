import { SkeletonPage, SkeletonTable } from "@/components/skeleton";
import { FirstView } from "../../first-view";

export default function ReportLoading() {
  return (
    <SkeletonPage className="max-w-work gap-10">
      <FirstView />
      <SkeletonTable />
    </SkeletonPage>
  );
}
