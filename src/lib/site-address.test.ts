import { expect, it } from "vitest";
import { siteAddress } from "./site-address";

it.each(["example.com", "https://example.com", "http://www.Example.COM/", "https://example.com:443", " www.example.com ", "example.com.", "https://example.com/?a=1#b"])("%s is the site example.com", (typed) => {
  expect(siteAddress(typed)).toEqual({ host: "example.com", basePath: "" });
});

it("a path makes another site and keeps its case", () => {
  expect(siteAddress("example.com/pl/")).toEqual({ host: "example.com", basePath: "/pl" });
  expect(siteAddress("example.com/PL")).toEqual({ host: "example.com", basePath: "/PL" });
});

it("keeps www where it is the name itself, other subdomains and a port of its own", () => {
  expect(siteAddress("www.pl")?.host).toBe("www.pl");
  expect(siteAddress("sklep.example.com")?.host).toBe("sklep.example.com");
  expect(siteAddress("example.com:8443")?.host).toBe("example.com:8443");
  expect(siteAddress("żółw.example")?.host).toBe("xn--w-uga1v8h.example");
});

it.each(["", "example", "localhost:3000", "127.0.0.1", "http://[::1]/", "ftp://example.com", "https://a:b@example.com", "javascript:alert(1)", "exa mple.com"])("refuses %j", (typed) => {
  expect(siteAddress(typed)).toBeNull();
});

it("does not take an address that no index of the database holds", () => {
  expect(siteAddress(`firm.example/${"ą".repeat(400)}`)).toBeNull();
});
