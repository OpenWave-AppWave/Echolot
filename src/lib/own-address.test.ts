import { describe, expect, it } from "vitest";
import { isOwn, ownOf, pageKey, pageOf } from "./own-address";

describe("own addresses", () => {
  const own = ownOf({ host: "kowalski.example", basePath: "", typedAddress: "https://www.stary-kowalski.example/" });
  it("www, subpages, subdomains and the address that leads here are ours; a longer name is not", () => {
    for (const url of ["https://www.kowalski.example/cennik?utm_source=chatgpt.com", "http://kowalski.example", "https://blog.kowalski.example/a", "https://stary-kowalski.example/x"]) expect(isOwn(url, own), url).toBe(true);
    for (const url of ["https://niekowalski.example/", "https://kowalski.example.org/", "https://katalog.example/kowalski.example", "text"]) expect(isOwn(url, own), url).toBe(false);
    const shared = ownOf({ host: "portal.example", basePath: "/kowalski", typedAddress: null });
    expect(isOwn("https://portal.example/kowalski/cennik", shared)).toBe(true);
    expect(isOwn("https://portal.example/kowalskie", shared)).toBe(false);
  });
  it("[D.6] a path and the whole address of one page are one page", () => {
    for (const same of ["/cennik", "/cennik/", "https://www.kowalski.example/cennik?utm_source=chatgpt.com", "http://kowalski.example/cennik#ceny"]) expect(pageKey(same, "kowalski.example"), same).toBe("kowalski.example/cennik");
    expect(pageKey("/", "kowalski.example")).toBe("kowalski.example");
    expect(pageKey("//inny.example/cennik", "kowalski.example")).toBe("inny.example/cennik");
    expect(pageKey("javascript:alert(1)", "kowalski.example")).toBeNull();
  });
  it("two links to one page are one page", () => {
    expect(pageOf("https://www.kowalski.example/cennik/?utm_source=chatgpt.com#ceny")).toBe("kowalski.example/cennik");
    for (const none of ["kowalski.example/x", "", "javascript:alert(1)"]) expect(pageOf(none)).toBeNull();
    expect(pageOf("https://kowalski.example/a?b=2&a=1&gclid=x")).toBe("kowalski.example/a?a=1&b=2");
  });
});
