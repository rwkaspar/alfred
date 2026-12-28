// Prüfen: node --test src/wiederkehrend.test.ts   (nur erfundene Termine)
import { test } from "node:test";
import assert from "node:assert/strict";
import { abstandText, artSchluessel, aufgabeFuer, faellige, type Besuch } from "./wiederkehrend.ts";

const TAG = "2026-12-16";
const b = (art: string, tag: string, ort?: string): Besuch => ({ art, tag, titel: `${art} Termin`, ...(ort ? { ort } : {}) });

test("Was das Modell schreibt, wird ein Schlüssel; „keine“ heißt nichts", () => {
  assert.equal(artSchluessel("Friseur"), "friseur");
  assert.equal(artSchluessel(" Zahnarzt. "), "zahnarzt");
  assert.equal(artSchluessel("keine"), "");
  assert.equal(artSchluessel("Keine"), "");
  assert.equal(artSchluessel(""), "");
  assert.equal(artSchluessel(undefined), "");
});

test("Friseur alle sechs Wochen, der letzte vor sieben: fällig; mit einem Termin im Kalender: nicht", () => {
  const friseur = [b("friseur", "2026-08-25", "Salon Muster, Hauptstraße 1, Musterstadt"), b("friseur", "2026-10-06"), b("friseur", "2026-07-14")];
  const f = faellige(friseur, TAG);
  assert.equal(f.length, 1);                                           // alle sechs Wochen, der letzte vor zehn: längst dran
  assert.equal(f[0].ort, undefined);                                   // der Ort kommt vom letzten Besuch, und da stand keiner
  const neu = [b("friseur", "2026-09-01"), b("friseur", "2026-10-13"), b("friseur", "2026-10-28", "Salon Muster, Hauptstraße 1")];
  const g = faellige(neu, TAG);
  assert.equal(g.length, 1);
  assert.equal(g[0].art, "friseur");
  assert.equal(g[0].letzter, "2026-10-28");
  assert.equal(g[0].seit, 49);
  assert.equal(faellige([...neu, b("friseur", "2027-01-08")], TAG).length, 0);   // schon ausgemacht
});

test("Einmal ist keine Gewohnheit, Serien und Doppelte zählen nicht, zu lange her bleibt still", () => {
  assert.equal(faellige([b("zahnarzt", "2026-05-02")], TAG).length, 0);
  // Physio jede Woche: eine Serie, nichts zum Ausmachen
  assert.equal(faellige(["2026-10-01", "2026-10-08", "2026-10-15", "2026-10-22"].map((t) => b("massage", t)), TAG).length, 0);
  // Zwei Einträge in derselben Woche sind ein Besuch: halbjährlich, der letzte vor knapp sechs Monaten
  const zahn = faellige([b("zahnarzt", "2025-12-10"), b("zahnarzt", "2025-12-12"), b("zahnarzt", "2026-06-20")], TAG);
  assert.equal(zahn.length, 1);
  assert.equal(zahn[0].abstand, 192);
  // Viermal so lange her wie üblich: Da hat sich etwas geändert, Alfred drängelt nicht
  assert.equal(faellige([b("friseur", "2025-01-10"), b("friseur", "2025-02-20"), b("friseur", "2025-04-01")], TAG).length, 0);
});

test("Die Aufgabe: Titel, Grund und erster Schritt aus dem, was im Kalender stand", () => {
  const a = aufgabeFuer({ art: "friseur", schluessel: "friseur", letzter: "2026-10-28", abstand: 42, seit: 49, ort: "Salon Muster, Hauptstraße 1" }, TAG);
  assert.equal(a.titel, "Friseurtermin ausmachen");
  assert.match(a.warum, /^Letzter Termin \(Friseur\) am Mi 28\.10\., vor 7 Wochen\. Sonst etwa alle 6 Wochen\. Im Kalender steht noch keiner\.$/);
  assert.equal(a.naechster_schritt, "Bei Salon Muster anrufen oder online buchen");
  assert.equal(a.faellig, "2026-12-19");                  // schon über die Zeit: in drei Tagen
  assert.equal(a.quelle_id, "friseur:2026-10-28");
  assert.equal(aufgabeFuer({ art: "zahnarzt", schluessel: "zahnarzt", letzter: "2026-06-20", abstand: 190, seit: 179 }, TAG).faellig, "2026-12-27");
  assert.equal(aufgabeFuer({ art: "hausarzt check-up", schluessel: "hausarzt check-up", letzter: "2025-12-20", abstand: 365, seit: 361 }, TAG).titel,
    "Termin ausmachen: Hausarzt check-up");
  assert.equal(abstandText(42), "etwa alle 6 Wochen");
  assert.equal(abstandText(182), "etwa alle 6 Monate");
  assert.equal(abstandText(365), "etwa einmal im Jahr");
});
