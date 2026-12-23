import { z } from "zod";
import { exportSite } from "@/features/sites";
import { memberOrNull } from "@/platform/auth/session";
import { allow } from "@/platform/net/rate-limit";

/** "Download the site's data": everything stored about it as one JSON file. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await memberOrNull();
  if (!session) return new Response(null, { status: 401 });
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new Response(null, { status: 404 });
  if (!allow(`export:${session.user.id}`, 10, 10 * 60_000)) return new Response(null, { status: 429 });
  const parts = exportSite(id.data);
  const first = await parts.next();
  if (first.done) return new Response(null, { status: 404 });
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(encoder.encode(first.value)),
    async pull(controller) {
      try {
        const { done, value } = await parts.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (error) {
        // Breaks the download, so that half a file is not taken for a whole one.
        console.error(`export: ${error instanceof Error ? error.name : "error"}`);
        controller.error(new Error("export failed"));
      }
    },
    cancel: async () => void (await parts.return(undefined)),
  });
  return new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="echolot-${id.data}.json"`, "cache-control": "no-store" } });
}
