import { test } from "node:test";
import assert from "node:assert/strict";
import { beschreiben, dauerText, gemeinte, stichwort, gestelltSatz, klingelSatz, laeuftSatz, nennen, wannText, zeitpunkt, type Wecker, naechsteUhrzeit, vielleichtUhrzeit, zielTag } from "./wecker.ts";

// Donnerstag, 10.12.2026, 18:30 Uhr in Berlin
const JETZT = new Date("2026-12-10T17:30:00Z");
const berlinZeit = (d: Date | string) => (typeof d === "string" ? d : new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" }).format(d));

test("Dauer in Worten", () => {
  assert.equal(dauerText(600), "10 Minuten");
  assert.equal(dauerText(60, true), "einer Minute");
  assert.equal(dauerText(90), "eine Minute und 30 Sekunden");
  assert.equal(dauerText(30), "30 Sekunden");
  assert.equal(dauerText(5400), "eine Stunde und 30 Minuten");
  assert.equal(dauerText(3630), "eine Stunde", "bei Stunden zählen die Sekunden nicht");
});

test("Wann es klingelt: Timer nach Dauer, Wecker nach Uhrzeit und Tag", () => {
  assert.equal(berlinZeit(zeitpunkt({ art: "timer", sekunden: 720 }, JETZT) as Date), "2026-12-10 18:42");
  assert.equal(zeitpunkt({ art: "timer" }, JETZT), "Wie lange soll der Timer laufen?");
  assert.match(String(zeitpunkt({ art: "timer", sekunden: 200_000 }, JETZT)), /Länger als einen Tag/);
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "07:15" }, JETZT) as Date), "2026-12-11 07:15", "ohne Tag: das nächste Mal");
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "19:00" }, JETZT) as Date), "2026-12-10 19:00");
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "7:15", tag: "übermorgen" }, JETZT) as Date), "2026-12-12 07:15");
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "08:00", tag: "Samstag" }, JETZT) as Date), "2026-12-12 08:00");
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "08:00", tag: "Donnerstag" }, JETZT) as Date), "2026-12-17 08:00", "heute ist es schon vorbei");
  assert.match(String(zeitpunkt({ art: "wecker", uhrzeit: "07:15", tag: "heute" }, JETZT)), /schon vorbei/);
  const nachts = new Date("2026-12-10T23:05:00Z");    // Freitag, 0:05 Uhr
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "07:15", tag: "morgen" }, nachts) as Date), "2026-12-11 07:15", "nach Mitternacht ist „morgen“ der kommende Morgen");
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "07:15", tag: "Samstag" }, nachts) as Date), "2026-12-12 07:15");
  assert.equal(zeitpunkt({ art: "wecker", uhrzeit: "25:00" }, JETZT), "Um wie viel Uhr soll ich klingeln?");
  // Ein bestimmter Tag: „am Abend vor dem Sperrmüll“
  assert.equal(berlinZeit(zeitpunkt({ art: "wecker", uhrzeit: "19:00", tag: "2027-02-19" }, JETZT) as Date), "2027-02-19 19:00");
  assert.equal(zeitpunkt({ art: "wecker", uhrzeit: "19:00", tag: "2026-12-01" }, JETZT), "An welchem Tag soll ich klingeln?", "vorbei");
  assert.equal(zeitpunkt({ art: "wecker", uhrzeit: "19:00", tag: "2026-13-45" }, JETZT), "An welchem Tag soll ich klingeln?", "gibt es nicht");
  // Sommerzeit: 7 Uhr in Berlin ist im Juli 5 Uhr Weltzeit
  assert.equal((zeitpunkt({ art: "wecker", uhrzeit: "07:00", tag: "morgen" }, new Date("2026-07-01T12:00:00Z")) as Date).toISOString(), "2026-07-02T05:00:00.000Z");
});

const timer = (id: number, minuten: number, wofuer = ""): Wecker => ({ id, art: "timer", um: new Date(JETZT.getTime() + minuten * 60_000), dauer: minuten * 60, wofuer });
const wecker = (id: number, iso: string, wofuer = ""): Wecker => ({ id, art: "wecker", um: new Date(iso), dauer: null, wofuer });

test("Was Alfred beim Stellen, Nachfragen und nach dem Klingeln sagt", () => {
  assert.equal(gestelltSatz(timer(1, 12, "die Nudeln"), JETZT), "Gern. Ich klingle in 12 Minuten, um 18:42 Uhr, für die Nudeln.");
  assert.equal(gestelltSatz(timer(1, 1), JETZT), "Gern. Ich klingle in einer Minute.");
  assert.equal(gestelltSatz(wecker(2, "2026-12-11T06:15:00Z"), JETZT), "Gern. Ich klingle morgen um 7:15 Uhr.");
  assert.equal(gestelltSatz(wecker(2, "2026-12-14T07:00:00Z", "den Zug"), JETZT), "Gern. Ich klingle am Montag um 8:00 Uhr, für den Zug.");
  assert.equal(wannText(new Date("2026-12-10T18:00:00Z"), JETZT), "heute um 19:00 Uhr");

  assert.equal(laeuftSatz([], undefined, JETZT), "Es läuft gerade kein Timer, und kein Wecker ist gestellt.");
  assert.equal(laeuftSatz([timer(1, 6.5, "die Nudeln")], "timer", JETZT), "Der Timer für die Nudeln läuft noch 7 Minuten, bis 18:36 Uhr.");
  assert.equal(laeuftSatz([wecker(2, "2026-12-11T06:15:00Z")], "timer", JETZT), "Es läuft kein Timer. Der Wecker klingelt morgen um 7:15 Uhr.");

  assert.equal(klingelSatz({ art: "timer", wofuer: "die Nudeln" }), "Die Zeit für die Nudeln ist um.");
  assert.equal(klingelSatz({ art: "wecker", wofuer: "" }, new Date("2026-12-11T06:16:00Z")), "Guten Morgen. Es ist 7:16 Uhr.");
  assert.equal(klingelSatz({ art: "wecker", wofuer: "den Anruf" }, new Date("2026-12-11T14:00:00Z")), "Es ist 15:00 Uhr, Zeit für den Anruf.");
  assert.equal(nennen(timer(3, 30), JETZT), "der Timer bis 19:00 Uhr");
  assert.equal(beschreiben(timer(1, 6.5, "die Nudeln"), JETZT), "Timer für die Nudeln: läuft noch 7 Minuten, bis 18:36 Uhr");
  assert.equal(beschreiben(wecker(2, "2026-12-11T06:15:00Z"), JETZT), "Wecker: klingelt morgen um 7:15 Uhr (Freitag, 11. Dezember, also in 13 Stunden)");
});

test("Welcher gemeint ist, wenn Kim einen löschen oder nachfragen will", () => {
  const liste = [timer(1, 10, "die Nudeln"), timer(2, 30, "das Wäscheaufhängen"), wecker(3, "2026-12-11T06:15:00Z")];
  const ids = (g: { welche: Wecker[]; genannt: boolean }) => [g.welche.map((x) => x.id), g.genannt];
  assert.deepEqual(ids(gemeinte(liste, { art: "timer", nummern: "2" })), [[2], true]);
  assert.deepEqual(ids(gemeinte(liste, { art: "timer", nummern: "1, 2", alle: true })), [[1, 2], true], "alle genannten");
  assert.deepEqual(ids(gemeinte(liste, { art: "timer", nummern: "1, 2" })), [[1, 2], false], "mehrere ohne „alle“: Alfred fragt nach");
  assert.deepEqual(ids(gemeinte([wecker(3, "2026-12-11T06:15:00Z")], { art: "timer" })), [[], false], "ein Timer ist kein Wecker");
  assert.deepEqual(ids(gemeinte(liste, { art: "timer" })), [[1, 2], false], "zwei Timer, keiner genannt: Alfred fragt nach");
  assert.deepEqual(ids(gemeinte(liste, { art: "wecker" })), [[3], false]);
  assert.deepEqual(ids(gemeinte(liste, { art: "timer", nummern: "7" })), [[1, 2], false], "eine Nummer, die es nicht gibt, zählt nicht");
  assert.deepEqual(ids(gemeinte(liste, { art: "wecker", tag: "Samstag" }, JETZT)), [[], false], "der einzige Wecker ist am Freitag");
  assert.deepEqual(ids(gemeinte(liste, { art: "wecker", tag: "morgen" }, JETZT)), [[3], false]);
  assert.deepEqual(ids(gemeinte(liste, { art: "wecker", uhrzeit: "07:15" }, JETZT)), [[3], false]);
});

test("Das Stichwort bleibt kurz, auch wenn das Modell eine Erklärung dazuschreibt", () => {
  assert.equal(stichwort("die Nudeln."), "die Nudeln");
  assert.equal(stichwort("für den Tee"), "den Tee");
  assert.equal(stichwort("dich wecken"), "", "kein Hauptwort mit Artikel");
  assert.equal(stichwort("Oma anrufen"), "");
  assert.equal(stichwort("meinen Zug"), "meinen Zug");
  assert.equal(stichwort("den Wecker"), "", "das Klingeln selbst ist kein Anlass");
  assert.equal(stichwort("den Aufbruch/das Aufwachen? *Hinweis: Da Kim nur sagte"), "den Aufbruch");
  assert.equal(stichwort("den Kuchen & die Kekse <b>"), "den Kuchen und die Kekse");
  assert.equal(stichwort("dass du heute Abend noch unbedingt die Unterlagen für die Steuer fertig machst"), "");
  assert.equal(stichwort(undefined), "");
});

test("Ein Timer über volle Stunden kann eine verhörte Uhrzeit sein", () => {
  assert.equal(vielleichtUhrzeit({ tun: "stellen", art: "timer", sekunden: 39600 }), true, "„Wecker auf Elf Ruhe“ wurde 11 Stunden");
  assert.equal(vielleichtUhrzeit({ tun: "stellen", art: "timer", sekunden: 600 }), false);
  assert.equal(vielleichtUhrzeit({ tun: "stellen", art: "timer", sekunden: 5400 }), false, "anderthalb Stunden sind keine Uhrzeit");
  assert.equal(vielleichtUhrzeit({ tun: "stellen", art: "wecker", uhrzeit: "11:00" }), false);
  assert.equal(vielleichtUhrzeit({ tun: "loeschen", art: "timer", sekunden: 7200 }), false);
  assert.equal(naechsteUhrzeit(11, "9:53"), "11:00");
  assert.equal(naechsteUhrzeit(5, "14:00"), "17:00");
  assert.equal(naechsteUhrzeit(5, "22:00"), "05:00");
  assert.equal(naechsteUhrzeit(11, "11:30"), "23:00");
  assert.equal(naechsteUhrzeit(18, "09:00"), "18:00");
});

test("Ein Tag mit Wochentag davor oder als deutsches Datum gilt auch für den Wecker", () => {
  const jetzt = new Date("2026-12-31T12:00:00Z");
  for (const roh of ["Di 05.01.2027", "Di 2027-01-05", "Dienstag, 5.1.2027", "2027-01-05", "Di", "Dienstag"]) assert.equal(zielTag(roh, "05:00", jetzt), "2027-01-05", roh);
  assert.equal(zielTag("irgendwann", "05:00", jetzt), null);
  assert.equal(zielTag("30.02.2027", "05:00", jetzt), null);
});
