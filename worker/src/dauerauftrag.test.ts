// Daueraufträge: Tage und Zeiten rechnet der Code, das Modell sagt nur, wie Kim es meint. Alles hier ist erfunden.
import test from "node:test";
import assert from "node:assert/strict";
import { entwurf, gemeinter, istDran, naechstesMal, tageAus, wannText, zeilenLesen, zeitenAus, type Auftrag, type Plan, type Verstanden } from "./dauerauftrag.ts";
import { heute, uhrzeit } from "./grundlagen.ts";

process.env.ALFRED_NUTZER = "Kim Sommer";
const DI = new Date("2027-01-05T10:00:00+01:00"), TAG = "2027-01-05";   // ein Dienstag
const wann = (p: Plan, nach = DI) => { const d = naechstesMal(p, nach); return d && `${heute(d)} ${uhrzeit(d)}`; };
const p = (tage: string, zeiten: string[], tag: string | null = null): Plan => ({ tage, tag, zeiten });

test("Uhrzeiten aus dem Text, der Reihe nach und jede nur einmal", () => {
  assert.deepEqual(zeitenAus("18:00, 7:15 und 07:15"), ["07:15", "18:00"]);
  assert.deepEqual(zeitenAus("abends"), []);
  assert.deepEqual(zeitenAus("25:00"), []);
});

test("Tage, wie das Modell sie nennt", () => {
  assert.equal(tageAus("täglich", false, TAG)?.tage, "täglich");
  assert.equal(tageAus("", false, TAG)?.tage, "täglich");
  assert.equal(tageAus("werktags", false, TAG)?.tage, "Montag, Dienstag, Mittwoch, Donnerstag, Freitag");
  assert.equal(tageAus("Wochenende", false, TAG)?.tage, "Samstag, Sonntag");
  assert.equal(tageAus("Donnerstag und Montag", false, TAG)?.tage, "Montag, Donnerstag");
  assert.equal(tageAus("monatlich 15", false, TAG)?.tage, "monatlich 15");
  assert.equal(tageAus("monatlich am 1.", false, TAG)?.tage, "monatlich 1");
  assert.equal(tageAus("alle Jubeljahre", false, TAG), null);
  assert.deepEqual(tageAus("Freitag", true, TAG), { tage: "einmal", tag: "2027-01-08" });
  assert.deepEqual(tageAus("morgen", true, TAG), { tage: "einmal", tag: "2027-01-06" });
  assert.deepEqual(tageAus("", true, TAG), { tage: "einmal", tag: null });
  // Was die Tage selbst sagen, gilt vor „einmal ja oder nein“
  assert.deepEqual(tageAus("morgen, Mittwoch, 6. Januar", false, TAG), { tage: "einmal", tag: "2027-01-06" });
  assert.deepEqual(tageAus("Samstag, 9. Januar", true, TAG), { tage: "einmal", tag: "2027-01-09" });
  assert.deepEqual(tageAus("3. Januar", true, TAG), { tage: "einmal", tag: "2028-01-03" });
  assert.equal(tageAus("täglich", true, TAG)?.tage, "täglich");
  assert.equal(tageAus("Montag, Donnerstag", false, TAG)?.tage, "Montag, Donnerstag");
});

test("das nächste Mal", () => {
  assert.equal(wann(p("täglich", ["07:00"])), "2027-01-06 07:00");
  assert.equal(wann(p("täglich", ["09:00", "12:00", "18:00"])), "2027-01-05 12:00");
  assert.equal(wann(p("Freitag", ["17:00"])), "2027-01-08 17:00");
  assert.equal(wann(p("Dienstag", ["09:00"])), "2027-01-12 09:00");
  assert.equal(wann(p("einmal", ["09:15"], "2027-01-06")), "2027-01-06 09:15");
  assert.equal(wann(p("einmal", ["09:15"], TAG)), null);
  // Der 31. ist in kurzen Monaten der letzte Tag, und nach der Zeitumstellung bleibt es sieben Uhr
  assert.equal(wann(p("monatlich 31", ["08:00"]), new Date("2027-02-01T10:00:00+01:00")), "2027-02-28 08:00");
  assert.equal(wann(p("täglich", ["07:00"]), new Date("2027-03-27T10:00:00+01:00")), "2027-03-28 07:00");
  assert.ok(istDran(p("monatlich 31", []), "2027-04-30"));
  assert.ok(!istDran(p("monatlich 31", []), "2027-03-30"));
});

test("die Zeit in der Zusage kommt aus dem Plan, nicht vom Modell", () => {
  assert.equal(wannText(p("täglich", ["07:00"]), TAG), "Jeden Tag um 7 Uhr");
  assert.equal(wannText(p("Montag, Donnerstag", ["17:30"]), TAG), "Jeden Montag und Donnerstag um 17:30 Uhr");
  assert.equal(wannText(p("Montag, Dienstag, Mittwoch, Donnerstag, Freitag", ["09:00", "12:00"]), TAG), "Werktags um 9 und 12 Uhr");
  assert.equal(wannText(p("einmal", ["09:15"], "2027-01-06"), TAG), "Morgen um 9:15 Uhr");
  assert.equal(wannText(p("monatlich 1", ["08:00"]), TAG), "Am 1. jedes Monats um 8 Uhr");
});

const ANTWORT = `WER: Alfred
FEHLT: nichts
ANSTOSS: uhrzeit
EINMAL: nein
TAGE: Freitag
ZEITEN: 17:00
BIS:
WENN: leer
DANN: sage ich dir, was nächste Woche ansteht.`;
const v = (dazu: Partial<Verstanden>): Verstanden => ({ ...zeilenLesen(ANTWORT), ...dazu });

test("die Antwort des Modells lesen, auch mit Sternchen", () => {
  assert.deepEqual(zeilenLesen(ANTWORT), { wer: "alfred", fehlt: "nichts", anstoss: "uhrzeit", einmal: false, tage: "Freitag", zeiten: "17:00", bis: "", wenn: "", dann: "sage ich dir, was nächste Woche ansteht." });
  assert.equal(zeilenLesen("**ANSTOSS:** \"eingang\"\n**EINMAL**: ja").anstoss, "eingang");
});

test("aus dem Verstandenen wird ein Auftrag, eine Aufgabe oder ein ehrliches Nein", () => {
  const a = entwurf(v({}), DI);
  assert.ok(a.art === "auftrag");
  assert.equal(a.auftrag.text, "Jeden Freitag um 17 Uhr sage ich dir, was nächste Woche ansteht.");
  const b = entwurf(v({ anstoss: "eingang", einmal: true, tage: "", zeiten: "", wenn: "sobald dein Paket von Musterhandel zugestellt ist", dann: "sage ich dir Bescheid" }), DI);
  assert.ok(b.art === "auftrag");
  assert.equal(b.auftrag.text, "Sobald dein Paket von Musterhandel zugestellt ist, sage ich dir Bescheid.");
  const c = entwurf(v({ anstoss: "nachsehen", zeiten: "", wenn: "wenn es nachts friert", dann: "warne ich dich" }), DI);
  assert.ok(c.art === "auftrag");
  assert.equal(c.auftrag.text, "Wenn es nachts friert, warne ich dich. Dafür sehe ich jeden Tag um 8 Uhr nach.");
  assert.deepEqual(entwurf(v({ fehlt: "Heizung schalten" }), DI), { art: "fehlt", was: "Heizung schalten" });
  assert.deepEqual(entwurf(v({ wer: "kim" }), DI), { art: "aufgabe" });
  // „Jede Rechnung schreibst du mir als Aufgabe auf“: Danach ist Kim dran, aber merken und aufschreiben muss Alfred
  assert.equal(entwurf(v({ wer: "kim", anstoss: "eingang", wenn: "wenn eine Rechnung kommt", dann: "schreibe ich sie dir als Aufgabe auf" }), DI).art, "auftrag");
  const f = entwurf(v({ anstoss: "eingang", wenn: "eine Rechnung per Mail eingeht", dann: "sage ich es dir" }), DI);
  assert.ok(f.art === "auftrag");
  assert.equal(f.auftrag.text, "Wenn eine Rechnung per Mail eingeht, sage ich es dir.");
  assert.equal(entwurf(v({ anstoss: "eingang", wenn: "" }), DI).art, "unklar");
  // Einmal heute um neun ist um zehn schon vorbei: Dann fragt er, statt es still auf morgen zu legen
  assert.equal(entwurf(v({ einmal: true, tage: "heute", zeiten: "09:00" }), DI).art, "unklar");
  const d = entwurf(v({ einmal: true, tage: "", zeiten: "09:00" }), DI);
  assert.ok(d.art === "auftrag");
  assert.equal(d.auftrag.tag, "2027-01-06");
});

test("„Vergiss das mit dem Paket“ meint genau einen Auftrag oder keinen", () => {
  const a = (id: number, text: string) => ({ id, text }) as Auftrag;
  const alle = [a(1, "Sobald dein Paket zugestellt ist, sage ich dir Bescheid."), a(2, "Jeden Tag um 7 Uhr sage ich dir das Wetter.")];
  assert.equal(gemeinter("Vergiss das mit dem Paket", alle)?.id, 1);
  assert.equal(gemeinter("Vergiss das mit dem Kaffee", alle), null);
});
