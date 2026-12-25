import { describe, expect, it } from "vitest";
import { KNOWN_HEADERS, readCopilot } from "./copilot";

const at = { own: [{ host: "example.com", basePath: "" }], today: "2026-12-25" };
const read = (text: string) => readCopilot(text, at);
const refused = (error: string, detail?: string) => ({ ok: false, error, ...(detail && { detail }) });

describe("[F9.5] the files of the AI Performance report", () => {
  it("takes every known set of columns, in any order and case", () => {
    for (const { report, columns } of KNOWN_HEADERS) {
      const names = Object.keys(columns).reverse();
      const cell = { day: "2026-12-01", key: "https://www.example.com/oferta", citations: "7", pages: "2", share: "12.5%" };
      expect(read(`${names.join(",").toUpperCase()}\n${names.map((name) => cell[columns[name]]).join(",")}`), report).toMatchObject({ ok: true, report, rows: [{ citations: 7, day: report === "daily" ? "2026-12-01" : null, share: names.includes("Citation Share") ? 12.5 : null, pages: names.includes("Cited Pages") ? 2 : null }] });
    }
  });
  it("refuses another set by its names, a Polish one too", () => {
    expect(read("Dzień;Cytowania\n2026-12-01;5")).toEqual(refused("copilot_headers", "Dzień, Cytowania"));
    expect(read("Date,Citations,Topic\n2026-12-01,5,x")).toEqual(refused("copilot_headers", "Date, Citations, Topic"));
    expect(read("Date,Citations,Citations\n2026-12-01,5,5")).toMatchObject({ error: "copilot_headers" });
    expect(read("")).toEqual(refused("copilot_empty"));
    expect(read("Date,Citations\n")).toEqual(refused("copilot_empty"));
    expect(read('Date,Citations\n"2026-12-01,5')).toEqual(refused("copilot_not_csv"));
    expect(read("PK\0\0")).toEqual(refused("copilot_not_csv"));
  });
  it("a row that cannot be read refuses the file and names the line", () => {
    for (const bad of ["2026-12-02,", "2026-12-02,many", "2026-12-02,-1", "2026-12-02,1.5", "2026-02-30,1", "2026-12-26,1", ",1", "2026-12-02", "2026-12-02,1,1", "2026-12-01,6"]) expect(read(`Date,Citations\n2026-12-01,5\n${bad}`), bad).toEqual(refused("copilot_row", "3"));
    expect(read('Date;Citations\n2026-12-01;"1 234"\n2026-12-01;1234')).toMatchObject({ rows: [{ day: "2026-12-01", citations: 1234 }] });
  });
  it("a page of another website refuses the file", () => {
    expect(read("Page,Citations\nhttps://example.com/a,1\nhttps://example.pl/b,2")).toEqual(refused("copilot_elsewhere", "3"));
    expect(read("Page,Citations\n/a,1")).toEqual(refused("copilot_elsewhere", "2"));
  });
  it("reads a date only when the file leaves one way to read it", () => {
    const days = (...texts: string[]) => {
      const got = read(`Date,Citations\n${texts.map((text, i) => `${text},${i}`).join("\n")}`);
      return got.ok ? got.rows.map(({ day }) => day) : got.error;
    };
    expect(days("12/05/2026", "12/13/2026")).toEqual(["2026-12-05", "2026-12-13"]);
    expect(days("05/12/2026", "13/12/2026")).toEqual(["2026-12-05", "2026-12-13"]);
    expect(days("5.12.2026", "2026-12-06T00:00:00")).toEqual(["2026-12-05", "2026-12-06"]);
    expect(days("04/05/2026", "04/06/2026")).toBe("copilot_dates");
    expect(days("13/12/2026", "12/13/2026")).toBe("copilot_dates");
  });
});
