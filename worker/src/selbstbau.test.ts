// Prüfen: node --test src/selbstbau.test.ts   (nur erfundene Wünsche)
import { test } from "node:test";
import assert from "node:assert/strict";
import { BAU_FRAGE, GRENZEN, grenzeText, istBauTaste, lerntText, meldung, satzForm, schonDa, WORTE_FRAGE } from "./selbstbau.ts";

test("Die Fähigkeit als Satz: ohne Anführungszeichen und Punkt, vorn groß, nicht zu lang", () => {
  assert.equal(satzForm("„musik am Sprachgerät abspielen.“"), "Musik am Sprachgerät abspielen");
  assert.equal(satzForm("  den   Füllstand ansagen  "), "Den Füllstand ansagen");
  assert.equal(satzForm(""), "");
  assert.equal(satzForm(undefined), "");
  assert.ok(satzForm("x".repeat(400)).length <= 160);
});

test("Fehlt Alfred etwas, sagt er es in einem Satz und baut gleich los", () => {
  assert.match(lerntText(true), /^Dafür fehlt mir noch eine Fähigkeit\. Ich baue sie mir gerade/);
  // Ohne Baumeister: nur vorgemerkt, kein Versprechen
  assert.doesNotMatch(lerntText(false), /baue/);
  for (const t of [lerntText(true), lerntText(false), grenzeText("bezahlen")]) assert.ok(t.split(/\s+/).length <= 25, t);
});

test("Die Tasten des Selbstbaus stoßen sich nicht mit anderen Kürzeln", () => {
  for (const k of ["b", "bx", "be", "bv", "bz"]) assert.ok(istBauTaste(k), k);
  // „e“ (erledigt), „s“ (später), „v“ (senden) und die anderen gehören nicht dazu
  for (const k of ["e", "s", "v", "w", "a", "o", "n", "z", "h", "l", "m", "u"]) assert.ok(!istBauTaste(k), k);
});

test("Grenzen: in Kims Worten, und die Rückfrage nennt jede als Auswahl", () => {
  assert.match(grenzeText("bezahlen"), /Geld ausgeben/);
  assert.match(grenzeText("senden"), /an andere Menschen/);
  const f = BAU_FRAGE("Erinnere mich, wenn Erika Musterfrau schreibt", "Bescheid geben bei Mail von Erika Musterfrau");
  for (const g of Object.keys(GRENZEN)) assert.ok(f.includes(`"${g}"`), g);
  assert.match(f, /eine bestimmte Person/);
  // Was Alfred mit der Antwort selbst schon tun kann, ist keine fehlende Fähigkeit: eigene Frage, mit dem Gespräch davor
  assert.doesNotMatch(WORTE_FRAGE("Mach mal Muh."), /Davor im Gespräch/);
  assert.match(WORTE_FRAGE("Doch, mach es trotzdem.", "Kim: Mach mal Muh.\nAlfred: Nein."), /^Davor im Gespräch:\nKim: Mach mal Muh[^]*„Doch, mach es trotzdem\.“[^]*"reicht"/);
});

test("Gibt es den Wunsch schon, sagt Alfred, wo er steht, statt ihn noch einmal anzubieten", () => {
  const z = { id: 3, text: "Musik am Sprachgerät abspielen", grund: "" };
  assert.match(schonDa({ ...z, stand: "baut" })!, /lerne ich gerade/);
  assert.match(schonDa({ ...z, stand: "fertig" })!, /Einspielen/);
  // Der Grund ist für Claude, Kim bekommt einen Satz
  assert.doesNotMatch(schonDa({ ...z, stand: "geht_nicht", grund: "Dafür fehlt ein Lautsprecher mit Musikdienst." })!, /Lautsprecher/);
  // Abgelehnt, gescheitert, verworfen oder zurückgenommen: Dann wird er wieder angeboten
  for (const stand of ["angeboten", "nein", "gescheitert", "verworfen", "zurueckgenommen"]) assert.equal(schonDa({ ...z, stand }), null, stand);
});

test("Meldungen: fertig mit Einspielen, eingespielt mit Zurücknehmen, gescheitert mit Noch-einmal", () => {
  const w = { id: 5, text: "Musik am Sprachgerät abspielen", grund: "", bericht: "Neues Werkzeug musik, drei Tests.", hinweis: "" };
  const fertig = meldung({ ...w, stand: "fertig" })!;
  assert.equal(fertig.text, "✨ <b>Ich kann jetzt:</b> Musik am Sprachgerät abspielen. Einspielen?");
  // Zeichen mit Bedeutung in Telegram-HTML werden entschärft
  assert.match(meldung({ ...w, text: "A < B & C", stand: "fertig" })!.text, /A &lt; B &amp; C/);
  assert.deepEqual(fertig.tasten!.flat().map((t) => t.callback_data), ["be:5", "bv:5"]);
  assert.deepEqual(meldung({ ...w, stand: "eingespielt" })!.tasten!.flat().map((t) => t.callback_data), ["bz:5"]);
  // Zurücknehmen gescheitert: der Hinweis, und keine Taste, die wieder scheitert
  const klemmt = meldung({ ...w, stand: "eingespielt", hinweis: "Zurücknehmen ging nicht. Sag Claude Bescheid." })!;
  assert.match(klemmt.text, /Zurücknehmen ging nicht/);
  assert.equal(klemmt.tasten, undefined);
  const gescheitert = meldung({ ...w, stand: "gescheitert", grund: "Ein Test lief nicht." })!;
  assert.doesNotMatch(gescheitert.text, /Ein Test lief nicht/);
  assert.deepEqual(gescheitert.tasten!.flat().map((t) => t.callback_data), ["b:5"]);
  assert.match(meldung({ ...w, stand: "zurueckgenommen" })!.text, /wieder wie vorher/);
  // Ein Zwischenstand nur mit Hinweis, sonst nichts
  assert.match(meldung({ ...w, stand: "einspielen", hinweis: "Einspielen wartet kurz." })!.text, /wartet kurz/);
  assert.equal(meldung({ ...w, stand: "baut" }), null);
});
