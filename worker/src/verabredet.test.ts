// Prüfen: node --test src/verabredet.test.ts   (nur erfundene Termine)
import { test } from "node:test";
import assert from "node:assert/strict";
import { terminKarten, nochOffen } from "./fokus.ts";
import { behalteTermine } from "./losgehen.ts";
import { abgelehnt, type Terminzeile } from "./quellen.ts";
import type { Ding } from "./tagesplan.ts";
import { termineMit } from "./tagesplan.ts";
import { istRuf, kennung, mussHin, platz, terminAngaben, type Urteile } from "./verabredet.ts";
import { geradeFest, kalenderFaelle, lautText, minuten, tastenFuer, text, wasJetzt, zusammenlegen, type Fall } from "./zurzeit.ts";

const TAG = "2026-03-05";
const um = (hhmm: string) => Date.parse(`${TAG}T${hhmm}:00+01:00`);
const t = (hhmm: string, titel: string, mehr: Partial<Terminzeile> = {}, bis = 60): Terminzeile =>
  ({ tag: TAG, zeile: `${hhmm} ${titel}`, titel, beginn: `${TAG}T${hhmm}:00+01:00`, ende: new Date(um(hhmm) + bis * 60_000).toISOString(), ...mehr });
const urteil = (liste: [Terminzeile, "ruf" | "weg" | "eigen", boolean?][]): Urteile => Object.fromEntries(liste.map(([x, art, offen = true]) => [kennung(x), { art, offen, um: 0 }]));
const KEIN_WEG = () => null;
const d = (id: number, titel: string, uhr: string, mehr: Partial<Ding> = {}) => ({ id, titel, art: "termin", um: uhr, vorher_min: 15, link: null, ...mehr }) as Ding;

test("Gespräch oder Weg: Ein Video-Link ohne Ort ist eins, sonst zählt das Urteil, und nie erinnert keiner", () => {
  const video = t("13:00", "Kennenlernen", { link: true }), telefon = t("13:00", "Telefonat mit Karl"), arzt = t("13:00", "Vorsorge", { ort: "Hauptstraße 1, 12345 Musterstadt" });
  assert.equal(istRuf(video, {}), true);
  assert.equal(istRuf(telefon, {}), false);
  assert.equal(istRuf(telefon, urteil([[telefon, "ruf"]])), true);
  assert.equal(istRuf(arzt, urteil([[arzt, "weg"]]), true), false);
  // Einladung mit Adresse, an die der Kalender von selbst einen Link gehängt hat: Das Losgehen erinnert, wenn es den Weg kennt, sonst diese hier
  const beides = { ...arzt, link: true as const };
  assert.equal(istRuf(beides, urteil([[beides, "weg"]]), true), false);
  assert.equal(istRuf(beides, urteil([[beides, "weg"]]), false), true);
  // „Teams-Besprechung“ steht als Ort da, ist aber keiner
  const teams = t("13:00", "Runde", { ort: "Teams-Besprechung" });
  assert.equal(istRuf(teams, urteil([[teams, "ruf"]]), true), true);
  assert.equal(abgelehnt([{ self: true, responseStatus: "declined" }, { email: "k@example.org" }]), true);
  assert.equal(abgelehnt([{ self: true, responseStatus: "needsAction" }, { email: "k@example.org", responseStatus: "declined" }]), false);
  assert.equal(abgelehnt(undefined), false);
  assert.equal(istRuf({ tag: TAG, zeile: "ganztägig Urlaub", titel: "Urlaub", link: true }, {}), false);
});

test("Kennung: jede Woche derselbe Termin ist eine Frage, ein neuer Ort eine neue", () => {
  assert.equal(kennung(t("13:00", "Runde")), kennung(t("15:00", "Runde")));
  assert.notEqual(kennung(t("13:00", "Runde")), kennung(t("13:00", "Runde", { ort: "Vereinsheim" })));
  assert.match(terminAngaben(t("13:00", "Runde", { link: true, mit: "Karl" })), /UHRZEIT: 13:00 bis 14:00\nORT: nicht eingetragen\nMIT: Karl\nVIDEO-LINK: ja$/);
});

test("Erinnerung an Gespräche aus dem Kalender: wie bei denen aus Mails, ohne Tasten, und nicht mehr, wenn es vorbei ist", () => {
  const video = t("13:00", "Kennenlernen", { link: true }), arzt = t("15:00", "Vorsorge", { ort: "Hauptstraße 1" });
  const u = urteil([[arzt, "weg"]]);
  const [f, ...rest] = kalenderFaelle([video, arzt], u, (ort) => (ort ? 20 : null), um("09:00"));
  assert.equal(rest.length, 0);
  assert.deepEqual([f.titel, f.um, f.vorher_min, f.nachhaken, f.dauer_min], ["Kennenlernen", "13:00", 15, false, 60]);
  assert.equal(tastenFuer(f), undefined);
  assert.equal(text(f, "erinnern", 12 * 60 + 45), "⏰ Um 13:00 Uhr: <b>Kennenlernen</b>. Noch 15 Minuten.");
  assert.equal(kalenderFaelle([video], u, KEIN_WEG, um("13:29")).length, 1);
  assert.equal(kalenderFaelle([video], u, KEIN_WEG, um("13:30")).length, 0);      // Alfred lief nicht: danach nützt es nichts mehr
  assert.equal(kalenderFaelle([t("13:00", "Kurz", { link: true }, 10)], u, KEIN_WEG, um("13:11")).length, 0);
  // Verlegt: ein neuer Fall
  assert.notEqual(kalenderFaelle([t("14:00", "Kennenlernen", { link: true })], u, KEIN_WEG, um("09:00"))[0].id, f.id);
});

test("Termin ohne Adresse, zu dem er hin muss: einmal, eine halbe Stunde vorher (24.12.)", () => {
  const training = t("18:00", "Training"), arbeit = t("18:00", "Unterlagen ordnen"), arzt = t("18:00", "Vorsorge", { ort: "Hauptstraße 1" });
  const u = urteil([[training, "weg"], [arbeit, "eigen"], [arzt, "weg"]]);
  const [f, ...rest] = kalenderFaelle([training, arbeit], u, KEIN_WEG, um("09:00"));
  assert.equal(rest.length, 0);
  assert.deepEqual([f.titel, f.vorher_min, f.nachhaken], ["Training", 30, false]);
  const was = (uhr: string, mal = 0, zuletzt = "17:30") => wasJetzt(f, mal ? { tag: TAG, mal, zuletzt: um(zuletzt) } : undefined, TAG, minuten(uhr), um(uhr));
  assert.deepEqual([was("17:29"), was("17:30"), was("17:45", 1), was("18:00", 1), was("18:20", 1)], [null, "erinnern", null, null, null]);
  assert.equal(text(f, "erinnern", minuten("17:30")), "⏰ Um 18:00 Uhr: <b>Training</b>. Noch 30 Minuten.");
  assert.equal(lautText(f, "erinnern"), "Um 18:00 Uhr hast du einen Termin.");
  // In dieser halben Stunde stupst Alfred nichts anderes an
  assert.deepEqual(["17:29", "17:30", "18:10"].map((z) => geradeFest(f, minuten(z))), [false, true, true]);
  // Mit Adresse: das Losgehen, wenn es die Fahrzeit kennt, sonst diese Erinnerung. Nie beide, nie keine
  assert.equal(kalenderFaelle([arzt], u, () => 20, um("09:00")).length, 0);
  assert.equal(kalenderFaelle([arzt], u, KEIN_WEG, um("09:00"))[0].vorher_min, 30);
  // Kein Urteil (das Modell war nicht da): kurz vorher lieber doch erinnern, vorher nicht
  assert.deepEqual(["09:00", "17:34", "17:35"].map((z) => mussHin(training, {}, false, um(z))), [false, false, true]);
  assert.equal(mussHin(arbeit, u, false, um("17:50")), false);
  // Auf dem Brett zählt dieselbe halbe Stunde: ganz oben ab 16:30 statt 17:00
  assert.deepEqual(["16:29", "16:30"].map((z) => terminKarten([], [training], u, KEIN_WEG, TAG, um(z))[0].platz), [1, 0]);
  assert.equal(terminKarten([], [arbeit], u, KEIN_WEG, TAG, um("16:30"))[0].platz, 1);
});

test("Dieselbe Uhrzeit in Mail und Kalender: eine Nachricht, beide Titel", () => {
  const mail: Fall = { id: 7, titel: "Telefonat mit Karl", art: "termin", um: "13:00", nachhaken: false, vorher_min: 15 };
  const tablette: Fall = { id: 8, titel: "Tablette nehmen", art: "aufgabe", um: "13:00", nachhaken: true, vorher_min: 0 };
  const ruf: Fall = { id: "k:1", titel: "Kennenlernen", art: "termin", um: "13:00", nachhaken: false, vorher_min: 15 };
  const zusammen = zusammenlegen([tablette, mail], [ruf]);
  assert.deepEqual(zusammen.map((x) => [x.id, x.auch]), [[8, undefined], [7, "Kennenlernen"]]);
  assert.match(text(zusammen[1], "jetzt", 780), /Telefonat mit Karl<\/b> \(im Kalender: Kennenlernen\)/);
  // Zwei Gespräche im Kalender zur selben Zeit: keins verschwindet
  assert.equal(zusammenlegen([mail], [ruf, { ...ruf, id: "k:2", titel: "Zweites" }]).length, 2);
  assert.equal(zusammenlegen([tablette], [ruf]).length, 2);
  // Ein Weg aus der Notiz und derselbe im Kalender: auch eine. Gespräch und Weg zur selben Zeit: zwei, jede zu ihrer Zeit
  const notiz: Fall = { ...mail, titel: "Training", vorher_min: 30 }, hin: Fall = { ...ruf, id: "k:3", titel: "Sporthalle", vorher_min: 30 };
  assert.deepEqual(zusammenlegen([notiz], [hin]).map((x) => [x.id, x.auch, x.vorher_min]), [[7, "Sporthalle", 30]]);
  assert.equal(zusammenlegen([mail], [hin]).length, 2);
});

test("Auf dem Brett rückt der Termin nach oben, je näher er kommt", () => {
  const call = t("13:00", "Kennenlernen", { link: true }), u = urteil([[call, "ruf"]]);
  const wo = (hhmm: string) => terminKarten([], [call], u, KEIN_WEG, TAG, um(hhmm))[0]?.platz;
  assert.deepEqual(["08:00", "10:00", "11:00", "12:00", "12:59", "13:29", "13:30"].map(wo), [3, 2, 1, 0, 0, 0, undefined]);
  assert.equal(platz({ ab: um("13:00") }, um("09:59")), 3);
});

test("Muss er vorher los, zählt das Losgehen", () => {
  const arzt = t("13:00", "Besichtigung", { ort: "Hauptstraße 1, 12345 Musterstadt" }), u = urteil([[arzt, "weg"]]);
  const [k] = terminKarten([], [arzt], u, () => 50, TAG, um("11:00"));    // 50 Minuten Fahrt, 10 Puffer: los um 12:00
  assert.deepEqual([k.los, k.platz, k.ort], ["12:00", 0, "Hauptstraße 1"]);
  // Dasselbe ohne Adresse, aus einer Notiz: eine halbe Stunde vorher
  assert.equal(terminKarten([d(4, "Kinder abholen", "13:00", { art: "aufgabe", vorher_min: 30 })], [], {}, KEIN_WEG, TAG, um("11:30"))[0].platz, 0);
  assert.equal(terminKarten([d(4, "Telefonat", "13:00")], [], {}, KEIN_WEG, TAG, um("11:30"))[0].platz, 1);
});

test("Immer nur der nächste Termin, ein zweiter erst, wenn er auch gleich dran ist; Mail und Kalender sind eine Karte", () => {
  const a = t("10:00", "Erstes", { link: true }), b = t("10:45", "Zweites", { link: true }), c = t("17:00", "Drittes", { link: true });
  const u = urteil([[a, "ruf"], [b, "ruf"], [c, "ruf"]]);
  const titel = (hhmm: string, aufgaben: Ding[] = []) => terminKarten(aufgaben, [a, b, c], u, KEIN_WEG, TAG, um(hhmm)).map((k) => k.titel);
  assert.deepEqual(titel("08:00"), ["Erstes"]);
  assert.deepEqual(titel("09:50"), ["Erstes", "Zweites"]);
  assert.deepEqual(titel("11:20"), ["Drittes"]);
  const [k] = terminKarten([d(7, "Telefonat mit Karl", "10:00")], [a], u, KEIN_WEG, TAG, um("09:30"));
  assert.deepEqual([k.id, k.titel, k.auch], [7, "Telefonat mit Karl", "Erstes"]);
  // Abgehakt: Derselbe Termin kommt nicht aus dem Kalender wieder hervor, der nächste rückt nach
  assert.deepEqual(terminKarten([], [a, b, c], u, KEIN_WEG, TAG, um("09:30"), ["10:00"]).map((x) => x.titel), ["Zweites"]);
});

test("Vertrauliches steht am Display nicht mit Titel, auch nicht, solange das Urteil fehlt", () => {
  const x = t("13:00", "Beratungsstelle", { ort: "Hauptstraße 1" });
  for (const u of [{}, urteil([[x, "weg", false]])]) {
    const [k] = terminKarten([], [x], u, KEIN_WEG, TAG, um("12:30"));
    assert.equal(k.titel, "Termin");
    assert.doesNotMatch(JSON.stringify(k), /Beratung|Hauptstraße/);
  }
  assert.equal(terminKarten([d(7, "Telefonat", "13:00")], [x], {}, KEIN_WEG, TAG, um("12:30"))[0].auch, undefined);
});

test("Fällt der Kalender aus, bleiben die Termine von vorher", () => {
  const alt = [t("13:00", "Kennenlernen")], aus = [{ tag: TAG, zeile: "(kalender gerade nicht erreichbar)", ausfall: true as const }];
  assert.equal(behalteTermine(alt, null), alt);
  assert.equal(behalteTermine(alt, aus), alt);
  assert.equal(behalteTermine(null, aus), aus);
  assert.deepEqual(behalteTermine(alt, []), []);                             // abgesagt ist abgesagt
});

test("In der Liste der Termine steht auch, was aus einer Mail kam, nach der Uhrzeit", () => {
  const mail = [{ um: "13:00", titel: "Telefonat mit Karl" }];
  assert.deepEqual(termineMit(["ganztägig Ferien", "09:00 Runde", "17:00 Training"], mail), ["ganztägig Ferien", "09:00 Runde", "13:00 Telefonat mit Karl", "17:00 Training"]);
  assert.deepEqual(termineMit(null, mail), ["13:00 Telefonat mit Karl"]);
  assert.equal(termineMit(null, []), null);
  assert.deepEqual(termineMit(["13:00 Telefonat mit Karl"], mail), ["13:00 Telefonat mit Karl"]);
});

test("Was vorbei ist, geht aus der Terminliste; was läuft oder keine Uhrzeit hat, bleibt (23.12.)", () => {
  const liste = [t("09:00", "Runde"), t("13:00", "Workshop", {}, 180), t("17:00", "Training")], zeilen = ["ganztägig Ferien", ...liste.map((x) => x.zeile)];
  const titel = (uhr: string) => nochOffen(zeilen, liste, um(uhr))!.length;
  assert.equal(titel("08:00"), 4);
  assert.equal(titel("09:59"), 4);
  assert.equal(titel("10:00"), 3);
  assert.equal(titel("15:00"), 3);                   // der Workshop läuft noch
  assert.deepEqual(nochOffen(zeilen, liste, um("22:00")), ["ganztägig Ferien"]);
  assert.equal(nochOffen(null, [], um("22:00")), null);
  // Ohne Ende: eine halbe Stunde
  const kurz = { ...t("11:00", "Anruf"), ende: undefined };
  assert.equal(nochOffen([kurz.zeile], [kurz], um("11:29"))!.length, 1);
  assert.equal(nochOffen([kurz.zeile], [kurz], um("11:30"))!.length, 0);
});
