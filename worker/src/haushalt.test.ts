import { test } from "node:test";
import assert from "node:assert/strict";
import { ausModell, montag, planen, tabelleAus, tabellenId, verstandenAus, welcheWoche, wocheText as wocheTextRoh, wochenwechselText as wochenwechselTextRoh, zeileText, zeilenSchluessel,
  type Bisher, type Pflicht, type Verstanden } from "./haushalt.ts";
import { mitNutzer } from "./grundlagen.ts";
// Die Proben sind für jemanden namens Kim geschrieben (die Antwortform heißt dann woche_kim). Ohne Vorstellung hieße er „Nutzer“
process.env.ALFRED_NUTZER = "Kim";
// Alfreds feste Texte tragen den Namen des Menschen markiert (fest`…` in grundlagen.ts). Geprüft wird, was das Modell davon liest
const gelesen = <T>(x: T): T => (typeof x === "string" ? mitNutzer(x, "Kim") : Array.isArray(x) ? x.map(gelesen)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, gelesen(v)])) : x) as T;
const wocheText = (...a: Parameters<typeof wocheTextRoh>) => gelesen(wocheTextRoh(...a));
const wochenwechselText = (...a: Parameters<typeof wochenwechselTextRoh>) => gelesen(wochenwechselTextRoh(...a));

// Erfundene Haushaltsaufteilung: Kim und Erika
const v = (x: Partial<Verstanden>): Verstanden => verstandenAus({ titel: "Etwas", wer: "ich", rhythmus: "wöchentlich", tag: "egal", minuten: "15", ...x }, "");
const pflicht = (s: string, x: Partial<Verstanden>): Pflicht => ({ schluessel: s, text: `Aufgabe: ${x.titel ?? s}`, v: v(x) });
const WOCHE1 = "2026-12-14";   // Montag einer „ersten“ Woche: Erika kocht

test("Tabelle: Kennung aus dem Link, Kopfzeile, leere Zeilen", () => {
  assert.equal(tabellenId("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-ab/edit?gid=0#gid=0"), "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-ab");
  assert.equal(tabellenId("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"), "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789");
  assert.equal(tabellenId("https://beispiel.de/tabelle"), null);
  assert.equal(tabellenId(""), null);
  const t = tabelleAus("Haushalt", [[], ["Aufgabe", "Wie oft", "Wer"], ["Fenster putzen", "monatlich", "Erika"], ["", "", ""], ["Altglas  wegbringen", "", "Kim"]]);
  assert.deepEqual(t.kopf, ["Aufgabe", "Wie oft", "Wer"]);
  assert.equal(t.zeilen.length, 2);
  assert.equal(zeileText(t.kopf, t.zeilen[1]), "Aufgabe: Altglas wegbringen · Wer: Kim");
  assert.notEqual(zeilenSchluessel(zeileText(t.kopf, t.zeilen[0])), zeilenSchluessel(zeileText(t.kopf, t.zeilen[1])));
});

test("Was das Modell schreibt, wird zurechtgerückt", () => {
  const r = verstandenAus({ titel: "", wer: "jemand" as never, meine_woche: "zweite", rhythmus: "ab und zu" as never, tag: "Feiertag" as never, minuten: "7" as never }, "Aufgabe: Keller");
  assert.deepEqual(r, { titel: "Aufgabe: Keller", wer: "andere", meine_woche: "keine", wer_sonst: "", rhythmus: "bei Bedarf", tag: "egal", minuten: "15" });
  assert.equal(verstandenAus({ wer: "wochenweise", meine_woche: "zweite" }, "x").meine_woche, "zweite");
});

test("Wochen wechseln sich streng ab, auch über den Jahreswechsel", () => {
  assert.equal(montag("2026-12-16"), "2026-12-14");
  assert.equal(montag("2026-12-20"), "2026-12-14", "Sonntag gehört zur Woche davor");
  assert.equal(montag("2026-12-21"), "2026-12-21");
  assert.equal(welcheWoche("2026-12-16", WOCHE1), "erste");
  assert.equal(welcheWoche("2026-12-21", WOCHE1), "zweite");
  assert.equal(welcheWoche("2026-12-31", WOCHE1), "erste", "KW 53");
  assert.equal(welcheWoche("2027-01-05", WOCHE1), "zweite", "KW 1: nicht zweimal hintereinander dieselbe");
  assert.equal(welcheWoche("2026-12-09", WOCHE1), "zweite", "auch rückwärts");
  assert.equal(welcheWoche("2026-12-02", WOCHE1), "erste");
});

test("Planen: Kims Pflichten nach Abstand, nichts Doppeltes", () => {
  const p = [
    pflicht("einkauf", { titel: "Lebensmittel einkaufen", rhythmus: "1-2 mal pro Woche" }),
    pflicht("filter", { titel: "Filter reinigen", rhythmus: "alle 1-2 Wochen" }),
    pflicht("fruehstueck", { titel: "Frühstück vorbereiten", rhythmus: "an bestimmten Wochentagen, z. B. Mo-Fr" }),
    pflicht("reparatur", { titel: "Reparaturen", rhythmus: "bei Bedarf" }),
    pflicht("fenster", { titel: "Fenster putzen", wer: "andere", wer_sonst: "Erika", rhythmus: "monatlich" }),
    pflicht("spuelen", { titel: "Spülmaschine", wer: "abwechselnd", rhythmus: "täglich" }),
    pflicht("glas", { titel: "Altglas", rhythmus: "wöchentlich", tag: "Samstag" }),
  ];
  const leer = planen(p, new Map(), "2026-12-16", WOCHE1);
  assert.deepEqual(leer.neu.map((n) => [n.titel, n.faellig]), [["Lebensmittel einkaufen", "2026-12-17"], ["Filter reinigen", "2026-12-19"], ["Altglas", "2026-12-19"]]);
  assert.equal(leer.neu[0].quelle_id, "einkauf:2026-12-16");
  assert.match(leer.neu[0].warum, /Haushaltsaufteilung.*1-2 mal pro Woche/);
  // Erst an ihrem Tag zur Wahl (vorziehen bringt nichts)
  assert.deepEqual(leer.neu.map((n) => n.amTag), [true, true, true]);

  const bisher = new Map<string, Bisher>([
    ["einkauf", { letzte: "2026-12-14", offen: [] }],                 // vor zwei Tagen: noch nicht wieder dran
    ["filter", { letzte: "2026-12-06", offen: [] }],                  // vor zehn Tagen: wieder dran
    ["glas", { letzte: null, offen: [{ id: 7, seit: "2026-12-09" }] }],   // liegt noch offen: kein zweites, und es bleibt
  ]);
  const r = planen(p, bisher, "2026-12-16", WOCHE1);
  assert.deepEqual(r.neu.map((n) => n.titel), ["Filter reinigen"]);
  assert.match(r.neu[0].warum, /zuletzt am So 6\.12\./);
  assert.deepEqual(r.ablegen, []);
  assert.deepEqual(planen(p, new Map([["einkauf", { letzte: "2026-12-12", offen: [] }]]), "2026-12-16", WOCHE1).neu.map((n) => n.titel)[0], "Lebensmittel einkaufen");
});

test("Planen: wochenweise nur in Kims Woche, danach herunter", () => {
  const p = [
    pflicht("essen", { titel: "Essen planen", wer: "wochenweise", meine_woche: "zweite", wer_sonst: "Erika", rhythmus: "wöchentlich", tag: "Montag" }),
    pflicht("wochenende", { titel: "Wochenende planen", wer: "wochenweise", meine_woche: "zweite", wer_sonst: "Erika", rhythmus: "wöchentlich", tag: "Donnerstag" }),
    pflicht("kochen", { titel: "Kochen", wer: "wochenweise", meine_woche: "zweite", wer_sonst: "Erika", rhythmus: "täglich" }),
  ];
  assert.deepEqual(planen(p, new Map(), "2026-12-16", WOCHE1).neu, [], "Erikas Woche");
  assert.deepEqual(planen(p, new Map(), "2026-12-16", null).neu, [], "ohne Wissen, welche Woche ist: nichts");
  const montags = planen(p, new Map(), "2026-12-21", WOCHE1);
  assert.deepEqual(montags.neu.map((n) => [n.titel, n.faellig, n.quelle_id]), [["Essen planen", "2026-12-21", "essen:2026-12-21"], ["Wochenende planen", "2026-12-24", "wochenende:2026-12-21"]]);
  assert.match(montags.neu[0].warum, /nächste Woche Erika/);
  assert.deepEqual(montags.neu.map((n) => n.amTag), [true, true]);
  // Wochenweise ohne festen Tag: an jedem Tag der Woche wählbar
  assert.equal(planen([pflicht("bad", { titel: "Bad putzen", wer: "wochenweise", meine_woche: "zweite", wer_sonst: "Erika", rhythmus: "wöchentlich" })], new Map(), "2026-12-21", WOCHE1).neu[0].amTag, false);
  // Erst am Mittwoch eingerichtet: Montag ist vorbei, dann ab heute
  assert.equal(planen(p, new Map(), "2026-12-23", WOCHE1).neu[0].faellig, "2026-12-23");
  // Diese Woche schon erledigt: nicht noch einmal
  assert.deepEqual(planen(p, new Map([["essen", { letzte: "2026-12-21", offen: [] }]]), "2026-12-22", WOCHE1).neu.map((n) => n.titel), ["Wochenende planen"]);
  // Kim hat es in seiner Woche liegen lassen: In Erikas Woche nimmt Alfred es herunter
  const danach = planen(p, new Map([["essen", { letzte: null, offen: [{ id: 3, seit: "2026-12-21" }] }]]), "2026-12-28", WOCHE1);
  assert.deepEqual(danach.ablegen, [3]);
  assert.deepEqual(danach.neu, []);
  // In seiner nächsten Woche wieder
  assert.deepEqual(planen(p, new Map([["essen", { letzte: "2026-12-28", offen: [] }]]), "2027-01-04", WOCHE1).neu.map((n) => n.titel), ["Essen planen", "Wochenende planen"]);
});

test("Planen: Zeilen, die aus der Tabelle verschwunden sind, nimmt Alfred herunter", () => {
  const r = planen([], new Map([["weg", { letzte: null, offen: [{ id: 9, seit: "2026-12-10" }] }]]), "2026-12-16", WOCHE1);
  assert.deepEqual(r.ablegen, [9]);
});

test("Was Alfred im Gespräch und am Morgen über die Woche weiß", () => {
  const p = [
    pflicht("einkauf", { titel: "Lebensmittel einkaufen", rhythmus: "1-2 mal pro Woche" }),
    pflicht("kochen", { titel: "Kochen", wer: "wochenweise", meine_woche: "zweite", wer_sonst: "Erika", rhythmus: "täglich" }),
    pflicht("fenster", { titel: "Fenster putzen", wer: "andere", wer_sonst: "Erika", rhythmus: "monatlich" }),
  ];
  const diese = wocheText(p, "2026-12-16", WOCHE1, "Haushalt");
  assert.match(diese, /Diese Woche \(bis Sonntag, 20\. Dezember\) ist die erste, nächste Woche die zweite\./);
  assert.match(diese, /Diese Woche bei Kim: Lebensmittel einkaufen \(1-2 mal pro Woche\)\./);
  assert.match(diese, /Diese Woche nicht bei Kim: Kochen \(Erika\)\./);
  assert.doesNotMatch(diese, /Fenster/, "Was andere machen, steht in den Unterlagen");
  assert.match(wocheText(p, "2026-12-22", WOCHE1), /bei Kim: Lebensmittel einkaufen \(1-2 mal pro Woche\); Kochen \(täglich\)/);
  assert.match(wocheText(p, "2026-12-16", null), /Welche Woche gerade ist, weißt du nicht/);
  assert.equal(wocheText([], "2026-12-16", WOCHE1), "");
  assert.equal(wochenwechselText(p, "2026-12-16", WOCHE1), "", "nur am Montag");
  assert.equal(wochenwechselText(p, "2026-12-21", WOCHE1), "WOCHENWECHSEL IM HAUSHALT: Ab heute bis Sonntag liegt bei dir: Kochen.");
  assert.equal(wochenwechselText(p, "2026-12-28", WOCHE1), "WOCHENWECHSEL IM HAUSHALT: Diese Woche nicht bei dir: Kochen (Erika).");
});

test("Die Antwort des Modells in Alfreds Namen", () => {
  assert.deepEqual(ausModell({ dauer: "30", rhythmus: "wöchentlich", tag: "Montag", titel: "Essen planen", verantwortlich: "wochenweise",
    verantwortlich_sonst: "Erika", woche_kim: "zweite" }, "x"),
    { titel: "Essen planen", wer: "wochenweise", meine_woche: "zweite", wer_sonst: "Erika", rhythmus: "wöchentlich", tag: "Montag", minuten: "30" });
  assert.equal(ausModell({ verantwortlich: "kim", woche_kim: "erste" }, "x").wer, "ich");
  assert.equal(ausModell({ verantwortlich: "kim", woche_kim: "erste" }, "x").meine_woche, "keine", "nur bei wochenweise");
});
