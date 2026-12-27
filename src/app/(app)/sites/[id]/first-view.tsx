import { Skeleton } from "@/components/skeleton";

/** The conclusion and the three figures of a page that is still loading, at their real sizes. */
export function FirstView() {
  return (
    <div className="grid gap-5">
      <Skeleton className="h-8 max-w-3xl" />
      <div className="grid grid-cols-3 gap-x-4 @xl/main:gap-x-8">
        {[0, 1, 2].map((i) => (
          <div key={i} className="grid gap-2">
            <Skeleton className="h-3.5 max-w-20" />
            <Skeleton className="h-8 max-w-28" />
          </div>
        ))}
      </div>
    </div>
  );
}
