import { expect, it, vi } from "vitest";
import type { Row } from "./read";

const text = `<p>${Array.from({ length: 900 }, (_, i) => `Realizacja trwa ${i + 1} dni.`).join(" ")}</p>`;
vi.mock("@/platform/providers/raw-answer", () => ({ readRaw: async () => ({ text, address: "https://rywal.example/" }) }));

it("a stranger's page cannot make the comparison long: of its terms a hundred are kept", async () => {
  const { pageIn } = await import("./read");
  const row = { address: "https://rywal.example/", statusCode: 200, problem: null, facts: { page: { title: "Rywal" } }, rawResponseId: "1" } as unknown as Row;
  expect((await pageIn(row, () => ({ title: "Rywal", headings: [], amounts: [], types: [] })))!.terms).toHaveLength(100);
});
