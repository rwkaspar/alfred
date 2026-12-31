// Prüft, was der Gesprächskern aus mehreren Bitten in einem Satz macht und wie er ein Ende liest: node --experimental-strip-types --test src/kern.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { alsVerlauf, behauptetNichts, bisWunsch, verbunden, werkzeuge, dauerAus } from "./kern.ts";
import { db } from "./grundlagen.ts";

test.after(() => db.end());

test("Im Verlauf steht, mit welchem Werkzeug Alfred etwas getan hat, nicht nur sein Satz dazu", () => {
  const w = { frage: "Spiel Jazz", antwort: "Gern, ich spiele Beispiel Jazz." }, aufrufe = [{ function: { name: "musik", arguments: { art: "musikrichtung", name: "", stil: "jazz" } } }];
  const taten = [{ frage: "Spiel Jazz", kanal: "geraet", um: 1000, aufrufe }];
  const v = alsVerlauf(w, "geraet", taten, 2000);
  assert.deepEqual(v.map((n) => n.role), ["user", "assistant", "tool"]);
  assert.deepEqual(v[1].tool_calls, aufrufe);
  assert.match(v[2].content, /Beispiel Jazz/);
  // Aus einem anderen Gespräch, zu alt oder nur geantwortet: der Satz, wie er war
  for (const [kanal, jetzt] of [["telegram", 2000], ["geraet", 1000 + 31 * 60_000]] as const) assert.deepEqual(alsVerlauf(w, kanal, taten, jetzt).map((n) => n.role), ["user", "assistant"]);
});

test("Mehrere Bitten in einem Satz: Alles kommt an, nichts doppelt (26.12.)", () => {
  const nicht = "Das Sprachgerät ist gerade nicht verbunden.";
  assert.deepEqual(verbunden([{ art: "antwort", text: `Ich klingle morgen um 7:00 Uhr. ${nicht}`, lernen: false }, { art: "antwort", text: `Ich klingle in 10 Minuten. ${nicht}`, lernen: false }]),
    [{ art: "antwort", text: `Ich klingle morgen um 7:00 Uhr. ${nicht} Ich klingle in 10 Minuten.`, lernen: false }]);
  // Was vorn auf dem Brett steht, sagt nur der letzte Haken: Nach dem ersten stimmt es schon nicht mehr
  assert.deepEqual(verbunden([{ art: "antwort", text: "„Drucker“ kommt am Montag wieder. Neu vorn auf dem Brett: „Zahnarzt“." }, { art: "antwort", text: "„Zahnarzt“ ist gestrichen. Neu vorn auf dem Brett: „Keller“." }]),
    [{ art: "antwort", text: "„Drucker“ kommt am Montag wieder. „Zahnarzt“ ist gestrichen. Neu vorn auf dem Brett: „Keller“." }]);
});

test("Mehrere Bitten: Antwort, Vergessen und Notiz bleiben getrennt, zwei Notizen werden eine", () => {
  assert.deepEqual(verbunden([{ art: "auftrag", notiz: "Am Dienstag die Pakete wegbringen." }, { art: "antwort", text: "Ich klingle um 7:30 Uhr.", lernen: false }, { art: "auftrag", notiz: "Batterien kaufen." }]),
    [{ art: "antwort", text: "Ich klingle um 7:30 Uhr.", lernen: false }, { art: "auftrag", notiz: "Am Dienstag die Pakete wegbringen.\nBatterien kaufen." }]);
  assert.deepEqual(verbunden([{ art: "vergessen", ids: [1, 2], eben: false }, { art: "vergessen", ids: [2, 3], eben: false }]), [{ art: "vergessen", ids: [1, 2, 3], eben: false }]);
  assert.deepEqual(verbunden([{ art: "stumm", text: "…" }]), [{ art: "stumm", text: "…" }]);
});

test("Bis wann: Es zählt nur, was zur Art des Endes gehört", () => {
  assert.deepEqual(bisWunsch({ bis_art: "ohne_angabe", bis_tag: "heute", bis_uhrzeit: "23:59", dauer_minuten: 0 }), { ende: "keins" });
  assert.deepEqual(bisWunsch({ bis_art: "dauer", bis_uhrzeit: "11:24", dauer_minuten: 120 }), { ende: "dauer", sekunden: 7200 });
  assert.deepEqual(bisWunsch({ bis_art: "zeitpunkt", bis_tag: "Montag", bis_uhrzeit: "00:00" }), { ende: "uhrzeit", tag: "Montag", uhrzeit: undefined }, "Mitternacht hat niemand gesagt");
  assert.deepEqual(bisWunsch({ bis_art: "zeitpunkt", bis_tag: "heute", bis_uhrzeit: "23:59" }), { ende: "uhrzeit", tag: "heute", uhrzeit: "23:59" });
  assert.deepEqual(bisWunsch({ bis_art: "zeitpunkt", bis_tag: "", bis_uhrzeit: "" }), { ende: "keins" });
  assert.deepEqual(bisWunsch({ bis_art: "widerruf", bis_tag: "heute" }), { ende: "bescheid" });
  assert.deepEqual(bisWunsch({ bis_art: "zeitpunkt", bis_tag: "heute", bis_uhrzeit: "00:00" }), { ende: "uhrzeit", tag: "heute", uhrzeit: "23:59" }, "heute bis Mitternacht ist das Ende von heute");
});

test("Bildschirm und Ruhe verlangen alle Angaben zum Ende (fehlte der Tag, galt „bis Montag“ nur bis morgen)", () => {
  for (const name of ["bildschirm", "ruhe", "dazulernen"]) {
    const p = werkzeuge().find((w) => w.function.name === name)!.function.parameters as { properties: Record<string, unknown>; required: string[] };
    assert.deepEqual([...p.required].sort(), Object.keys(p.properties).sort(), name);
  }
});

test("„Steht nicht in deinen Unterlagen“ darf Alfred nur sagen, wenn er gesucht hat (27.12.)", () => {
  assert.equal(behauptetNichts("Dazu habe ich keine Informationen in deinen Unterlagen oder Mails gefunden. Vielleicht hilft der Bericht?"), true);
  assert.equal(behauptetNichts("In deinen Mails steht nichts davon."), true);
  assert.equal(behauptetNichts("Laut deinen Unterlagen sind es 15 Jahre."), false);
  assert.equal(behauptetNichts("Das weiß ich nicht. Frag am besten in der Werkstatt."), false);
  assert.equal(behauptetNichts("Gern. Die Unterlagen fürs Audit fehlen noch. Mach dir keine Sorgen."), false);
});

test("Kern: Die Dauer eines Timers rechnet der Code", () => {
  assert.equal(dauerAus({ minuten: 45, sekunden: 0 }), 2700);
  assert.equal(dauerAus({ minuten: 1, sekunden: 30 }), 90);
  assert.equal(dauerAus({ minuten: 0, sekunden: 30 }), 30);
  assert.equal(dauerAus({ minuten: 10, sekunden: 600 }), 600);
  assert.equal(dauerAus({ sekunden: 600 }), 600);
  assert.equal(dauerAus({ minuten: 0, sekunden: 0 }), undefined);
});
