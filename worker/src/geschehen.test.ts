// Gleichlauf: der Block „WAS GERADE LOS WAR“. Alles erfunden.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aenderungSatz, blockAus as blockAusRoh, kurz, ZEILEN, type Zeile } from "./geschehen.ts";
import { mitNutzer } from "./grundlagen.ts";
// Alfreds feste Texte tragen den Namen des Menschen markiert (fest`…` in grundlagen.ts). Geprüft wird, was das Modell davon liest
const gelesen = <T>(x: T): T => (typeof x === "string" ? mitNutzer(x, "Kim") : Array.isArray(x) ? x.map(gelesen)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, gelesen(v)])) : x) as T;
const blockAus = (...a: Parameters<typeof blockAusRoh>) => gelesen(blockAusRoh(...a));

const um = (hhmm: string) => new Date(`2026-12-16T${hhmm}:00+01:00`);

test("Gleichlauf: alle Wege in einem Verlauf, älteste zuerst", () => {
  const zeilen: Zeile[] = [
    { zeit: um("18:12"), weg: "google", text: aenderungSatz("erledigt", "Bibliotheksbuch zurückgeben") },
    { zeit: um("18:05"), weg: "telegram", von: "alfred", text: "🔔 <b>Einkaufen</b> steht noch aus &amp; dauert nur 20 Minuten." },
    { zeit: um("18:14"), weg: "geraet", von: "du", text: "🎤 Bring zurück, was ich zuletzt abgehakt habe." },
  ];
  assert.equal(blockAus(zeilen, ["Bring zurück, was ich zuletzt abgehakt habe."]),
    "WAS GERADE LOS WAR (letzte 30 Minuten, alle Wege, älteste zuerst):\n" +
    "18:05 Alfred in Telegram: 🔔 Einkaufen steht noch aus & dauert nur 20 Minuten.\n" +
    "18:12 in Google Tasks abgehakt: „Bibliotheksbuch zurückgeben“",
    "der Satz von jetzt steht unten schon als KIM SAGT JETZT");
});

test("Gleichlauf: nichts los, kein Block", () => {
  assert.equal(blockAus([]), "");
  assert.equal(blockAus([{ zeit: um("18:14"), weg: "geraet", von: "du", text: "🎤 Wie spät ist es?" }], ["Wie spät ist es?"]), "");
});

test("Gleichlauf: das GESPRÄCH BISHER fällt weg, auch wenn Alfreds Antwort dort in der gesprochenen Form steht", () => {
  const zeilen: Zeile[] = [
    { zeit: um("17:40"), weg: "geraet", von: "du", text: "🎤 Was steht heute an?" },
    { zeit: um("18:10"), weg: "geraet", von: "du", text: "🎤 Was steht heute an?" },
    { zeit: um("18:10"), weg: "geraet", von: "alfred", text: "Um 18:30 Uhr ist Training. „Einkaufen“ ist noch offen." },
    { zeit: um("18:11"), weg: "geraet", von: "du", text: "🎤 Und morgen?" },
  ];
  const b = blockAus(zeilen, ["Und morgen?", "Was steht heute an?", "Um 18 Uhr 30 ist Training. Einkaufen ist noch offen."]);
  assert.equal(b, "WAS GERADE LOS WAR (letzte 30 Minuten, alle Wege, älteste zuerst):\n17:40 Kim am Sprachgerät: Was steht heute an?",
    "nur die jüngste gleiche Zeile fällt weg, die frühere Frage bleibt");
});

test("Gleichlauf: höchstens ZEILEN Zeilen, die jüngsten, und jede kurz", () => {
  const zeilen: Zeile[] = Array.from({ length: 20 }, (_, i) => ({ zeit: um(`17:${String(30 + i).padStart(2, "0")}`), weg: "fokus", text: aenderungSatz("erledigt", `Aufgabe ${i}`) }));
  zeilen.push({ zeit: um("17:59"), weg: "telegram", von: "alfred", text: "Langer Bericht. ".repeat(40) });
  const b = blockAus(zeilen).split("\n");
  assert.equal(b.length, ZEILEN + 1);
  assert.match(b[1], /^17:39 am Brett abgehakt: „Aufgabe 9“$/);
  assert.ok(b.at(-1)!.length < 200, "ein langer Bericht wird gekürzt");
  assert.match(b.at(-1)!, /…$/);
});

test("Gleichlauf: was mit einer Aufgabe geschehen ist, als kurzer Satz", () => {
  assert.equal(aenderungSatz("morgen", "Einkaufen", "2026-12-17"), "verschoben auf Do 17.12.: „Einkaufen“");
  assert.equal(aenderungSatz("unwichtig", "Prospekt lesen"), "gestrichen: „Prospekt lesen“");
  assert.equal(aenderungSatz("zurueck", "Elternbrief unterschreiben"), "Haken zurückgenommen, wieder offen: „Elternbrief unterschreiben“");
  assert.equal(aenderungSatz("heute", "Ölwechsel"), "wieder für heute: „Ölwechsel“");
  assert.equal(kurz("  🎤 Hallo\n  Alfred  "), "Hallo Alfred");
});
