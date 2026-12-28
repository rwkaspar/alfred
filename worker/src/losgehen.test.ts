// Prüfen: node --test src/losgehen.test.ts   (nur erfundene Termine)
import { test } from "node:test";
import assert from "node:assert/strict";
import { faellig, imTermin, satz, schluesselVon, type Weg } from "./losgehen.ts";

const beginn = Date.parse("2026-12-16T10:30:00+01:00");
const weg: Weg = { beginn, titel: "Zahnarzt Kontrolle", ort: "Praxis Weißzahn, Hauptstraße 1, 12345 Musterstadt", minuten: 20 };
const min = (n: number) => n * 60_000;
// 20 Minuten Fahrt und 10 Puffer: los um 10:00, die erste Erinnerung um 9:45
const los = beginn - min(30);

test("Erst 15 Minuten vorher „gleich los“, zur Zeit „jetzt los“, und keins doppelt", () => {
  assert.deepEqual(faellig([weg], {}, los - min(16)), []);
  const erst = faellig([weg], {}, los - min(15));
  assert.equal(erst.length, 1);
  assert.equal(erst[0].stufe, 1);
  const k = schluesselVon(beginn, weg.ort);
  assert.deepEqual(faellig([weg], { [k]: { stufe: 1, beginn } }, los - min(5)), []);
  assert.equal(faellig([weg], { [k]: { stufe: 1, beginn } }, los)[0].stufe, 2);
  assert.deepEqual(faellig([weg], { [k]: { stufe: 2, beginn } }, los + min(2)), []);
  // Erst nach der Zeit gesehen (Alfred lief nicht): gleich „jetzt los“, ohne die Vorwarnung
  assert.equal(faellig([weg], {}, los + min(3))[0].stufe, 2);
  // Der Termin hat angefangen: nichts mehr
  assert.deepEqual(faellig([weg], {}, beginn), []);
});

test("Um die Ecke oder sehr weit weg: keine Erinnerung", () => {
  assert.deepEqual(faellig([{ ...weg, minuten: 2 }], {}, beginn - min(20)), []);
  assert.deepEqual(faellig([{ ...weg, minuten: 240 }], {}, beginn - min(260)), []);
});

test("Der Satz: per Telegram mit Titel und Ort, laut nur mit Uhrzeit", () => {
  const [s] = faellig([weg], {}, los - min(15));
  assert.equal(satz(s, los - min(15), false),
    "In 15 Minuten musst du los: Zahnarzt Kontrolle um 10:30 (Praxis Weißzahn). Die Fahrt dauert etwa 20 Minuten, 10 Minuten Puffer sind eingerechnet.");
  const laut = satz(s, los - min(15), true);
  assert.equal(laut, "In 15 Minuten musst du los: dein Termin um 10:30. Die Fahrt dauert etwa 20 Minuten, 10 Minuten Puffer sind eingerechnet.");
  assert.doesNotMatch(laut, /Zahnarzt|Weißzahn/);
  const [jetzt] = faellig([weg], {}, los);
  assert.match(satz(jetzt, los, false), /^Zeit zu gehen: Zahnarzt Kontrolle um 10:30/);
  assert.match(satz(jetzt, los + min(8), true), /^Du müsstest schon unterwegs sein: dein Termin um 10:30\./);
});

test("Während eines Termins mit Uhrzeit stört Alfred nicht; ganztägige zählen nicht", () => {
  const t = [{ tag: "2026-12-16", zeile: "10:30 Zahnarzt", beginn: "2026-12-16T10:30:00+01:00", ende: "2026-12-16T11:15:00+01:00" },
    { tag: "2026-12-16", zeile: "ganztägig Urlaub" }];
  assert.equal(imTermin(t, Date.parse("2026-12-16T10:45:00+01:00")), true);
  assert.equal(imTermin(t, Date.parse("2026-12-16T11:15:00+01:00")), false);
  assert.equal(imTermin(t, Date.parse("2026-12-16T09:00:00+01:00")), false);
});
