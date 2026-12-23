"use client";

import { ErrorState } from "@/components/error-state";

/** For the frame itself and the door screens: nothing around it is left, so it brings its own page. */
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="px-4 py-12 sm:px-8">
      <ErrorState digest={error.digest} retry={reset} />
    </main>
  );
}
