import { test } from "node:test";
import assert from "node:assert/strict";
import { ABLAGE_FRAGE, ablegbar, anhaengeAus, artVon, aufgabeStand, KLEINES_BILD, meldung, suche, type Teil } from "./ablage.ts";

const datei = (partId: string, filename: string, mimeType: string, size: number, headers: { name: string; value: string }[] = []): Teil =>
  ({ partId, filename, mimeType, headers, body: { size, attachmentId: `a${partId}` } });

test("artVon: die Art aus der Mail, bei octet-stream aus der Endung", () => {
  assert.equal(artVon("application/PDF; name=x", "x.pdf"), "application/pdf");
  assert.equal(artVon("application/octet-stream", "Rechnung.PDF"), "application/pdf");
  assert.equal(artVon(undefined, "scan.jpeg"), "image/jpeg");
  assert.equal(artVon("application/octet-stream", "archiv.zip"), "application/octet-stream");
});

test("anhaengeAus: Anhänge auch tief in der Mail, Bilder im Text nicht", () => {
  const mail: Teil = {
    mimeType: "multipart/mixed", parts: [
      { mimeType: "multipart/related", parts: [
        { partId: "0.0", mimeType: "text/html", filename: "", body: { size: 900, data: "eA" } },
        datei("0.1", "logo.png", "image/png", 300_000, [{ name: "Content-Disposition", value: "inline; filename=logo.png" }, { name: "Content-ID", value: "<logo>" }]),
      ] },
      datei("1", "Rechnung.pdf", "application/pdf", 80_000, [{ name: "Content-Disposition", value: "attachment" }]),
      // inline, aber ohne Content-ID: ein Anhang, den das Mailprogramm nur anders angibt
      datei("2", "Vertrag.pdf", "application/octet-stream", 120_000, [{ name: "Content-Disposition", value: "inline; filename=Vertrag.pdf" }]),
    ],
  };
  const a = anhaengeAus(mail);
  assert.deepEqual(a.map((x) => [x.teil, x.name, x.art]), [["1", "Rechnung.pdf", "application/pdf"], ["2", "Vertrag.pdf", "application/pdf"]]);
  assert.equal(a[0].anhangId, "a1");
  assert.deepEqual(anhaengeAus(undefined), []);
});

test("ablegbar: was Paperless lesen kann, keine kleinen Bilder, nichts Leeres", () => {
  const a = (art: string, groesse: number) => ({ teil: "1", name: "x", art, groesse, anhangId: "a" });
  assert.equal(ablegbar(a("application/pdf", 50_000)), true);
  assert.equal(ablegbar(a("image/jpeg", 2_000_000)), true);
  assert.equal(ablegbar(a("image/png", KLEINES_BILD - 1)), false);
  assert.equal(ablegbar(a("text/calendar", 3_000)), false);
  assert.equal(ablegbar(a("application/zip", 300_000)), false);
  assert.equal(ablegbar(a("application/pdf", 0)), false);
});

test("suche: mit Anhang, ab dem Zeitpunkt in Sekunden, ohne Werbung und Entwürfe", () => {
  const s = suche(1_766_000_000.7);
  assert.match(s, /^has:attachment after:1766000000 /);
  for (const w of ["-in:drafts", "-in:spam", "-in:trash", "-category:promotions"]) assert.ok(s.includes(w), w);
});

test("aufgabeStand: Paperless 2 und 3, abgelegt, doppelt, Fehler, wartet", () => {
  assert.deepEqual(aufgabeStand({ status: "SUCCESS", related_document: "42" }), { stand: "abgelegt", dokument: 42 });
  assert.deepEqual(aufgabeStand({ status: "success", related_document_ids: [7] }), { stand: "abgelegt", dokument: 7 });
  assert.deepEqual(aufgabeStand({ status: "success", result_data: { document_id: 9 } }), { stand: "abgelegt", dokument: 9 });
  assert.deepEqual(aufgabeStand({ status: "SUCCESS", result: "Success. New document id 12 created" }), { stand: "abgelegt", dokument: 12 });
  assert.deepEqual(aufgabeStand({ status: "FAILURE", result: "x.pdf: Not consuming x.pdf: It is a duplicate of y (#3)" }), { stand: "doppelt", dokument: null });
  assert.deepEqual(aufgabeStand({ status: "failure", result_data: { error: "Unsupported mime type" } }), { stand: "fehler", dokument: null });
  assert.deepEqual(aufgabeStand({ status: "started" }), { stand: "wartet", dokument: null });
  assert.deepEqual(aufgabeStand(undefined), { stand: "wartet", dokument: null });
});

test("meldung: Titel als Link, Betreff dazu, HTML entschärft", () => {
  const t = meldung([{ titel: "Rechnung <Strom>", betreff: "Ihre Rechnung & mehr", link: 'http://paperless.local/documents/5/details"x' }]);
  assert.match(t, /In Paperless abgelegt/);
  assert.ok(t.includes('<a href="http://paperless.local/documents/5/details%22x">Rechnung &lt;Strom&gt;</a>'));
  assert.ok(t.includes("aus der Mail „Ihre Rechnung &amp; mehr“"));
});

test("ABLAGE_FRAGE: Mail, Anhang mit Art und Größe, die anderen Anhänge", () => {
  const a = { teil: "1", name: "Rechnung.pdf", art: "application/pdf", groesse: 84_000, anhangId: "x" };
  const b = { teil: "2", name: "AGB.pdf", art: "application/pdf", groesse: 1_500_000, anhangId: "y" };
  const f = ABLAGE_FRAGE({ von: "Stadtwerke Musterstadt <rechnung@example.org>", betreff: "Ihre Rechnung", datum: "2026-12-19", text: "Anbei Ihre Rechnung." }, a, [b], "2026-12-19");
  assert.ok(f.includes("„Rechnung.pdf“ (PDF, 84 KB)"));
  assert.ok(f.includes("Weitere Anhänge: „AGB.pdf“"));
  assert.match(f, /"aufheben": "ja"/);
  assert.match(f, /"titel"/);
});
