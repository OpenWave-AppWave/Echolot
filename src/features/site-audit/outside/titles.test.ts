import { expect, it } from "vitest";
import { compareTitle } from "./titles";

const page = { title: "Wzór, serwis ekspresów", social: null, headings: ["Naprawiamy od ręki"] };
const about = { names: ["Wzór"], host: "wzor.example", text: "Naprawiamy ekspresy w Krakowie od 180 zł", isSettled: true };
const state = (said: string, more: Partial<typeof about> | { text: null } = {}, today: typeof page | null = page) => compareTitle(said, today, { ...about, ...more } as typeof about).state;

it("[W4c] a title is old only when a word of it stands nowhere on the page any more", () => {
  expect(state("Wzór, serwis ekspresów")).toBe("current");
  expect(state("Naprawiamy ekspresy od 180 zł")).toBe("rewritten");
  expect(compareTitle("Wzór, serwis pralek 2019", page, about)).toEqual({ state: "old", gone: ["pralek", "2019"] });
});
it("[W4c] nothing is called old where the page may have changed, was not read whole, or the title is an address", () => {
  expect(state("Serwis pralek", { isSettled: false })).toBe("unknown");
  expect(state("Serwis pralek", { text: null })).toBe("unknown");
  expect(state("Serwis pralek", {}, null)).toBe("unknown");
  for (const address of ["wzor.example", "blog.wzor.example", "https://wzor.example/cennik"]) expect(state(address)).toBe("unknown");
});
