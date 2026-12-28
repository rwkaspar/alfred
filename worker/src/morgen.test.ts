import { test } from "node:test";
import assert from "node:assert/strict";
import { bereinigt, morgenEingabe as morgenEingabeRoh, satzPasst, satzStrom, type MorgenLage } from "./morgen.ts";
import { mitNutzer } from "./grundlagen.ts";
// Alfreds feste Texte tragen den Namen des Menschen markiert (fest`…` in grundlagen.ts). Geprüft wird, was das Modell davon liest
const gelesen = <T>(x: T): T => (typeof x === "string" ? mitNutzer(x, "Kim") : Array.isArray(x) ? x.map(gelesen)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, gelesen(v)])) : x) as T;
const morgenEingabe = (...a: Parameters<typeof morgenEingabeRoh>) => gelesen(morgenEingabeRoh(...a));

const lage = (mehr: Partial<MorgenLage> = {}): MorgenLage => ({
  tag: "2026-12-10", jetzt: "07:12",
  drei: [
    { titel: "Rückfrage der Beispiel GmbH beantworten", art: "aufgabe", frist: "heute fällig", minuten: 15, warum: "Sie wartet seit Montag", schritt: "Antwort prüfen",
      woher: "Mail von Erika Beispiel", vorarbeit: "Ich habe eine Antwort vorbereitet.", entwurf: true, erledigt: false },
    { titel: "Formular Musterkasse ausfüllen", art: "frist", frist: "morgen fällig", minuten: 30, warum: "Frist morgen", schritt: "Formular öffnen",
      woher: "Dokument in Paperless", vorarbeit: "", entwurf: false, erledigt: false },
    { titel: "Fahrrad zur Werkstatt", art: "aufgabe", frist: "", minuten: null, warum: "", schritt: "", woher: "deine Notiz", vorarbeit: "", entwurf: false, erledigt: true },
  ],
  danach: { offen: 12, dringend: 2, naechste: [{ titel: "Kita-Beitrag prüfen", frist: "", minuten: 5 }] },
  termine: ["18:00 Training"], eingang: { mails: 9, dokumente: 1, aufgaben: 2 }, wetter: "", gestern: "", stand: "x", ...mehr,
});

test("Die Angaben fürs Morgengespräch: eine Zeile je Ding, Summe nur der offenen, Vorarbeit und Entwurf ausdrücklich", () => {
  const e = morgenEingabe(lage());
  assert.match(e, /^JETZT: .*, 07:12 Uhr/);
  assert.match(e, /SEIT GESTERN ABEND: 9 neue Mails, 1 neue Dokumente in Paperless, daraus 2 neue Aufgaben\./);
  assert.match(e, /TERMINE HEUTE:\n18:00 Training/);
  assert.match(e, /1\. Rückfrage der Beispiel GmbH beantworten · Art: aufgabe · heute fällig · Dauer: etwa 15 Minuten · .* · Schon vorbereitet: Ich habe eine Antwort vorbereitet\. · Ein Antwortentwurf liegt in Kims Postfach/);
  assert.match(e, /2\. Formular Musterkasse ausfüllen · .*Schon vorbereitet: nichts$/m);
  assert.match(e, /3\. Fahrrad zur Werkstatt · schon erledigt/);
  assert.match(e, /ZUSAMMEN: etwa 45 Minuten/, "das erledigte zählt nicht mit");
  assert.match(e, /DANACH: 12 weitere offene Dinge, davon 2 wichtig und dringend\. Als Nächstes käme: Kita-Beitrag prüfen \(etwa 5 Minuten\)\./);
  assert.doesNotMatch(e, /WETTER IN|GESTERN HAST/);
  assert.match(e, /WETTER: nicht bekannt\. Sag nichts zum Wetter\./);
});

test("Gestern und Wetter kommen dazu, wenn es sie gibt; ohne Kalender steht das da", () => {
  const e = morgenEingabe(lage({ wetter: "WETTER IN Musterstadt:\nJetzt: 3 Grad, Regen", gestern: "Guten Morgen, Kim. Gestern war alles anders.", termine: null }));
  assert.match(e, /TERMINE HEUTE: kein Kalender eingerichtet/);
  assert.match(e, /WETTER IN Musterstadt/);
  assert.match(e, /GESTERN HAST DU GESAGT \(nimm heute andere Worte und einen anderen Einstieg\):\nGuten Morgen, Kim\./);
});

test("Nichts offen: Das steht ausdrücklich da", () => {
  const e = morgenEingabe(lage({ drei: [] }));
  assert.match(e, /DIE DREI AUF DEM BILDSCHIRM:\nkeine, es ist nichts offen\nZUSAMMEN: nichts mehr offen/);
});

test("Satz für Satz, während das Modell schreibt, und nichts doppelt", () => {
  const gesagt: string[] = [];
  const strom = satzStrom((s) => gesagt.push(s));
  strom('{"absicht":"antwort","antwort":"Guten Morgen, Kim. Deine Mails sind durch');
  strom('{"absicht":"antwort","antwort":"Guten Morgen, Kim. Deine Mails sind durch. Das Erste ist klein.');
  strom('{"absicht":"antwort","antwort":"Guten Morgen, Kim. Deine Mails sind durch. Das Erste ist klein."}');
  assert.deepEqual(gesagt, ["Guten Morgen, Kim.", "Deine Mails sind durch.", "Das Erste ist klein."]);
});

test("Was nicht zu den Angaben passt, sagt Alfred nicht: Entwurf ohne Entwurf, Wetter ohne Wetter", () => {
  const ohne = lage({ drei: lage().drei.map((d) => ({ ...d, entwurf: false })) });
  assert.equal(satzPasst("Er liegt als Entwurf in deinem Postfach, du musst ihn nur noch prüfen und abschicken.", ohne), false);
  assert.equal(satzPasst("Die Antwort liegt in deinem Postfach.", lage()), true, "mit Entwurf darf er es sagen");
  assert.equal(satzPasst("Erst sicherst du den Steuerentwurf.", ohne), true, "ein Entwurf im Titel ist kein Postfach");
  assert.equal(satzPasst("Draußen ist es dunkel und kalt.", lage()), false);
  assert.equal(satzPasst("Draußen regnet es den ganzen Tag.", lage({ wetter: "WETTER IN Musterstadt:\nJetzt: Regen" })), true);
  assert.equal(bereinigt("Guten Abend. Draußen ist es kalt. Sag mir, was dir im Kopf herumgeht.", lage()), "Guten Abend. Sag mir, was dir im Kopf herumgeht.");
  const gesagt: string[] = [];
  satzStrom((s) => gesagt.push(s), (s) => satzPasst(s, lage()))('{"absicht":"antwort","antwort":"Guten Abend. Es wird sonnig. Das war es."}');
  assert.deepEqual(gesagt, ["Guten Abend.", "Das war es."]);
});
