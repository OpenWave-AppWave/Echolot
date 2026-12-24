import { expect, it } from "vitest";
import { type HostType, pageKind } from "./page-kind";

const kind = (url: string, title: string | null = null, known: HostType | null = null) => pageKind({ url, host: new URL(url).host.replace(/^www\./, ""), title }, known);
const by = (type: HostType["type"], typedBy: HostType["typedBy"] = "model"): HostType => ({ type, typedBy });

it("[W4b] the address, the title and the host tell the kind of a page, and otherwise nobody knows it", () => {
  expect(kind("https://rywal.example/cennik")).toBe("pricing");
  expect(kind("https://rywal.example/oferta/naprawa")).toBe("offer");
  expect(kind("https://rywal.example/blog/jak-czyscic")).toBe("article");
  expect(kind("https://gazeta.example/x", "Ranking serwisów ekspresów 2026")).toBe("list");
  expect(kind("https://gazeta.example/x", "10 best coffee machine repairs")).toBe("list");
  expect(kind("https://rywal.example/", "Najlepszy serwis ekspresów w Krakowie")).toBeNull();
  expect(kind("https://www.allegro.pl/oferta/x")).toBe("marketplace");
  expect(kind("https://www.amazon.co.uk/x")).toBe("marketplace");
  expect(kind("https://www.youtube.com/watch?v=1")).toBe("social");
});

it("[W4b] a directory stays one on a page called offer, and a person's word comes before all else", () => {
  expect(kind("https://katalog.example/uslugi/serwis", null, by("directory"))).toBe("list");
  expect(kind("https://rywal.example/", null, by("competitor"))).toBe("offer");
  expect(kind("https://rywal.example/cennik", null, by("competitor"))).toBe("pricing");
  expect(kind("https://rywal.example/", null, by(null))).toBeNull();
  expect(kind("https://rywal.example/cennik", null, by("forum", "member"))).toBe("forum");
});
