// Prüft die Zeiten für das Display: node --experimental-strip-types --test src/anzeige.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { extraText, fenster, naechstesMal, wachUm, wiederAn, type Anzeige } from "./anzeige.ts";
import { ortszeit, db } from "./grundlagen.ts";

test.after(() => db.end());

const A: Anzeige = { werktags: "08:00-22:00", wochenende: "", ruhe: 10 };

test("Zeitfenster lesen", () => {
  assert.deepEqual(fenster("08:00-22:00"), [480, 1320]);
  assert.deepEqual(fenster("00:00-24:00"), [0, 1440]);
  assert.equal(fenster(""), null);
  assert.equal(fenster("22:00-08:00"), null);   // über Mitternacht gibt es nicht
  assert.equal(fenster("8-22"), null);
  assert.equal(fenster("08:00-24:30"), null);
});

test("Unter der Woche an von 8 bis 22, am Wochenende aus", () => {
  assert.equal(wachUm(A, "2026-12-08", "07:59"), false);   // Dienstag
  assert.equal(wachUm(A, "2026-12-08", "08:00"), true);
  assert.equal(wachUm(A, "2026-12-08", "21:59"), true);
  assert.equal(wachUm(A, "2026-12-08", "22:00"), false);
  assert.equal(wachUm(A, "2026-12-11", "12:00"), true);    // Freitag
  assert.equal(wachUm(A, "2026-12-12", "12:00"), false);   // Samstag
  assert.equal(wachUm(A, "2026-12-13", "12:00"), false);   // Sonntag
  assert.equal(wachUm(A, "2026-12-14", "08:00"), true);    // Montag
  assert.equal(wachUm({ ...A, wochenende: "10:00-18:00" }, "2026-12-12", "12:00"), true);
});

test("Wann das Display wieder angeht", () => {
  assert.equal(naechstesMal(A, "2026-12-08", "12:00"), null);          // läuft gerade
  assert.equal(naechstesMal(A, "2026-12-08", "06:30"), "Di 08:00");
  assert.equal(naechstesMal(A, "2026-12-08", "22:30"), "Mi 08:00");
  assert.equal(naechstesMal(A, "2026-12-11", "22:30"), "Mo 08:00");    // Freitagabend: erst am Montag
  assert.equal(naechstesMal(A, "2026-12-13", "12:00"), "Mo 08:00");
  assert.equal(naechstesMal({ werktags: "", wochenende: "", ruhe: 10 }, "2026-12-08", "12:00"), null);
});

test("Für eine Weile dunkel: Wieder an geht es zur nächsten eingestellten Zeit nach dem Ende (25.12.)", () => {
  const freitag = ortszeit("2026-12-25", "10:06");
  assert.deepEqual(wiederAn(A, ortszeit("2026-12-28", "00:00")), ortszeit("2026-12-28", "08:00"));
  assert.deepEqual(wiederAn(A, ortszeit("2026-12-28", "12:00")), ortszeit("2026-12-28", "12:00"), "mitten in der Zeit: gleich");
  assert.deepEqual(wiederAn(A, ortszeit("2026-12-26", "06:00")), ortszeit("2026-12-28", "08:00"), "am Wochenende bleibt es ohnehin aus");
  assert.equal(wiederAn({ ...A, werktags: "" }, freitag), null);
  const bis = (t: string, z: string, an = false) => ({ an, seit: freitag.getTime(), bis: ortszeit(t, z).getTime() });
  assert.equal(extraText(A, bis("2026-12-28", "06:00"), freitag), "Das Display bleibt dunkel und geht am Montag um 8:00 Uhr wieder an.");
  assert.equal(extraText(A, bis("2027-01-06", "06:00"), freitag), "Das Display bleibt dunkel und geht am Mittwoch, den 6. Januar um 8:00 Uhr wieder an.");
  assert.equal(extraText(A, bis("2026-12-25", "23:00", true), freitag), "Das Display bleibt an, bis heute um 23:00 Uhr.");
  assert.equal(extraText(A, { an: false, seit: 0, bis: null }, freitag), "Das Display bleibt dunkel, bis du etwas anderes sagst.");
  assert.equal(extraText(A, null, freitag), "");
});
