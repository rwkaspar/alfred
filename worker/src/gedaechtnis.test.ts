// Das Gedächtnis: was als Quelle zählt, wie das Modell das Gespräch liest und was von seiner Antwort übrig bleibt. Erfundene Sätze.
import { test } from "node:test";
import assert from "node:assert/strict";
import { abschrift as abschriftRoh, block as blockRoh, gelerntBlock, gemeintAus, klartext, lohnt, pruefen, regelBlock, type Zeile } from "./gedaechtnis.ts";
import { mitNutzer } from "./grundlagen.ts";
// Alfreds feste Texte tragen den Namen des Menschen markiert (fest`…` in grundlagen.ts). Geprüft wird, was das Modell davon liest
const gelesen = <T>(x: T): T => (typeof x === "string" ? mitNutzer(x, "Kim") : Array.isArray(x) ? x.map(gelesen)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, gelesen(v)])) : x) as T;
const abschrift = (...a: Parameters<typeof abschriftRoh>) => gelesen(abschriftRoh(...a));
const block = (...a: Parameters<typeof blockRoh>) => gelesen(blockRoh(...a));

test("Nur ganze Sätze von Kim lohnen das Lesen", () => {
  for (const s of ["🎤 Die Restmülltonne wird dienstags geleert.", "Mein Zahnarzt heißt Doktor Beispiel", "Vergiss nicht, morgen die Oma anzurufen."]) assert.equal(lohnt(s), true, s);
  for (const s of ["/heute", "1 erledigt", "2", "Ja genau.", "Danke dir", "🎤 Okay."])
    assert.equal(lohnt(s), false, s);
  assert.equal(klartext("🎤  Notiert: <b>Oma &amp; Opa</b>\nanrufen"), "Notiert: Oma & Opa anrufen");
});

test("Das Modell liest nur Kims Sätze als Quelle", () => {
  const z = (id: number, von: "du" | "alfred", text: string, lernen = true, gemerkt = false): Zeile => ({ id, von, text, lernen, gemerkt });
  const a = abschrift([
    z(10, "du", "Wann kommt die Mülltonne?", true, true),
    z(11, "alfred", "Dazu finde ich nichts, weder in deinen <b>Aufgaben</b> noch in deinen Unterlagen."),
    z(12, "du", "🎤 Die Restmülltonne wird dienstags geleert."),
    z(13, "alfred", "Notiert, ohne Aufgabe: <b>Restmüll dienstags</b>"),
    z(14, "du", "🎤 Und ich will morgen nicht in die Schule.", false),
    z(15, "du", "ok"),
    z(16, "du", "Mein Zahnarzt heißt Doktor Beispiel."),
  ]);
  assert.deepEqual(a.quellen, [12, 16]);
  assert.deepEqual(a.text.split("\n"), [
    "ZÄHLT NICHT: Wann kommt die Mülltonne?",
    "ALFRED: Dazu finde ich nichts, weder in deinen Aufgaben noch in deinen Unterlagen.",
    "KIM 1: Die Restmülltonne wird dienstags geleert.",
    "ALFRED: Notiert, ohne Aufgabe: Restmüll dienstags",
    "ZÄHLT NICHT: Und ich will morgen nicht in die Schule.",
    "ZÄHLT NICHT: ok",
    "KIM 2: Mein Zahnarzt heißt Doktor Beispiel.",
  ]);
});

test("Von der Antwort des Modells zählt nur, was auf einen Satz von Kim zeigt", () => {
  const roh = { wissen: [
    { aus: 1, ersetzt: 0, text: "Die Restmülltonne wird dienstags geleert." },
    { aus: 3, ersetzt: 0, text: "Das stammt aus keiner Zeile von Kim." },      // die Nummer gibt es nicht
    { aus: 0, ersetzt: 0, text: "Das hat Alfred gesagt." },
    { aus: 2, ersetzt: 2, text: "Kims Zahnarzt heißt Doktor Beispiel." },
    { aus: 2, ersetzt: 2, text: "Noch einmal dieselbe Nummer." },
    { aus: 2, ersetzt: 9, text: "Das soll etwas ersetzen, das es nicht gibt." },
    { aus: 1, ersetzt: 0, text: "Wann kommt die Tonne?" },
    { aus: 1, ersetzt: 0, text: "kurz" },
    { aus: 1, ersetzt: 0, text: "" },
    { aus: 2, ersetzt: 1, text: "" },                                             // gilt nicht mehr: löschen
    { aus: 1, ersetzt: 0, text: "die restmülltonne wird dienstags geleert." },
  ] };
  assert.deepEqual(pruefen(roh, 2, 3), [
    { aus: 1, ersetzt: 0, text: "Die Restmülltonne wird dienstags geleert." },
    { aus: 2, ersetzt: 2, text: "Kims Zahnarzt heißt Doktor Beispiel." },
    { aus: 2, ersetzt: 1, text: "" },
  ]);
  assert.deepEqual(pruefen({ wissen: "unsinn" }, 2, 0), []);
  assert.deepEqual(pruefen(null, 2, 0), []);
  assert.equal(pruefen({ wissen: Array.from({ length: 12 }, (_, i) => ({ aus: 1, ersetzt: 0, text: `Tatsache Nummer ${i} über das Haus.` })) }, 1, 0).length, 6);
});

test("Ohne Tatsachen gibt es keinen Abschnitt, mit Tatsachen hat jede ihre Nummer", () => {
  assert.equal(block([]), "");
  assert.equal(block(["Die Restmülltonne wird dienstags geleert.", "Kim trinkt seinen Kaffee schwarz."]),
    "GEDÄCHTNIS (das hat Kim dir früher gesagt):\n1. Die Restmülltonne wird dienstags geleert.\n2. Kim trinkt seinen Kaffee schwarz.");
});

test("Soll etwas weg, sucht Alfred selbst, welcher Satz gemeint ist, und löscht nichts auf Verdacht", () => {
  const alle = ["Der Zahnarzt von Kim heißt Doktor Brinkmann und sitzt in der Lindenstraße.", "Die Restmülltonne wird immer dienstags geleert.",
    "Kim trinkt seinen Kaffee schwarz und ohne Zucker.", "Kims Fahrrad steht im Keller hinter der Werkbank."].map((text, i) => ({ id: i + 1, text }));
  assert.deepEqual(gemeintAus("Das mit dem Zahnarzt geht dich eigentlich nichts an, streich das wieder.", alle), [1]);
  assert.deepEqual(gemeintAus("Lösch wieder, was ich dir über meinen Kaffee erzählt habe. Kaffee", alle), [3]);
  assert.deepEqual(gemeintAus("Die Sache mit der Mülltonne stimmt nicht mehr, die kannst du rausnehmen.", alle), [2]);
  // nichts dazu gemerkt: Es bleibt alles stehen
  assert.deepEqual(gemeintAus("Lösch bitte alles, was du über meinen Hund weißt.", alle), []);
  assert.deepEqual(gemeintAus("Das kannst du vergessen, da mache ich nicht mit.", alle), []);
  // „Kim“ steht in fast jedem Satz und sagt nicht, welcher gemeint ist
  assert.deepEqual(gemeintAus("Vergiss alles, was du über Kim weißt.", alle), []);
  // ein Wort, das auf zu viele Sätze passt, ist nicht eindeutig
  const viele = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, text: `Im Keller steht Kiste ${i + 1} mit Werkzeug.` }));
  assert.equal(gemeintAus("Lösch das mit dem Keller.", viele), null);
  const vier = [...alle, { id: 5, text: "Im Garten steht eine Regentonne." }, { id: 6, text: "Die Biotonne kommt freitags." }, { id: 7, text: "Die Papiertonne steht hinter der Garage." },
    { id: 8, text: "Die gelbe Tonne kommt alle zwei Wochen." }, { id: 9, text: "Opa heißt Karl." }, { id: 10, text: "Oma wohnt in Kiel." }, { id: 11, text: "Der Hausarzt ist Doktor Sommer." }, { id: 12, text: "Das Auto ist ein Kombi." }, { id: 13, text: "Die Heizung wird im Mai gewartet." }];
  assert.equal(gemeintAus("Streich alles zum Thema Tonne.", vier), null);
});

test("Regeln: Der Abschnitt dafür steht nur da, wenn es Regeln gibt", () => {
  assert.equal(regelBlock([]), "");
  const b = regelBlock(["Alfred legt Werbung von Möbelhäusern ab."]);
  assert.match(b, /vor/);
  assert.match(b, /- Alfred legt Werbung von Möbelhäusern ab\./);
});

test("Was Kim Alfred beigebracht hat, steht als eigener Abschnitt da, ohne Gelerntes gar nicht (26.12.)", () => {
  assert.equal(gelerntBlock([]), "");
  const b = gelesen(gelerntBlock([{ id: 7, text: "Wenn du Feierabend sagst, mache ich den Bildschirm aus.", womit: "bildschirm" }, { id: 9, text: "Wenn du etwas durch nennst, hake ich es ab." }]));
  assert.match(b, /^GELERNT \(das hat Kim dir beigebracht/);
  assert.match(b, /\n1\. Wenn du Feierabend sagst.* \[mit bildschirm\]\n2\. Wenn du etwas durch nennst/);
});
