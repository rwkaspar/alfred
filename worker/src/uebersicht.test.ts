// Die Liste aller Aufgaben: was von der Seite kommt, wird geprüft, bevor es in die Datenbank geht.
import { test } from "node:test";
import assert from "node:assert/strict";
import { datumAusSeite, dringText, herkunft, titelAusSeite, vorlaufAusSeite, vorlaufText, wichtigkeitAusSeite, zumDatumAusSeite } from "./uebersicht.ts";
import type { Kandidat } from "./rangfolge.ts";

test("Ein Datum von der Seite: leer heißt keins, sonst nur Tage, die es gibt", () => {
  assert.equal(datumAusSeite(""), null);
  assert.equal(datumAusSeite(null), null);
  assert.equal(datumAusSeite(undefined), null);
  assert.equal(datumAusSeite("2026-12-21"), "2026-12-21");
  assert.equal(datumAusSeite("2028-02-29"), "2028-02-29");
  for (const falsch of ["2026-02-30", "21.12.2026", "2026-12-21'; DROP TABLE aufgabe; --", "morgen"]) assert.throws(() => datumAusSeite(falsch), falsch);
});

test("Ein Titel von der Seite: eine Zeile, nicht leer, nicht endlos", () => {
  assert.equal(titelAusSeite("  Reifen\n wechseln  "), "Reifen wechseln");
  assert.equal(titelAusSeite("x".repeat(500)).length, 200);
  assert.throws(() => titelAusSeite("   "));
  assert.throws(() => titelAusSeite(undefined));
});

test("Woher eine Aufgabe stammt, in einem Wort", () => {
  assert.equal(herkunft("notiz"), "von dir");
  assert.equal(herkunft("telegram"), "von dir");
  assert.equal(herkunft("aufgaben"), "aus deiner Liste");
  assert.equal(herkunft("gmail"), "Mail");
  assert.equal(herkunft("paperless"), "Dokument");
  assert.equal(herkunft(null), "");
});

test("Stufe und Vorlauf von der Seite: nur die festen Werte", () => {
  assert.equal(wichtigkeitAusSeite(3), 3);
  assert.equal(wichtigkeitAusSeite("1"), 1);
  assert.throws(() => wichtigkeitAusSeite(4));
  assert.throws(() => wichtigkeitAusSeite("hoch"));
  assert.equal(vorlaufAusSeite(7), 7);
  assert.throws(() => vorlaufAusSeite(5));
  assert.throws(() => vorlaufAusSeite(0));
  assert.deepEqual([1, 2, 3, 7, 14, 30].map(vorlaufText), ["1 Tag", "2 Tage", "3 Tage", "1 Woche", "2 Wochen", "1 Monat"]);
});

test("Warum etwas eilt, in einem Satz", () => {
  const k = (mehr: Partial<Kandidat>): Kandidat => ({ id: 1, art: "frist", titel: "Jahresbericht abgeben", faellig: null, wichtig: true, dringend: false,
    naechster_schritt: "", erstellt: "2026-12-01", verschoben: 0, verschoben_auf: null, ...mehr });
  const tag = "2026-12-07";
  assert.equal(dringText(k({ faellig: "2026-12-17", vorlauf_tage: 7 }), tag), "Bald dran: anfangen ab Do 10.12. (fällig Do 17.12., braucht etwa 1 Woche Vorlauf).");
  assert.equal(dringText(k({ faellig: "2026-12-17", vorlauf_tage: 14 }), tag), "Jetzt dran: fällig Do 17.12., braucht etwa 2 Wochen Vorlauf.");
  assert.equal(dringText(k({ faellig: "2026-12-31", vorlauf_tage: 3 }), tag), "Hat Zeit: anfangen ab Mo 28.12. (fällig Do 31.12., braucht etwa 3 Tage Vorlauf).");
  assert.equal(dringText(k({ faellig: "2026-12-05" }), tag), "Überfällig seit Sa 5.12.");
  // Ein Tag, an dem es dran ist: kein Vorlauf, geplant oder frühestens
  assert.equal(dringText(k({ art: "aufgabe", faellig: "2026-12-12", am_tag: true, vorziehbar: true }), tag), "Geplant für Sa 12.12., früher ginge auch.");
  assert.equal(dringText(k({ art: "aufgabe", faellig: "2026-12-12", am_tag: true }), tag), "Geht erst ab Sa 12.12.");
  assert.equal(dringText(k({ art: "aufgabe", faellig: "2026-12-07", am_tag: true }), tag), "Heute dran.");
  assert.equal(dringText(k({ faellig: tag }), tag), "Heute fällig.");
  assert.equal(dringText(k({}), tag), "Keine Frist.");
  assert.equal(dringText(k({ dringend: true }), tag), "Jemand wartet darauf.");
});

test("Wie das Datum gemeint ist, aus der Seite", () => {
  assert.deepEqual([0, 1, 2, "2"].map(zumDatumAusSeite), ["bis", "am", "erst", "erst"]);
  for (const roh of [3, -1, "x", null]) assert.throws(() => zumDatumAusSeite(roh));
});
