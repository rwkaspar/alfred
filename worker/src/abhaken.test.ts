import { test } from "node:test";
import assert from "node:assert/strict";
import { tagStimmig } from "./grundlagen.ts";
import { ABHAK_FRAGE, ABHAK_SCHEMA, aehnlich, auswahl, dauerText, gemeinte, kalenderBlock, kandidatenBlock, nachfrage, schonDa, steckt, tagAus, vorgezogenText, weitereAus, wochenBlock, wiederText, type Kandidat, erstFragen } from "./abhaken.ts";

const d = (id: number, titel: string, faellig: string | null = null) => ({ id, titel, faellig });
const alle = [d(1, "Keller aufräumen"), d(2, "Bewerbung vorbereiten", "2026-12-11"), d(3, "Steuer abgeben", "2026-12-20"), d(4, "Oma anrufen"), d(5, "Fahrrad reparieren")];

test("Zur Wahl stehen vorn die drei vom Brett, dann die übrigen offenen, dann was heute abgehakt wurde", () => {
  const liste = auswahl([2, 4, 1], alle, [d(9, "Zahnarzt anrufen")]);
  assert.deepEqual(liste.map((x) => [x.id, x.wo]), [[2, "brett"], [4, "brett"], [1, "brett"], [3, "offen"], [5, "offen"], [9, "erledigt"]]);
  // Was nicht mehr offen ist, steht nicht als „auf dem Brett“ da
  assert.deepEqual(auswahl([7, 2], alle, []).filter((x) => x.wo === "brett").map((x) => x.id), [2]);
});

test("Aufgaben zum Thema kommen dazu, auch wenn sie in der Rangfolge weit hinten stehen", () => {
  const viele = Array.from({ length: 30 }, (_, i) => d(100 + i, `Ding ${i}`));
  const liste = auswahl([], viele, [], [129]);
  assert.equal(liste.length, 16);
  assert.equal(liste[liste.length - 1].id, 129);
});

test("Die Liste für das Modell nennt die Stelle auf dem Brett und die Frist", () => {
  const b = kandidatenBlock(auswahl([2, 4], alle, [d(9, "Zahnarzt anrufen", "2026-12-11")]), "2026-12-11");
  assert.match(b, /^AUFGABEN, DIE ALFRED ÄNDERN KANN:\n1\. Bewerbung vorbereiten · steht vorn auf dem Brett an Stelle 1 · heute fällig\n2\. Oma anrufen · steht vorn auf dem Brett an Stelle 2\n/);
  assert.match(b, /\d+\. Zahnarzt anrufen · heute abgehakt, als Letztes$/);
  assert.match(kandidatenBlock([], "2026-12-11"), /keine$/);
});

test("Die Nummer des Modells wird zur Aufgabe, sonst fragt Alfred nach", () => {
  const liste = auswahl([2, 4, 1], alle, []);
  assert.equal(gemeinte({ tun: "erledigt", nummer: "1" }, liste)?.titel, "Bewerbung vorbereiten");
  assert.equal(gemeinte({ tun: "erledigt", nummer: "Nummer 3." }, liste)?.titel, "Keller aufräumen");
  assert.equal(gemeinte({ tun: "erledigt" }, liste), null);
  assert.equal(gemeinte({ tun: "erledigt", nummer: "keine" }, liste), null);
  assert.equal(gemeinte({ tun: "erledigt", nummer: "0" }, liste), null);
  assert.equal(gemeinte({ tun: "erledigt", nummer: "42" }, liste), null);
  assert.equal(gemeinte({ tun: "erledigt", nummer: 2 }, liste)?.titel, "Oma anrufen");
  // Der Name, den das Modell nennt, zählt vor einer kaputten Nummer
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "Zahnarzt anrufen", nummer: "," }, auswahl([], [...alle, d(8, "Zahnarzt anrufen")], []))?.id, 8);
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "keller aufräumen!", nummer: 0 }, liste)?.id, 1);
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "das Fahrrad", nummer: 0 }, liste), null);
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "Fahrrad", nummer: 0 }, liste)?.id, 5);
  // Passt das Genannte zu zwei Aufgaben, fragt Alfred nach
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "anrufen", nummer: 0 }, auswahl([], [...alle, d(8, "Zahnarzt anrufen")], [])), null);
  assert.equal(nachfrage(liste), "Welche Aufgabe meinst du? Vorn stehen „Bewerbung vorbereiten“, „Oma anrufen“ und „Keller aufräumen“.");
  assert.equal(nachfrage([]), "Welche Aufgabe meinst du? Sag mir einfach ihren Namen.");
});

test("Die Rückfrage kennt Verhörer und das Zurücknehmen", () => {
  assert.match(ABHAK_FRAGE, /"Werbung" statt "Bewerbung"/);
  assert.deepEqual(ABHAK_SCHEMA.properties.tun.enum, ["erledigt", "verschieben", "weg", "ausfallen", "zurueck", "keins"]);
  // "gemeint" steht im Alphabet vor "nummer" und "tun": Ollama schreibt in dieser Reihenfolge
  assert.deepEqual(Object.keys(ABHAK_SCHEMA.properties), [...Object.keys(ABHAK_SCHEMA.properties)].sort());
});

test("Verschobene stehen zur Wahl, mit dem Tag, bis zu dem sie warten", () => {
  const liste = auswahl([2], alle, [d(9, "Zahnarzt anrufen")], [], [{ ...d(7, "Nachhaken zum Stand"), bis: "2026-12-17" }, { ...d(2, "Bewerbung vorbereiten"), bis: "2026-12-17" }]);
  assert.deepEqual(liste.slice(-2).map((x) => [x.id, x.wo]), [[7, "verschoben"], [9, "erledigt"]]);
  assert.match(kandidatenBlock(liste, "2026-12-16"), /\d+\. Nachhaken zum Stand · verschoben auf Do 17\.12\.\n/);
});

test("Passt der Name des Modells nicht zur Nummer, nimmt Alfred nicht die Nummer (16.12.)", () => {
  // Nachgestellt: Die gemeinte Aufgabe stand nicht zur Wahl, das Modell nannte sie trotzdem, dazu die Nummer einer anderen
  const liste = auswahl([3, 1], alle, []);
  assert.equal(gemeinte({ tun: "verschieben", gemeint: "Nachhaken beim Vermieter", nummer: 1 }, liste), null);
  // Verhört, aber erkennbar dieselbe: Die Nummer gilt
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "Werbung", nummer: 4 }, auswahl([], alle, []))?.id, 2);
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "Steuer", nummer: 1 }, liste)?.id, 3);
  // Ohne Namen, oder nur „die“: Die Nummer gilt
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "", nummer: 2 }, liste)?.id, 1);
  assert.equal(gemeinte({ tun: "erledigt", gemeint: "die", nummer: 2 }, liste)?.id, 1);
  assert.equal(aehnlich("Müll", "Müllabfuhr anrufen"), true);
  assert.equal(aehnlich("Nachhaken beim Vermieter", "Mahnung Stadtwerke klären"), false);
});

test("Bis wann: Das Modell nennt den Tag aus dem Kalender, der Code prüft ihn nur", () => {
  const mi = "2026-12-16";
  const k = kalenderBlock(mi);
  assert.match(k, /heute ist Mi 2026-12-16/);
  assert.match(k, /diese Woche: Do 2026-12-17 \(morgen\), Fr 2026-12-18, Sa 2026-12-19, So 2026-12-20/);
  assert.match(k, /nächste Woche: Mo 2026-12-21, Di 2026-12-22, Mi 2026-12-23 \(in einer Woche\), Do 2026-12-24/);
  assert.match(k, /Mi 2026-12-30 \(in 2 Wochen\)/);
  assert.match(k, /übernächste Woche: Mo 2026-12-28/);
  assert.match(k, /Woche ab Mo 4\.1\.: Mo 2027-01-04/);
  // Am Sonntag hat „diese Woche“ keinen Tag mehr: keine leere Zeile
  assert.doesNotMatch(kalenderBlock("2026-12-20"), /diese Woche/);
  assert.equal(tagAus("2026-12-21", mi), "2026-12-21");
  assert.equal(tagAus(" 2027-01-04 ", mi), "2027-01-04");
  assert.equal(tagAus("2026-12-16", mi), null);   // heute ist kein Verschieben
  assert.equal(tagAus("2026-12-16", mi, true), "2026-12-16");   // aber ein Vorziehen
  assert.equal(tagAus("2026-12-15", mi, true), null);
  assert.equal(tagAus("2026-12-01", mi), null);
  assert.equal(tagAus("2026-02-31", mi), null);
  assert.equal(tagAus("nächste Woche", mi), null);
  assert.equal(tagAus("", mi), null);
  assert.equal(wiederText("2026-12-17", mi), "morgen");
  assert.equal(wiederText("2026-12-21", mi), "am Montag");
  assert.equal(wiederText("2026-12-30", mi), "am Mittwoch, 30. Dezember");
});

test("Weitere Aufgaben: dieselbe Sache doppelt oder mehrere in einem Satz, ohne die gemeinte und ohne doppelte", () => {
  const liste = [
    { id: 1, titel: "Einkaufen", faellig: "2026-12-21", wo: "brett" },
    { id: 2, titel: "Einkaufen (Lebensmittel)", faellig: "2026-12-17", wo: "offen" },
    { id: 3, titel: "Friseur anrufen", faellig: null, wo: "offen" },
  ] as any[];
  const k = liste[0];
  assert.deepEqual(weitereAus({ tun: "verschieben", weitere: "Einkaufen (Lebensmittel)" }, liste, k).map((x) => x.id), [2]);
  assert.deepEqual(weitereAus({ tun: "verschieben", weitere: "Einkaufen (Lebensmittel) | Friseur anrufen | Einkaufen" }, liste, k).map((x) => x.id), [2, 3]);
  assert.deepEqual(weitereAus({ tun: "verschieben", weitere: "" }, liste, k), []);
  assert.deepEqual(weitereAus({ tun: "verschieben", weitere: "Zahnarzt" }, liste, k), []);
  assert.ok(ABHAK_SCHEMA.required.includes("weitere"));
});

test("Namen, die ineinander stecken, markiert die Liste: dieselbe Sache aus zwei Quellen", () => {
  assert.ok(steckt("Einkaufen", "Einkaufen (Lebensmittel)"));
  assert.ok(steckt("Müll rausbringen (Restmüll)", "Müll rausbringen"));
  assert.ok(!steckt("Oma anrufen", "Zahnarzt anrufen"));
  assert.ok(!steckt("Wäsche waschen", "Wäsche aufhängen"));
  assert.ok(!steckt("Geschenk für Oma besorgen", "Geschenk für Opa besorgen"));
  const b = kandidatenBlock([{ id: 1, titel: "Einkaufen", faellig: null, wo: "brett" }, { id: 2, titel: "Oma anrufen", faellig: null, wo: "offen" },
    { id: 3, titel: "Einkaufen (Lebensmittel)", faellig: null, wo: "offen" }] as any[], "2026-12-16");
  assert.match(b, /1\. Einkaufen · ähnlicher Name wie 3 · steht vorn/);
  assert.match(b, /2\. Oma anrufen\n/);
  assert.match(b, /3\. Einkaufen \(Lebensmittel\) · ähnlicher Name wie 1$/);
});

test("Was zuletzt abgehakt wurde, steht mit Uhrzeit und Vermerk in der Liste", () => {
  const liste = auswahl([], [], [{ id: 7, titel: "Bibliotheksbuch zurückgeben", faellig: null, um: "18:12" }, { id: 8, titel: "Mail beantworten", faellig: null, um: "17:25" }]);
  const b = kandidatenBlock(liste, "2026-12-16");
  assert.match(b, /1\. Bibliotheksbuch zurückgeben · heute um 18:12 abgehakt, als Letztes\n2\. Mail beantworten · heute um 17:25 abgehakt$/);
});

test("Vorziehen auf heute: die Liste zeigt Wichtigkeit und Dauer, die Antwort, was heute dran ist und wie lange", () => {
  const b = kandidatenBlock(auswahl([], [{ id: 1, titel: "Steuer abgeben", faellig: "2026-12-31", wichtigkeit: 3, dauer_min: 90 }, { id: 2, titel: "Keller fegen", faellig: null, wichtigkeit: 1 }], []), "2026-12-22");
  assert.match(b, /1\. Steuer abgeben · fällig Do 31\.12\.[^\n]* · sehr wichtig · etwa anderthalb Stunden\n2\. Keller fegen · kann warten$/);
  assert.equal(dauerText(20), "20 Minuten");
  assert.equal(dauerText(60), "eine Stunde");
  assert.equal(dauerText(150), "zweieinhalb Stunden");
  assert.equal(dauerText(240), "vier Stunden");
  assert.equal(dauerText(1000), "17 Stunden");
  const a = (id: number, titel: string, x: Partial<Kandidat> = {}): Kandidat => ({ id, titel, faellig: null, wo: "offen", ...x });
  assert.equal(vorgezogenText([a(1, "A", { dauer_min: 30 }), a(2, "B", { dauer_min: 60 })], [], "2026-12-22"), "Heute dran: „A“ und „B“, zusammen etwa anderthalb Stunden.");
  assert.equal(vorgezogenText([a(1, "A", { dauer_min: 30 }), a(2, "B")], [], "2026-12-22"), "Heute dran: „A“ und „B“, zusammen etwa 30 Minuten ohne eine, deren Dauer ich nicht kenne.");
  assert.equal(vorgezogenText([1, 2, 3, 4, 5].map((i) => a(i, `T${i}`)), [], "2026-12-22"), "Heute dran sind jetzt 5 Aufgaben, vorn „T1“, „T2“ und „T3“.");
  assert.equal(vorgezogenText([], [a(7, "Friseur", { faellig: "2026-12-23", am_tag: true })], "2026-12-22"), "„Friseur“ geht erst morgen.");
  // Was schon vorn auf dem Brett stand, ist auch heute dran und zählt zur Dauer
  assert.equal(vorgezogenText([a(1, "A", { dauer_min: 30 })], [], "2026-12-22", [a(2, "B", { dauer_min: 30 })]), "Heute dran: „A“ und „B“, zusammen etwa eine Stunde.");
});

test("Neue Notiz zu einer Sache, die schon als Aufgabe dasteht: über ein Hauptwort aus ihrem Namen", () => {
  const a = (id: number, titel: string, wo: Kandidat["wo"] = "offen"): Kandidat => ({ id, titel, faellig: null, wo });
  const liste = [a(1, "Keller aufräumen", "verschoben"), a(2, "Zahnarzt anrufen"), a(3, "Steuer abgeben", "erledigt")];
  assert.deepEqual(schonDa("Den Keller heute aufräumen", liste).map((x) => x.id), [1]);
  // Ein gemeinsames Tunwort allein zählt nicht, und Erledigtes auch nicht
  assert.deepEqual(schonDa("Morgen den Schornsteinfeger anrufen", liste), []);
  assert.deepEqual(schonDa("Steuer für 2026 vorbereiten", liste), []);
});

test("„Alle wichtigen“: welche das sind, sucht der Code aus der Liste", () => {
  const a = (id: number, titel: string, wichtigkeit: number, wo: Kandidat["wo"] = "offen"): Kandidat => ({ id, titel, faellig: null, wo, wichtigkeit });
  const liste = [a(1, "Steuer", 3, "brett"), a(2, "Fotos", 1), a(3, "Geschenk", 2), a(4, "Zahnarzt", 2, "erledigt")];
  assert.deepEqual(weitereAus({ tun: "verschieben", auswahl: "wichtige" }, liste, liste[0]).map((x) => x.id), [3]);
  assert.deepEqual(weitereAus({ tun: "verschieben", auswahl: "alle" }, liste, liste[0]).map((x) => x.id), [2, 3]);
  assert.deepEqual(weitereAus({ tun: "verschieben", auswahl: "genannte", weitere: "Fotos" }, liste, liste[0]).map((x) => x.id), [2]);
});

test("Alle Aufgaben auf einmal streichen: erst nachfragen, beim zweiten Mal tun (26.12.)", () => {
  const T = 1_000_000_000;
  assert.match(erstFragen({ tun: "weg", auswahl: "alle" }, 12, "geraet", T)!, /12 Aufgaben/);
  assert.equal(erstFragen({ tun: "weg", auswahl: "alle" }, 12, "geraet", T + 30_000), null, "bestätigt");
  assert.match(erstFragen({ tun: "weg", auswahl: "alle" }, 12, "geraet", T + 60_000)!, /wirklich/, "danach wieder fragen");
  assert.equal(erstFragen({ tun: "weg", auswahl: "genannte" }, 2, "chat", T), null, "zwei genannte streicht er gleich");
  assert.match(erstFragen({ tun: "weg", auswahl: "genannte" }, 5, "chat", T)!, /5 Aufgaben/);
  assert.equal(erstFragen({ tun: "erledigt", auswahl: "alle" }, 9, "chat", T), null, "„Alles erledigt“ geht weiter ohne Frage");
});

test("Nennt Kim nur den Wochentag, rechnet der Code das Datum aus (26.12.: aus „für Samstag“ wurde Sonntag)", () => {
  const sa = "2026-12-26";
  assert.equal(tagAus("Samstag", sa), "2027-01-02");   // heute ist Samstag: gemeint ist der nächste
  assert.equal(tagAus("sonntag", sa), "2026-12-27");
  assert.equal(tagAus("Freitag", sa), "2027-01-01");
  assert.equal(tagAus("morgen", sa), "2026-12-27");
  assert.equal(tagAus("übermorgen", sa), "2026-12-28");
  assert.equal(tagAus("heute", sa), null);
  assert.equal(tagAus("heute", sa, true), sa);
  assert.equal(tagAus("irgendwann", sa), null);
  assert.equal(tagAus("Dienstag, 05.01.2027", sa), "2027-01-05");
  assert.equal(tagAus("8.1.2027", sa), "2027-01-08");
});

test("Was wann dran ist: nach Wochen, auch über den Jahreswechsel", () => {
  const k = (id: number, titel: string, faellig: string | null, wo = "offen") => ({ id, titel, faellig, wo }) as Kandidat;
  assert.equal(wochenBlock([k(1, "Steuer", "2027-01-09"), k(2, "Geschenk", "2027-01-01"), k(3, "Keller", null), k(4, "Post", "2026-12-31", "erledigt"), k(5, "Reifen", "2027-02-01"), { ...k(6, "Fotos", null, "verschoben"), bis: "2026-12-31" }], "2026-12-30"),
    "WAS DAVON WANN DRAN IST (schon sortiert):\nfür heute geplant (vorn auf dem Brett): nichts\nFrist heute oder schon vorbei: nichts\ndiese Woche noch: Fotos (verschoben auf Do 31.12.); Geschenk (fällig Fr 1.1.)\nnächste Woche: Steuer (fällig Sa 9.1.)\nspäter: Reifen (fällig Mo 1.2.)");
  // Sonntags ist morgen schon die nächste Woche
  assert.match(wochenBlock([k(1, "Steuer", "2027-01-04")], "2027-01-03"), /vorbei: nichts\nnächste Woche: Steuer \(morgen fällig\)/);
  assert.equal(wochenBlock([k(3, "Keller", null)], "2026-12-30"), "");
  // Was vorn auf dem Brett liegt, ist der Plan für heute, auch ohne Frist
  assert.match(wochenBlock([k(3, "Keller", null, "brett"), k(1, "Steuer", "2027-01-09")], "2026-12-30"), /Brett\): Keller\nFrist heute oder schon vorbei: nichts\n/);
});


test("Wochentag und Datum widersprechen sich um einen Tag: Gehört der Wochentag zur Sache, gilt er", () => {
  // Der 2.1.2027 ist ein Samstag, der 5.1. ein Dienstag
  const ja = () => true, nein = () => false;
  for (const [roh, satz, soll] of [["2027-01-03", "Den Keller mach ich erst am Samstag.", "2027-01-02"], ["2027-01-06", "Schieb das auf Dienstag", "2027-01-05"], ["05.01.2027", "Zahnarzt lieber Montag.", "04.01.2027"],
    ["2027-01-06", "Put it on Tuesday", "2027-01-05"], ["2027-01-04", "Di. 18:30 Uhr Probe", "2027-01-05"]] as const) {
    assert.equal(tagStimmig(roh, satz, ja), soll, satz);
    assert.equal(tagStimmig(roh, satz, nein), roh, "gehört der Tag zu etwas anderem, bleibt das Datum");
  }
  // Schreibt das Modell den Wochentag selbst dazu, braucht es keine Nachfrage
  assert.equal(tagStimmig("Sa 2027-01-03", "Den Keller mach ich erst am Samstag.", nein), "Sa 2027-01-02");
  assert.equal(tagStimmig("Am Donnerstag, den 08.01.2027 kommt der Klempner", "Donnerstag kommt der Klempner", nein), "Am Donnerstag, den 07.01.2027 kommt der Klempner");
  assert.equal(tagStimmig("Sa 2027-01-03", "Leg das aufs Wochenende", nein), "Sa 2027-01-02", "der Satz nennt keinen, das Modell schon");
  assert.equal(tagStimmig("Mo 2027-01-04", "Dienstag ist Müllabfuhr, erinnere mich am Abend vorher", ja), "Mo 2027-01-04", "Tag und Datum passen zusammen");
  // Kein Widerspruch, ein Datum aus dem Mund des Menschen oder zu weit weg: bleibt, und niemand wird gefragt
  const nie = () => assert.fail("gefragt, obwohl nichts unklar ist");
  for (const [roh, satz] of [["Di 2027-01-05", "auf Dienstag"], ["Mo 2027-01-05", "auf den 5. Januar, das ist Montag"], ["2027-01-12", "nächste Woche Dienstag"], ["2027-01-10", "Donnerstag hab ich gesagt"],
    ["Dienstag", "auf Dienstag"], ["morgen", "morgen, nicht Montag"], ["", "auf Dienstag"], ["2027-01-05", "Montag oder Mittwoch"], ["2027-02-30", "Montag"], ["2027-01-20", "in drei Wochen"],
    ["2027-01-02", "Erinnere mich übermorgen, dauert so 10 Minuten"], ["2027-01-01", "I need to do 3 things tomorrow"], ["2027-01-14", "In zwei Wochen. Büro: Mo-Fr 8-18 Uhr"]] as const) assert.equal(tagStimmig(roh, satz, nie), roh, satz);
});
