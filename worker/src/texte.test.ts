// Prüft die Texte rund um die Schätzung: node --experimental-strip-types --test src/texte.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { aufDieListe, brauchtGegenprobe, dauerStufe, fuerAndere, gegenprobeAnwenden, FRUEHER_FRAGE, frueherText as frueherTextRoh, korrekturText, mitZumDatum, LISTE_FRAGE, NACHTEILE, pruefen, vorbereitungBis, zumDatum, type Datensatz } from "./auswerten.ts";
import { ohneDenken, kontextFuer } from "./denker.ts";
import { dauerText, faelligText, morgenBlock, morgenText, rueckblickText, type Ding } from "./tagesplan.ts";
import { db } from "./grundlagen.ts";
import { mitNutzer } from "./grundlagen.ts";
// Alfreds feste Texte tragen den Namen des Menschen markiert (fest`…` in grundlagen.ts). Geprüft wird, was das Modell davon liest
const gelesen = <T>(x: T): T => (typeof x === "string" ? mitNutzer(x, "Kim") : Array.isArray(x) ? x.map(gelesen)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, gelesen(v)])) : x) as T;
const frueherText = (...a: Parameters<typeof frueherTextRoh>) => gelesen(frueherTextRoh(...a));

test.after(() => db.end());

const ding = (mehr: Partial<Ding> = {}): Ding => ({
  id: 1, art: "aufgabe", titel: "Stromrechnung überweisen", faellig: null, wichtig: true, dringend: false, naechster_schritt: "Banking-App öffnen",
  erstellt: "2026-12-01", verschoben: 0, verschoben_auf: null, link: null, stand: "offen", dauer_min: null, ...mehr,
});
const satz = (mehr: Partial<Datensatz> = {}): Datensatz => ({
  art: "aufgabe", titel: "Stromrechnung überweisen", faellig: "", wichtig: true, dringend: false, warum: "84 Euro", naechster_schritt: "Banking-App öffnen", dauer_min: 5, vorbereitung: "", termin_am: "", ...mehr,
}) as Datensatz;

test("Schätzung in Worten", () => {
  assert.equal(dauerText(5), "5 Min");
  assert.equal(dauerText(30), "30 Min");
  assert.equal(dauerText(60), "1 Std");
  assert.equal(dauerText(120), "2 Std und mehr");
  assert.equal(dauerText(null), "");
  assert.equal(dauerText(0), "");
});

test("Nur die festen Stufen gelten als Schätzung", () => {
  assert.equal(dauerStufe(15), 15);
  assert.equal(dauerStufe("60"), 60);
  assert.equal(dauerStufe(7), 0);
  assert.equal(dauerStufe(undefined), 0);
  assert.equal(dauerStufe(-5), 0);
});

test("Schätzung nur bei Aufgaben und Fristen", () => {
  assert.equal(pruefen(satz()).dauer_min, 5);
  assert.equal(pruefen(satz({ art: "frist", dauer_min: 30 })).dauer_min, 30);
  assert.equal(pruefen(satz({ art: "termin", dauer_min: 60 })).dauer_min, 0);
  assert.equal(pruefen(satz({ art: "ablage", dauer_min: 5 })).dauer_min, 0);
  // Frist oder Tag: „am“ nur mit Datum und bei Aufgaben, dann ohne Vorlauf
  assert.equal(pruefen(satz({ faellig: "2026-12-19", zum_datum: "am", vorlauf_tage: 3 })).am_tag, true);
  assert.equal(pruefen(satz({ faellig: "2026-12-19", zum_datum: "am", vorlauf_tage: 3 })).vorlauf_tage, 0);
  assert.equal(pruefen(satz({ faellig: "2026-12-19", zum_datum: "bis", vorlauf_tage: 3 })).am_tag, false);
  assert.equal(pruefen(satz({ faellig: "2026-12-19", zum_datum: "bis", vorlauf_tage: 3 })).vorlauf_tage, 3);
  assert.equal(pruefen(satz({ faellig: "", zum_datum: "am" })).am_tag, false);
  assert.equal(pruefen(satz({ art: "termin", faellig: "2026-12-19", zum_datum: "am" })).am_tag, false);
  // Ein Tag, an dem es dran ist, ist keine Frist: aus art "frist" mit „am“ wird "aufgabe", mit „bis“ bleibt es
  assert.equal(pruefen(satz({ art: "frist", faellig: "2027-01-09", zum_datum: "am", vorlauf_tage: 14 })).art, "aufgabe");
  assert.equal(pruefen(satz({ art: "frist", faellig: "2027-01-09", zum_datum: "bis", vorlauf_tage: 14 })).art, "frist");
  // Geplanter Tag (früher ginge auch) oder frühester Tag: beides ohne Vorlauf, nur der geplante ist vorziehbar
  assert.equal(pruefen(satz({ faellig: "2027-01-09", zum_datum: "am", vorziehbar: true })).vorziehbar, true);
  const erst = pruefen(satz({ art: "frist", faellig: "2027-01-09", zum_datum: "am", vorlauf_tage: 14 }));
  assert.deepEqual([erst.am_tag, erst.vorziehbar, erst.vorlauf_tage, erst.art], [true, false, 0, "aufgabe"]);
  assert.equal(pruefen(satz({ faellig: "2027-01-09", zum_datum: "bis", vorziehbar: true })).vorziehbar, false);
  assert.match(FRUEHER_FRAGE("Fenster putzen", "2026-12-19"), /„Fenster putzen“ gemacht, für Samstag, 19\. Dezember\. Ginge das/);
  assert.equal(pruefen(satz({ dauer_min: 45 })).dauer_min, 0);
  assert.equal(pruefen({ ...satz(), dauer_min: undefined } as unknown as Datensatz).dauer_min, 0);
});

test("Der Denkmodus wird am Namen des Modells erkannt, auch bei Modellen von Hugging Face", () => {
  assert.equal(ohneDenken("gemma4:26b"), true);
  assert.equal(ohneDenken("alfred"), true);
  assert.equal(ohneDenken("qwen3.6:35b"), true);
  assert.equal(ohneDenken("hf.co/beispiel/gemma-4-26B-A4B-it-GGUF:Q5_K_M"), true);
  assert.equal(ohneDenken("hf.co/beispiel/Qwen3-8B-GGUF:Q4_K_M"), true);
  assert.equal(ohneDenken("llama3.2:3b"), false);
  assert.equal(ohneDenken("llama3.2:3b", "aus"), true);
  assert.equal(ohneDenken("gemma4:26b", "an"), false);
});

test("Vorbereitung gibt es nur zu Dingen, die anstehen", () => {
  const mit = pruefen(satz({ art: "termin", faellig: "2026-12-15", vorbereitung: " Vortrag im Verein vorbereiten ", termin_am: "2026-12-15" }));
  assert.equal(mit.vorbereitung, "Vortrag im Verein vorbereiten");
  assert.equal(mit.termin_am, "2026-12-15");
  assert.equal(pruefen(satz({ art: "ablage", vorbereitung: "Etwas vorbereiten", termin_am: "2026-12-15" })).vorbereitung, "");
  assert.equal(pruefen(satz({ vorbereitung: "", termin_am: "2026-12-15" })).termin_am, "");
  assert.equal(pruefen(satz({ titel: "Termin beim Notar bestätigen", vorbereitung: "Termin beim Notar bestätigen.", termin_am: "2026-12-15" })).vorbereitung, "");
  assert.equal(pruefen(satz({ vorbereitung: "Vortrag vorbereiten", termin_am: "nächste Woche" })).termin_am, "");
  assert.equal(pruefen({ ...satz(), vorbereitung: undefined, termin_am: undefined } as unknown as Datensatz).vorbereitung, "");
});

test("Die Vorbereitung ist am Tag vor dem Termin fällig, frühestens heute", () => {
  assert.equal(vorbereitungBis("2026-12-15", "2026-12-10"), "2026-12-14");
  assert.equal(vorbereitungBis("2026-12-11", "2026-12-10"), "2026-12-10");
  assert.equal(vorbereitungBis("2026-12-10", "2026-12-10"), "2026-12-10");
  assert.equal(vorbereitungBis("", "2026-12-10"), "");
  assert.equal(vorbereitungBis("2026-12-09", "2026-12-10"), null);
});

test("Morgennachricht nennt die Schätzung, wenn es eine gibt", () => {
  const mit = morgenText("2026-12-08", [], [ding({ dauer_min: 5, faellig: "2026-12-08" })], 0);
  assert.match(mit, /heute fällig · etwa 5 Min/);
  const ohne = morgenText("2026-12-08", [], [ding()], 0);
  assert.doesNotMatch(ohne, /etwa/);
});

test("Rückblick zählt, was über den Plan hinaus erledigt wurde", () => {
  const plan = [ding({ stand: "erledigt" }), ding({ id: 2, titel: "Zahnarzt anrufen" })];
  assert.doesNotMatch(rueckblickText(plan), /Dazu/);
  assert.match(rueckblickText(plan, 1), /Dazu hast du noch eine weitere Sache erledigt\./);
  assert.match(rueckblickText(plan, 3), /Dazu hast du noch 3 weitere Dinge erledigt\./);
  assert.match(rueckblickText([], 2), /nichts auf dem Plan\. 2 Dinge hast du trotzdem erledigt\./);
  assert.doesNotMatch(rueckblickText([], 0), /trotzdem/);
  // Die Punkte des Tages (belohnung.ts) stehen nach dem, was dazu erledigt wurde
  assert.match(rueckblickText(plan, 1, "", "🏅 Heute 30 Punkte für eine erledigte Sache."), /weitere Sache erledigt\.\n\n🏅 Heute 30 Punkte/);
  assert.match(rueckblickText([], 1, "", "🏅 Heute 20 Punkte für eine erledigte Sache."), /trotzdem erledigt\.\n\n🏅 Heute 20 Punkte/);
  assert.doesNotMatch(rueckblickText(plan), /🏅/);
  // Die Zeit am Rechner (amrechner.ts) kommt nach den Punkten, auch ohne Punkte
  assert.match(rueckblickText(plan, 0, "", "🏅 Heute 30 Punkte.", "🖥 Am Rechner heute 3 Std."), /🏅 Heute 30 Punkte\.\n\n🖥 Am Rechner heute 3 Std\./);
  assert.match(rueckblickText([], 0, "", "", "🖥 Am Rechner heute 3 Std."), /nichts auf dem Plan\.\n\n🖥 Am Rechner heute 3 Std\.\n\n/);
  assert.doesNotMatch(rueckblickText(plan), /🖥/);
});

test("Abends: was morgen ansteht, und zum Schluss die Einladung, den Kopf frei zu machen", () => {
  const block = morgenBlock(["09:30 Zahnarzt Kontrolle", "(kalender-konto gerade nicht erreichbar)"], [ding({ id: 5, titel: "Kita-Formular abgeben", dauer_min: 5 })]);
  assert.equal(block, "<b>Morgen</b>\n📅 09:30 Zahnarzt Kontrolle\n⏳ Kita-Formular abgeben · etwa 5 Min");
  assert.equal(morgenBlock([], []), "");
  assert.equal(morgenBlock(null, []), "");
  const viele = morgenBlock(["08:00 A", "09:00 B", "10:00 C", "11:00 D", "12:00 E", "13:00 F"], []);
  assert.match(viele, /11:00 D\n… und 2 weitere$/);
  const t = rueckblickText([ding({ stand: "erledigt" })], 0, block);
  assert.match(t, /Alles geklärt\. Schönen Abend!\n\n<b>Morgen<\/b>/);
  assert.match(t, /Schreib es mir, ich sortiere es ein\.$/);
  assert.match(rueckblickText([], 0), /nichts auf dem Plan\.\n\nGeht dir noch etwas im Kopf herum/);
});

test("Gegenprobe zur Liste: nur für Aufgaben, Fristen und Termine aus Mails und Dokumenten", () => {
  const d = { art: "aufgabe", titel: "Neues Gerät bei Wolkenheft angemeldet", faellig: "", wichtig: false, dringend: true, warum: "", naechster_schritt: "Anmeldung prüfen",
    dauer_min: 5, vorbereitung: "", termin_am: "" } as Datensatz;
  assert.equal(brauchtGegenprobe("mail", d), true);
  assert.equal(brauchtGegenprobe("paperless", { ...d, art: "frist" }), true);
  assert.equal(brauchtGegenprobe("mail", { ...d, art: "ablage" }), false);
  for (const eigen of ["notiz", "telegram", "aufgaben"]) assert.equal(brauchtGegenprobe(eigen, d), false, eigen);
  const weg = gegenprobeAnwenden(d, { absender: "automatische Meldung", code: true, folge: "Konto geht nicht", nachteil: "dienst" });
  assert.deepEqual([weg.art, weg.dringend, weg.naechster_schritt, weg.dauer_min, weg.titel], ["ablage", false, "", 0, d.titel]);
  assert.equal(gegenprobeAnwenden(d, { absender: "ein Mensch persönlich", code: false, folge: "Lea wartet", nachteil: "wartet" }), d);
  const auf = NACHTEILE.filter((n) => aufDieListe({ absender: "", code: false, folge: "", nachteil: n }));
  assert.deepEqual(auf, ["geld", "frist", "termin", "wartet", "sicherheit", "dienst"], "eine verpasste Gelegenheit ist kein Grund für die Liste");
  const mitCode = NACHTEILE.filter((n) => aufDieListe({ absender: "", code: true, folge: "", nachteil: n }));
  assert.deepEqual(mitCode, ["geld", "frist", "termin", "wartet"], "ein Bestätigungslink in einer echten Einladung wirft sie nicht von der Liste");
  for (const n of NACHTEILE) assert.match(LISTE_FRAGE("X"), new RegExp(`^${n} = `, "m"), n);
  assert.equal(gegenprobeAnwenden(d, null), d, "ohne Antwort bleibt es, wie es war");
  // Die Felder stehen so, dass das Modell erst überlegt und dann entscheidet (Ollama schreibt sie nach dem Alphabet)
  assert.deepEqual(["absender", "code", "folge", "nachteil"].toSorted(), ["absender", "code", "folge", "nachteil"]);
  assert.match(LISTE_FRAGE("X"), /^"code": /m);
  assert.match(LISTE_FRAGE("X"), /„X“/);
  assert.match(LISTE_FRAGE("X"), /Code/);
});

test("Alfred fragt mit dem Kontext, mit dem das Modell schon geladen ist, wenn es mehr ist als sein eigener", () => {
  assert.equal(kontextFuer(16384, 40960), 40960);   // ein anderes Programm hat es größer geladen: kein Neuladen
  assert.equal(kontextFuer(16384, 16384), 16384);
  assert.equal(kontextFuer(16384, 8192), 16384);    // kleiner reicht Alfred nicht
  assert.equal(kontextFuer(16384, 0), 16384);       // nicht geladen oder nicht zu erfahren
});

test("Stufe und Vorlauf aus dem Datensatz", () => {
  // Die Stufe des Modells gilt, wichtig folgt ihr; fehlt sie, gilt das alte wichtig als mittel
  assert.deepEqual([pruefen(satz({ wichtigkeit: 3 })).wichtigkeit, pruefen(satz({ wichtigkeit: 3 })).wichtig], [3, true]);
  assert.deepEqual([pruefen(satz({ wichtigkeit: 1 })).wichtigkeit, pruefen(satz({ wichtigkeit: 1 })).wichtig], [1, false]);
  assert.equal(pruefen(satz()).wichtigkeit, 2);
  assert.equal(pruefen(satz({ wichtig: false, wichtigkeit: 7 })).wichtigkeit, 1);
  assert.equal(pruefen(satz({ art: "ablage", wichtigkeit: 3 })).wichtigkeit, 1);
  // Vorlauf nur mit Frist, nur bei Aufgaben und Fristen, nur die festen Stufen
  assert.equal(pruefen(satz({ faellig: "2026-12-20", vorlauf_tage: 7 })).vorlauf_tage, 7);
  assert.equal(pruefen(satz({ faellig: "", vorlauf_tage: 7 })).vorlauf_tage, 0);
  assert.equal(pruefen(satz({ art: "termin", faellig: "2026-12-20", vorlauf_tage: 7 })).vorlauf_tage, 0);
  assert.equal(pruefen(satz({ faellig: "2026-12-20", vorlauf_tage: 5 })).vorlauf_tage, 0);
  assert.equal(gegenprobeAnwenden(satz({ wichtigkeit: 3 }), { absender: "", code: false, folge: "", nachteil: "keiner" }).wichtigkeit, 1);
});

test("Korrekturen als Beispiele fürs Modell", () => {
  assert.equal(korrekturText("wichtigkeit", { alt: 2, neu: 3 }), "du hattest wichtigkeit 2, richtig war 3");
  assert.equal(korrekturText("vorlauf", { alt: 3, neu: 14 }), "du hattest vorlauf_tage 3, richtig war 14");
  assert.equal(korrekturText("unwichtig", null), "war unwichtig, gehört in die ablage");
  assert.equal(korrekturText("wichtig", {}), "war wichtig");
});

test("Wessen Sache: Name aus der Anschrift, nur „andere“ gehört jemand anderem, eigene Notizen sind immer Kims (16.12.)", () => {
  const roh = { art: "frist", titel: "Beitrag prüfen", faellig: "2026-12-20", zum_datum: "bis", wichtigkeit: 2, dringend: false, vorlauf_tage: 3,
    warum: "", naechster_schritt: "", dauer_min: 15, vorbereitung: "", termin_am: "", wichtig: false } as Datensatz;
  const ihrs = pruefen({ ...roh, an: "  Frau Anna   Beispiel ", fuer: "andere" });
  assert.equal(ihrs.an, "Frau Anna Beispiel");
  assert.equal(fuerAndere("paperless", ihrs), "Frau Anna Beispiel");
  assert.equal(fuerAndere("notiz", ihrs), "");
  assert.equal(fuerAndere("paperless", pruefen({ ...roh, an: "", fuer: "andere" })), "jemand anderes");
  assert.equal(fuerAndere("paperless", pruefen({ ...roh, an: "Eheleute Beispiel", fuer: "gemeinsam" })), "");
  assert.equal(pruefen({ ...roh, fuer: "quatsch" }).fuer, "ich");
  assert.equal(brauchtGegenprobe("paperless", ihrs), false);
  assert.equal(brauchtGegenprobe("paperless", pruefen({ ...roh, fuer: "Kim" })), true);
});

test("faelligText: Frist, geplanter Tag und frühester Tag", () => {
  const geplant = { am_tag: true, vorziehbar: true }, erst = { am_tag: true, vorziehbar: false };
  assert.equal(faelligText("2026-12-17", "2026-12-16"), "morgen fällig");
  assert.equal(faelligText("2026-12-17", "2026-12-16", geplant), "für morgen geplant");
  assert.equal(faelligText("2026-12-17", "2026-12-16", erst), "erst ab morgen");
  assert.equal(faelligText("2026-12-16", "2026-12-16", geplant), "heute dran");
  assert.equal(faelligText("2026-12-16", "2026-12-16", erst), "heute dran");
  assert.equal(faelligText("2027-01-09", "2026-12-16", erst), "erst ab Sa 9.1.");
  assert.equal(faelligText("2027-01-09", "2026-12-16", geplant), "geplant für Sa 9.1.");
  assert.match(faelligText("2026-12-10", "2026-12-16", geplant), /^war für .* geplant$/);
  assert.match(faelligText("2026-12-10", "2026-12-16", erst), /^seit .* dran$/);
  assert.match(faelligText("2026-12-10", "2026-12-16"), /^überfällig/);
  assert.equal(faelligText(null, "2026-12-16", erst), "");
});

test("Derselbe Punkt früher in der Liste: Datum, erledigt und wie Kim es eingestellt hat", () => {
  assert.equal(frueherText(null), "");
  const t = frueherText({ faellig: "2026-01-10", zum_datum: "erst", erledigt: "2026-01-12", vom_nutzer: true });
  assert.match(t, /^FRÜHER SCHON IN DER LISTE: .*2026-01-10, erledigt am 2026-01-12\. Damals: zum_datum "am" \(früher geht es nicht\) \(so hat Kim es selbst eingestellt\)\.$/);
  assert.doesNotMatch(frueherText({ faellig: "2026-01-10", zum_datum: "am", erledigt: null, vom_nutzer: false }), /erledigt|eingestellt/);
  assert.equal(korrekturText("zum_datum", { alt: "bis", neu: "erst" }), 'du hattest zum_datum "bis", richtig war zum_datum "am" (früher geht es nicht)');
  assert.equal(korrekturText("zum_datum", { alt: "quatsch", neu: "am" }), 'du hattest zum_datum "bis", richtig war zum_datum "am" (früher ginge auch)');
  assert.deepEqual([zumDatum({}), zumDatum({ am_tag: true }), zumDatum({ am_tag: true, vorziehbar: true })], ["bis", "erst", "am"]);
});

test("Hat Kim denselben Punkt früher selbst eingestellt, gilt sein Wort", () => {
  const d = pruefen({ art: "frist", titel: "Haushaltsbuch umziehen", faellig: "2027-01-09", zum_datum: "bis", wichtigkeit: 2, vorlauf_tage: 14 } as Datensatz);
  const erst = mitZumDatum(d, "erst");
  assert.deepEqual([erst.art, erst.am_tag, erst.vorziehbar, erst.vorlauf_tage], ["aufgabe", true, false, 0]);
  const am = mitZumDatum(d, "am");
  assert.deepEqual([am.am_tag, am.vorziehbar], [true, true]);
  assert.equal(mitZumDatum(d, "bis").am_tag, false);
  assert.equal(mitZumDatum({ ...d, faellig: "" }, "erst").am_tag, false);
  assert.equal(mitZumDatum({ ...d, art: "termin" }, "erst").am_tag, false);
});
