import { test } from "node:test";
import assert from "node:assert/strict";
import { istWiederholung, naechstesMal, WIE_OFT, WIEDERHOLUNGEN } from "./wiederholung.ts";
import { faelligText } from "./tagesplan.ts";

test("Wöchentlich: der nächste Montag nach heute, vom Anfang der Reihe aus", () => {
  // Mo 21.12. ist der Anfang. Am selben Tag abgehakt: Mo 28.12.
  assert.equal(naechstesMal("2026-12-21", "wöchentlich", "2026-12-21"), "2026-12-28");
  // Erst am Dienstag abgehakt: trotzdem Montag, nicht Dienstag
  assert.equal(naechstesMal("2026-12-21", "wöchentlich", "2026-12-22"), "2026-12-28");
  // Zwei Wochen liegen geblieben: der nächste Montag nach heute, keine nachzuholenden
  assert.equal(naechstesMal("2026-12-21", "wöchentlich", "2027-01-05"), "2027-01-11");
});

test("Täglich und alle zwei Wochen", () => {
  assert.equal(naechstesMal("2026-12-18", "täglich", "2026-12-18"), "2026-12-19");
  assert.equal(naechstesMal("2026-12-18", "täglich", "2026-12-20"), "2026-12-21");
  assert.equal(naechstesMal("2026-12-18", "zweiwöchentlich", "2026-12-18"), "2027-01-01");
  assert.equal(naechstesMal("2026-12-18", "zweiwöchentlich", "2027-01-01"), "2027-01-15");
});

test("Monatlich bleibt am Tag, am Monatsende am letzten", () => {
  assert.equal(naechstesMal("2026-12-01", "monatlich", "2026-12-01"), "2027-01-01");
  assert.equal(naechstesMal("2027-01-31", "monatlich", "2027-01-31"), "2027-02-28");
  // Vom Anfang aus gerechnet: Nach dem Februar wieder der 31.
  assert.equal(naechstesMal("2027-01-31", "monatlich", "2027-02-28"), "2027-03-31");
  assert.equal(naechstesMal("2026-12-15", "vierteljährlich", "2026-12-20"), "2027-03-15");
  assert.equal(naechstesMal("2026-12-15", "jährlich", "2026-12-15"), "2027-12-15");
  assert.equal(naechstesMal("2028-02-29", "jährlich", "2028-03-01"), "2029-02-28");
});

test("Liegt der Anfang in der Zukunft, kommt das Mal danach", () => {
  assert.equal(naechstesMal("2026-12-28", "wöchentlich", "2026-12-28"), "2027-01-04");
});

test("Die Wörter haben verschiedene Anfänge, und jedes hat einen Satz", () => {
  const anfaenge = WIEDERHOLUNGEN.map((w) => w.slice(0, 2));
  assert.equal(new Set(anfaenge).size, anfaenge.length);
  assert.ok(!anfaenge.includes("ke"), "nicht wie „keine“");
  for (const w of WIEDERHOLUNGEN) assert.ok(WIE_OFT[w]);
  assert.ok(istWiederholung("monatlich"));
  assert.ok(!istWiederholung("keine"));
  assert.ok(!istWiederholung(""));
});

test("Das Datum sagt dazu, wie oft", () => {
  assert.equal(faelligText("2026-12-21", "2026-12-21", { am_tag: true, wiederholung: "wöchentlich" }), "heute dran, jede Woche");
  assert.equal(faelligText("2026-12-21", "2026-12-21", { am_tag: true }), "heute dran");
  assert.equal(faelligText(null, "2026-12-21", { wiederholung: "wöchentlich" }), "");
});

test("Die Wiederholung bleibt bei Aufgabe, Frist und Termin, nicht bei Ablage", async () => {
  const { pruefen } = await import("./auswerten.ts");
  const grund = { titel: "Rasen mähen", faellig: "2026-12-19", wichtig: false, dringend: false, warum: "", naechster_schritt: "", wichtigkeit: 2, vorlauf_tage: 0,
    dauer_min: 30, vorbereitung: "", termin_am: "", zum_datum: "am", wiederholung: "wöchentlich" };
  assert.equal(pruefen({ ...grund, art: "aufgabe" }).wiederholung, "wöchentlich");
  assert.equal(pruefen({ ...grund, art: "termin" }).wiederholung, "wöchentlich");
  assert.equal(pruefen({ ...grund, art: "ablage" }).wiederholung, "");
  assert.equal(pruefen({ ...grund, art: "aufgabe", wiederholung: "keine" }).wiederholung, "");
});
