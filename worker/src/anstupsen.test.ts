// Prüfen: node --test src/anstupsen.test.ts   (nur erfundene Aufgaben)
import { test } from "node:test";
import assert from "node:assert/strict";
import { angaben as angabenRoh, behauptetTat, nachfrage, STUFEN, vorlage, waehlen, type Zustand } from "./anstupsen.ts";
import type { Ding } from "./tagesplan.ts";
import { mitNutzer } from "./grundlagen.ts";
// Alfreds feste Texte tragen den Namen des Menschen markiert (fest`…` in grundlagen.ts). Geprüft wird, was das Modell davon liest
const gelesen = <T>(x: T): T => (typeof x === "string" ? mitNutzer(x, "Kim") : Array.isArray(x) ? x.map(gelesen)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, gelesen(v)])) : x) as T;
const angaben = (...a: Parameters<typeof angabenRoh>) => gelesen(angabenRoh(...a));

const TAG = "2026-12-16";
const JETZT = new Date("2026-12-16T11:00:00+01:00").getTime();
const MIN = 60_000;
const ding = (id: number, titel: string, mehr: Partial<Ding> = {}): Ding => ({
  id, art: "aufgabe", titel, faellig: null, wichtig: true, wichtigkeit: 2, dringend: false, vorlauf_tage: 0, naechster_schritt: null,
  dauer_min: null, verschoben: 0, verschoben_auf: null, stand: "offen", erstellt: "2026-12-10", link: null, ...mehr,
} as Ding);
const leer = (mehr: Partial<Zustand> = {}): Zustand => ({ zuletzt: 0, je: {}, ruhe: {}, ...mehr });

test("Stufe Aus erinnert nie, und zwischen zwei Erinnerungen liegt der Abstand der Stufe", () => {
  const a = [ding(1, "Steuererklärung abgeben")];
  assert.equal(waehlen(a, leer(), JETZT, 0, TAG), null);
  assert.equal(waehlen(a, leer({ zuletzt: JETZT - 170 * MIN }), JETZT, 2, TAG), null);          // Normal: alle drei Stunden
  assert.equal(waehlen(a, leer({ zuletzt: JETZT - 181 * MIN }), JETZT, 2, TAG)?.id, 1);
  assert.equal(waehlen(a, leer({ zuletzt: JETZT - 31 * MIN }), JETZT, 4, TAG)?.id, 1);          // Hartnäckig: alle 30 Minuten
});

test("Termine, Verschobenes und „später“ bleiben still, das Nächste kommt dran", () => {
  const a = [
    ding(1, "Zahnarzt", { art: "termin" }),
    ding(2, "Fahrrad reparieren", { verschoben_auf: "2026-12-17" }),
    ding(3, "Kita-Formular ausfüllen"),
    ding(4, "Versicherung anrufen"),
  ];
  assert.equal(waehlen(a, leer(), JETZT, 2, TAG)?.id, 3);
  assert.equal(waehlen(a, leer({ ruhe: { 3: JETZT + 60 * MIN } }), JETZT, 2, TAG)?.id, 4);
  assert.equal(waehlen(a, leer({ ruhe: { 3: JETZT - MIN } }), JETZT, 2, TAG)?.id, 3);           // die Ruhe ist vorbei
  assert.equal(waehlen([ding(5, "Erledigt", { stand: "erledigt" })], leer(), JETZT, 2, TAG), null);
});

test("Was eben erinnert wurde, kommt erst nach der Zeit der Stufe wieder; hartnäckig bleibt dran", () => {
  const a = [ding(3, "Kita-Formular ausfüllen"), ding(4, "Versicherung anrufen")];
  const z = leer({ zuletzt: JETZT - 61 * MIN, je: { 3: JETZT - 61 * MIN }, letzte: 3 });
  assert.equal(waehlen(a, z, JETZT, 3, TAG)?.id, 4);                       // Dranbleiben: dieselbe Sache erst nach drei Stunden
  assert.equal(waehlen(a, { ...z, zuletzt: JETZT - 31 * MIN }, JETZT, 4, TAG)?.id, 3);   // Hartnäckig: wieder dieselbe
  assert.equal(waehlen(a, { ...z, zuletzt: JETZT - 31 * MIN, ruhe: { 3: JETZT + MIN } }, JETZT, 4, TAG)?.id, 4);
});

test("Die Angaben fürs Modell enthalten nur, was Alfred weiß", () => {
  const d = ding(3, "Kita-Formular ausfüllen", { naechster_schritt: "Formular aus dem Ranzen holen", dauer_min: 15, faellig: "2026-12-17", verschoben: 2, warum: "Die Kita braucht es bis Freitag." });
  const t = angaben(d, TAG, 4, true);
  assert.match(t, /^STUFE: Hartnäckig$/m);
  assert.match(t, /^AUFGABE: Kita-Formular ausfüllen$/m);
  assert.match(t, /^NÄCHSTER SCHRITT: Formular aus dem Ranzen holen$/m);
  assert.match(t, /^WARUM: Die Kita braucht es bis Freitag\.$/m);
  assert.match(t, /^DAUER: etwa 15 Minuten$/m);
  assert.match(t, /^OFFEN SEIT: 6 Tagen$/m);
  assert.match(t, /^SCHON VERSCHOBEN: 2 mal$/m);
  assert.match(t, /^SCHON ERINNERT/m);
  assert.doesNotMatch(angaben(ding(4, "Versicherung anrufen", { erstellt: TAG }), TAG, 2, false), /DAUER|OFFEN SEIT|SCHON|WARUM/);
});

test("Ohne Modell ein schlichter Satz, und Behauptungen einer Tat fallen auf", () => {
  assert.equal(vorlage(ding(3, "Kita-Formular ausfüllen.", { naechster_schritt: "Formular holen" }), TAG), "Noch offen: Kita-Formular ausfüllen. Fang klein an: Formular holen.");
  assert.match(vorlage(ding(4, "Versicherung anrufen", { faellig: TAG }), TAG), /^Noch offen: Versicherung anrufen \(.+\)\. Fang mit fünf Minuten an\.$/);
  assert.ok(behauptetTat("Ich habe dir schon einen Entwurf vorbereitet."));
  assert.ok(behauptetTat("Den Entwurf hab ich dir hingelegt."));
  assert.ok(!behauptetTat("Das Kita-Formular wartet noch. Hol es aus dem Ranzen, das dauert zwei Minuten."));
  assert.equal(STUFEN.length, 5);
});

test("Nach „fang an“: bis zur Nachfrage still, dann fragen, und eine liegen gebliebene Nachfrage entfällt", () => {
  const ab = Date.parse("2026-12-16T10:00:00Z");
  const z: Zustand = { zuletzt: 0, je: {}, ruhe: {}, dabei: { id: 7, frage: ab + 15 * 60_000, runde: 1 } };
  assert.equal(nachfrage({ zuletzt: 0, je: {}, ruhe: {} }, ab), null);
  assert.equal(nachfrage(z, ab + 5 * 60_000), "warten");
  assert.equal(nachfrage(z, ab + 15 * 60_000), "fragen");
  assert.equal(nachfrage(z, ab + 70 * 60_000), "fragen");
  assert.equal(nachfrage(z, ab + 80 * 60_000), "verfallen");
});

test("Die Nachfrage sagt dem Modell, seit wann Kim dran ist, und erinnert nicht wie beim ersten Mal", () => {
  const d = ding(3, "Kita-Formular ausfüllen", { naechster_schritt: "Formular aus dem Ranzen holen", dauer_min: 15, verschoben: 2, erstellt: "2026-12-01" });
  const t = angaben(d, TAG, 3, true, 15);
  assert.match(t, /^ANGEFANGEN: vor 15 Minuten hat Kim damit angefangen$/m);
  assert.doesNotMatch(t, /SCHON ERINNERT|NÄCHSTER SCHRITT|DAUER|OFFEN SEIT|SCHON VERSCHOBEN/);
  assert.equal(vorlage(d, TAG, 15), "Wie weit bist du mit „Kita-Formular ausfüllen“? Fertig, oder noch fünf Minuten?");
  assert.doesNotMatch(angaben(d, TAG, 3, true), /ANGEFANGEN/);
});
