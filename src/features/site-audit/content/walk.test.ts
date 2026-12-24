import { describe, expect, it } from "vitest";
import { contentOf, faqOf, skippedAt } from "./walk";

const page = (body: string, head = "") => contentOf(`<!doctype html><html><head><title>Serwis</title>${head}</head><body>${body}</body></html>`);
const texts = (body: string) => page(body).blocks.map(({ text }) => text);

describe("contentOf", () => {
  it("keeps the text in blocks, and a row of a table as one sentence", () => {
    expect(texts("<h1>Naprawa <b>ekspresów</b></h1><p>Od 200&nbsp;zł.<br>W 2 dni</p><table><tr><th>Usługa</th><th>Cena</th></tr><tr><td><p>Przegląd</p></td><td>150 zł</td></tr></table>")).toEqual(["Naprawa ekspresów", "Od 200\u00a0zł. W 2 dni", "Usługa | Cena", "Przegląd | 150 zł"]);
  });
  it("leaves out what is no text: the head, scripts, noscript", () => {
    expect(texts('<script>var a = "<p>x</p>"</script><noscript><p>Włącz skrypty</p></noscript><p>Treść</p>')).toEqual(["Treść"]);
  });
  it("[W7.1] names what a machine or a screen reader cannot use", () => {
    const found = page(`
      <div onclick="go()">Oferta</div><a href="#">Menu</a><a onclick="x()">Więcej</a><div role="button" tabindex="0" onclick="x()">OK</div><span role="button">Zamknij</span>
      <a href="/koszyk"><svg></svg></a><a href="/kontakt"><img src="/k.png" alt="Kontakt"></a><button aria-label="Szukaj"><i></i></button><button class="x"></button>
      <input name="email" placeholder="E-mail"><label>Imię <input name="name"></label><label for="t">Telefon</label><input id="t"><input type="hidden" name="token"><select aria-label="Miasto"></select>
      <img src="/a.jpg"><img src="/b.jpg" alt=""><main></main>`);
    expect(found.notLinks).toEqual(["<div onclick>", '<a href="#">', "<a>", '<span role="button">']);
    expect(found.nameless).toEqual(['<a href="/koszyk">', '<button class="x">']);
    expect(found.unlabelled).toEqual(['<input name="email" placeholder="E-mail">']);
    expect(found.images).toEqual({ all: 3, withoutAlt: ["/a.jpg"], alts: ["Kontakt"] });
    expect(found.main).toBe(1);
  });
  it("[Q.4] finds who wrote an article and when", () => {
    const found = page('<a rel="author" href="/o-nas">Anna Nowak</a><time datetime="2026-03-01">1 marca</time>', '<meta property="article:modified_time" content="2026-04-01">');
    expect(found.dates).toEqual(["2026-04-01", "2026-03-01"]);
    expect(found.authors).toHaveLength(1);
  });
  it("[X.5] finds documents, and contacts that work without scripts", () => {
    const found = page('<a href="/cennik.pdf">Cennik</a><a href="tel:+48600100200">Zadzwoń</a><a href="/oferta">Oferta</a>');
    expect(found.files).toEqual([{ address: "/cennik.pdf", text: "Cennik" }]);
    expect(found.contacts).toEqual(["tel:+48600100200"]);
    expect(found.links).toEqual([{ address: "/oferta", text: "Oferta" }]);
  });
  it("tells text closed until a click from text moved out of sight", () => {
    const found = page('<div style="display:none"><p>Odpowiedź</p></div><p>Widać</p><div style="position:absolute;left:-9999px">najlepszy serwis Kraków</div>');
    expect(found.blocks).toEqual([{ kind: "text", text: "Odpowiedź", closed: true }, { kind: "text", text: "Widać" }]);
    expect(found.outOfSight).toEqual(["najlepszy serwis Kraków"]);
  });
  it("ends every list on a page of 10 MB, in time", () => {
    const begun = performance.now();
    const found = page('<a href="#">x</a><p onclick>y'.repeat(350_000));
    expect(performance.now() - begun).toBeLessThan(8000);
    expect(found).toMatchObject({ cut: true });
    expect(found.notLinks).toHaveLength(100);
    expect(found.blocks.length).toBeLessThanOrEqual(3000);
    contentOf(`${"<div hidden>".repeat(400_000)}${"<a href='".repeat(100_000)}`);
    const row = performance.now();
    expect(page(`<table><tr>${"<td>x".repeat(1_000_000)}`).cut).toBe(true);
    expect(performance.now() - row).toBeLessThan(8000);
  }, 30_000);
});

describe("faqOf", () => {
  const faq = (body: string) => faqOf(page(body).blocks);
  it("reads headings, details and lists of terms", () => {
    expect(faq("<h3>Ile to kosztuje?</h3><p>200 zł.</p><details><summary>Jak długo?</summary><p>2 dni.</p></details><dl><dt>Gdzie?</dt><dd>W Krakowie.</dd></dl><h2>Kontakt</h2><p>Ulica</p>")).toEqual([{ question: "Ile to kosztuje?", answer: "200 zł." }, { question: "Jak długo?", answer: "2 dni." }, { question: "Gdzie?", answer: "W Krakowie." }]);
  });
  it("[W7.1] shows a question whose answer comes only after a click", () => {
    expect(faq('<button aria-expanded="false">Ile to kosztuje?</button><button aria-expanded="false">Jak długo?</button><h2>Dalej</h2>').map(({ answer }) => answer)).toEqual(["", ""]);
  });
  it("does not take one inviting heading for a FAQ", () => expect(faq("<h2>Masz pytania?</h2><p>Zadzwoń.</p>")).toEqual([]));
});

it("[W7.1] names the first heading that comes too deep", () => {
  expect(skippedAt(page("<h1>A</h1><h2>B</h2><h4>C</h4>").blocks)).toBe("C");
  expect(skippedAt(page("<h1>A</h1><h2>B</h2><h3>C</h3><h2>D</h2>").blocks)).toBeNull();
});
