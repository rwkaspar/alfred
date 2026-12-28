import { test } from "node:test";
import assert from "node:assert/strict";
import { kalenderTitel, kalenderZeile, nummernAus, FRUEHER_FRAGE, nochGut, adresse, andere, ZUGEHOERIG_FRAGE, berichtPasst, BEZUG_FRAGE, tatBehauptet, ECHT_FRAGE, ENTWURF_FRAGE, ZURUECK_FRAGE, ZURUECK_SCHEMA, einwand, entwurfErwaehnt, lage, netzFrage, ohneAntwort, vorgabe, warnzeichen, werkzeugeFuer, wieAlt, aufgabeKurz, AUS_UNTERLAGEN, lohnt } from "./vorarbeit.ts";

test("Den Entwurf gibt es nur bei Mails und nur, wenn Alfred dort einen anlegen darf", () => {
  assert.deepEqual(werkzeugeFuer({ quelle: "mail" }, true, true), ["suchen", "im_netz", "entwurf", "fertig"]);
  assert.deepEqual(werkzeugeFuer({ quelle: "mail" }, false, false), ["suchen", "fertig"]);
  assert.deepEqual(werkzeugeFuer({ quelle: "paperless" }, true, true), ["suchen", "im_netz", "fertig"]);
  assert.deepEqual(werkzeugeFuer({ quelle: null }, true, false), ["suchen", "fertig"]);
});

test("In der Vorgabe stehen nur die Werkzeuge, die es gibt", () => {
  const v = vorgabe(["suchen", "termine", "fertig"]);
  assert.match(v, /"suchen" mit "frage"/);
  assert.doesNotMatch(v, /"entwurf" mit/);
  assert.doesNotMatch(v, /"im_netz"/);
  assert.match(v, /schickst nichts ab/);
  assert.match(v, /Passwörtern, PINs/);
});

test("Die Antwortadresse kommt aus dem Absender", () => {
  assert.equal(adresse("Erika Beispiel <erika@beispiel.de>"), "erika@beispiel.de");
  assert.equal(adresse("info@beispiel.org"), "info@beispiel.org");
  assert.equal(adresse("Ohne Adresse"), "");
  assert.equal(adresse(null), "");
});

test("Die Lage nennt Aufgabe, Quelle und Gedächtnis, lange Texte gekürzt", () => {
  const l = lage({ id: 1, art: "aufgabe", titel: "Rückfrage der Beispiel GmbH beantworten", faellig: "2026-12-12", warum: "Sie wartet auf Antwort",
    naechster_schritt: "Antworten", quelle: "mail", quelle_id: "42", absender: "Erika Beispiel <erika@beispiel.de>", datum: "2026-12-09 10:00:00+01",
    betreff: "Rückfrage", text: "x".repeat(5000), pruefsumme: null }, "2026-12-10", ["Kim duzt Erika."]);
  assert.match(l, /^HEUTE: /);
  assert.match(l, /AUFGABE: Rückfrage der Beispiel GmbH beantworten/);
  assert.match(l, /QUELLE: Mail von Erika Beispiel <erika@beispiel.de>, 2026-12-09 \(gestern\), Betreff: Rückfrage/);
  assert.match(l, /x{2500} …/);
  assert.match(l, /GEDÄCHTNIS[^\n]*\n1\. Kim duzt Erika\./);
});

test("Verlauf und Termine stehen in der Lage, wenn Alfred sie nachgesehen hat", () => {
  const a = { id: 2, art: "aufgabe", titel: "Anfrage beantworten", faellig: null, warum: "", naechster_schritt: "", quelle: "mail", quelle_id: "7",
    absender: "Max Beispiel <max@beispiel.de>", datum: "2026-12-09 10:00:00+01", betreff: "Anfrage", text: "Hast du Zeit?", pruefsumme: null };
  const l = lage(a, "2026-12-10", [], { verlauf: "Kim hat auf diese Mail noch nicht geantwortet.", termine: "Samstag, 12. Dezember: 10:00 Einkaufen" });
  assert.match(l, /VERLAUF:\nKim hat auf diese Mail noch nicht geantwortet\./);
  assert.match(l, /TERMINE \(heute und die nächsten sechs Tage\):\nSamstag, 12\. Dezember: 10:00 Einkaufen/);
  assert.doesNotMatch(lage(a, "2026-12-10", []), /VERLAUF|TERMINE/);
});

test("An automatische Absender gibt es keinen Entwurf", () => {
  for (const an of ["noreply@beispiel.de", "no-reply@beispiel.de", "do_not_reply@beispiel.de", "donotreply@beispiel.de", "mailer-daemon@beispiel.de", "bounce+abc@beispiel.de", "NoReply.Rechnung@beispiel.de"]) {
    assert.equal(ohneAntwort(an), true, an);
  }
  for (const an of ["erika@beispiel.de", "noreen@beispiel.de", "replyteam@beispiel.de", "info@noreply-beispiel.de"]) assert.equal(ohneAntwort(an), false, an);
});

test("Persönliche Angaben gehen nicht mit der Suche ins Netz", () => {
  assert.equal(netzFrage("Prüfstellen für Hauptuntersuchung in der Nähe von BS-XY 123"), "Prüfstellen für Hauptuntersuchung in der Nähe von");
  assert.equal(netzFrage("Paket Service service@paket-beispiel.top Betrug"), "Paket Service Betrug");
  assert.equal(netzFrage("Kundennummer 4711-0815 Stadtwerke Nachzahlung 84,20"), "Kundennummer Stadtwerke Nachzahlung");
  assert.equal(netzFrage("Steuererklärung 2026 Frist"), "Steuererklärung 2026 Frist");
  assert.equal(netzFrage("Windows 11 Update"), "Windows 11 Update");
  assert.equal(netzFrage("Rückruf 0171 2345678 Seminar am 18.12."), "Rückruf Seminar am");
  assert.equal(netzFrage("„Beispiel-Akademie“ Seminar"), "„Beispiel-Akademie“ Seminar");
});

test("Warnzeichen des Mailprogramms sperren den Entwurf", () => {
  assert.deepEqual(warnzeichen(undefined), []);
  assert.deepEqual(warnzeichen({ suspicious: [], scriptMix: [] }), []);
  assert.equal(warnzeichen({ suspicious: ["instruction-to-assistant"] }).length, 1);
  assert.equal(warnzeichen({ suspicious: ["a"], scriptMix: ["Pаypal"] }).length, 2);
  // Die Absenderprüfung zählt nur, wenn sie vom eigenen Anbieter stammt
  assert.equal(warnzeichen({ auth: { dmarc: "fail", forgeable: false } }).length, 1);
  assert.deepEqual(warnzeichen({ auth: { dmarc: "fail", forgeable: true } }), []);
  assert.deepEqual(warnzeichen({ auth: { dmarc: "pass", forgeable: false } }), []);
});

test("Die Prüffrage vor dem Entwurf fragt nach Echtheit und nach Entscheidungen für Kim", () => {
  assert.match(ENTWURF_FRAGE, /"noetig"/);
  assert.match(ENTWURF_FRAGE, /"entscheidet"/);
  // Erst zusammenfassen, dann urteilen, ob die Antwort passt
  assert.match(ENTWURF_FRAGE, /"anliegen"/);
  assert.match(ENTWURF_FRAGE, /"antwort"/);
  assert.match(ENTWURF_FRAGE, /"passt"/);
  assert.match(ENTWURF_FRAGE, /Betrug/);
});

test("Der Bericht sagt nur über Entwürfe, was stimmt", () => {
  const e = { an: "max@beispiel.de", betreff: "Re: Frage", ordner: "Entwürfe" };
  assert.equal(entwurfErwaehnt("Ich habe keinen Antwortentwurf erstellt.", false), true);
  assert.equal(entwurfErwaehnt("Ich habe keinen Antwortentwurf erstellt.", true), false);
  assert.equal(entwurfErwaehnt("Ich habe einen Entwurf vorbereitet.", false), false);
  assert.equal(entwurfErwaehnt("Da ich keine Antwort von dir fand, habe ich einen Entwurf vorbereitet.", false), false);
  assert.equal(entwurfErwaehnt("Der Entwurf wurde nicht angelegt, weil die Mail Betrug ist.", false), true);
  assert.equal(entwurfErwaehnt("Die Nachzahlung wird abgebucht.", false), true);
  assert.equal(berichtPasst("Ich habe einen Entwurf vorbereitet. Am Sonntag hast du einen Ausflug.", null), "Am Sonntag hast du einen Ausflug.");
  assert.equal(berichtPasst("Ich habe keinen Entwurf erstellt. Offen ist die Uhrzeit.", e),
    "Ich habe eine Antwort an max@beispiel.de vorbereitet, sie liegt in deinen Entwürfen. Offen ist die Uhrzeit.");
  assert.equal(berichtPasst("Der Entwurf an Max liegt bereit. Offen ist die Uhrzeit.", e), "Der Entwurf an Max liegt bereit. Offen ist die Uhrzeit.");
  assert.equal(berichtPasst("", null), "");
  assert.equal(berichtPasst("Die Anmeldung geht bis zum 15.12. über beispiel.de/seminar. Sie kostet 29 EUR.", null), "Die Anmeldung geht bis zum 15.12. über beispiel.de/seminar. Sie kostet 29 EUR.");
  assert.equal(berichtPasst("Frist ist der 15. 12. Ich habe einen Entwurf vorbereitet.", null), "Frist ist der 15. 12.");
  // Eine Ordnungszahl beendet keinen Satz (vom ersten blieb „Januar vorbereitet.“)
  assert.equal(berichtPasst("Ich habe die Antwort für den 21. oder 22. Januar vorbereitet.", null), "");
  assert.equal(berichtPasst("Ich habe die Antwort für den 21. oder 22. Januar vorbereitet. Petra braucht den Raum.", null), "Petra braucht den Raum.");
  assert.equal(berichtPasst("Der Preis steigt im 2. Quartal. Ich habe eine Liste erstellt.", null), "Der Preis steigt im 2. Quartal.");
});

test("Die Echtheitsprüfung nennt die üblichen Anzeichen", () => {
  assert.match(ECHT_FRAGE, /Gebühr/);
  assert.match(ECHT_FRAGE, /Ausweiskopie/);
  assert.match(ECHT_FRAGE, /"anzeichen"/);
});

test("Taten, die Alfred nicht kann, fallen aus dem Bericht", () => {
  assert.equal(tatBehauptet("Zudem habe ich eine Checkliste zur Vorbereitung bereitgestellt."), true);
  assert.equal(tatBehauptet("Ich habe den Termin eingetragen."), true);
  assert.equal(tatBehauptet("Ich habe die Rechnung bezahlt."), true);
  assert.equal(tatBehauptet("Ich habe die Unterlagen gefunden."), false);
  assert.equal(tatBehauptet("Die Rechnung wurde am 3.12. erstellt."), false);
  assert.equal(tatBehauptet("Ich habe nichts bezahlt."), false);
  assert.equal(tatBehauptet("Ich habe einen Entwurf erstellt."), false);
  assert.equal(berichtPasst("Ich habe die Unterlagen gefunden. Zudem habe ich eine Checkliste bereitgestellt.", null), "Ich habe die Unterlagen gefunden.");
});

test("Wie alt etwas ist, rechnet der Code aus", () => {
  assert.equal(wieAlt("2026-12-11 08:00:00+01", "2026-12-11"), "heute");
  assert.equal(wieAlt("2026-12-10", "2026-12-11"), "gestern");
  assert.equal(wieAlt("2026-12-04", "2026-12-11"), "vor 7 Tagen");
  assert.equal(wieAlt("2026-11-17", "2026-12-11"), "vor 3 Wochen");
  assert.equal(wieAlt("2026-09-21", "2026-12-11"), "vor 3 Monaten");
  assert.equal(wieAlt("2024-12-01", "2026-12-11"), "vor 2 Jahren");
  assert.equal(wieAlt("", "2026-12-11"), "");
});

test("Was sonst ansteht, steht in der Lage: bald Fälliges und Termine, nicht die Aufgabe selbst", () => {
  const liste = [
    { id: 1, art: "aufgabe", titel: "Präsentation vorbereiten", faellig: "2026-12-11" },
    { id: 2, art: "termin", titel: "Kundentermin Firma Beispiel", faellig: "2026-12-11" },
    { id: 3, art: "aufgabe", titel: "Steuer abgeben", faellig: "2027-03-01" },
    { id: 4, art: "frist", titel: "Kfz-Versicherung wechseln", faellig: "2026-12-14" },
    { id: 5, art: "aufgabe", titel: "Keller aufräumen", faellig: null },
  ];
  const { dinge, text: z } = andere(liste, 1, "2026-12-11");
  assert.deepEqual(dinge.map((d) => d.id), [2, 4, 3, 5]);
  assert.doesNotMatch(z, /Präsentation/);
  assert.match(z, /^1\. Termin: Kundentermin Firma Beispiel · heute$/m);
  assert.match(z, /^2\. Kfz-Versicherung wechseln · fällig Mo 14\.12\.$/m);
  // Ist wenig bald fällig, kommen die nächsten nach der Rangfolge dazu
  assert.match(z, /Steuer abgeben/);
  assert.match(z, /Keller aufräumen · ohne Frist/);
  const l = lage({ id: 1, art: "aufgabe", titel: "Präsentation vorbereiten", faellig: "2026-12-11", warum: "", naechster_schritt: "", quelle: "notiz", quelle_id: null,
    absender: null, datum: "2026-12-10 08:00:00+01", betreff: "Präsentation vorbereiten", text: "Präsentation vorbereiten", pruefsumme: null }, "2026-12-11", [], { andere: z, dazu: "Termin: Kundentermin Firma Beispiel · heute" });
  assert.match(l, /ANDERE OFFENE DINGE \(Alfreds Liste, was sonst ansteht\):\n1\. Termin: Kundentermin Firma Beispiel · heute/);
  assert.match(l, /DAZU GEHÖRT \(Alfred hat die Aufgabe diesem Eintrag aus seiner Liste zugeordnet\):\nTermin: Kundentermin Firma Beispiel/);
});

test("Die Gegenprobe fragt, ob der Bericht von genau der Sache der Aufgabe handelt", () => {
  assert.match(BEZUG_FRAGE, /andere Firma, eine andere Person/);
  assert.match(BEZUG_FRAGE, /lange zurückliegt/);
  assert.match(BEZUG_FRAGE, /ANDERE OFFENE DINGE und TERMINE/);
  assert.match(vorgabe(["suchen", "fertig"]), /DAZU GEHÖRT/);
  assert.match(ZUGEHOERIG_FRAGE, /"Präsentation vorbereiten" gehört zum "Termin: Kundentermin Firma Beispiel"/);
});

test("Unterlagen „vorbereitet“ hat Alfred nicht, außer einem Entwurf", () => {
  assert.equal(tatBehauptet("Ich habe die Unterlagen für das heutige Videogespräch vorbereitet."), true);
  assert.equal(tatBehauptet("Ich habe dir eine Liste zusammengestellt."), true);
  assert.equal(tatBehauptet("Ich habe nichts vorbereitet, weil die Einladung fehlt."), false);
  assert.equal(berichtPasst("Ich habe eine Antwort an Erika vorbereitet. Offen ist der Samstag.", { betreff: "Re: x", an: "erika@beispiel.de", ordner: "Entwürfe" }),
    "Ich habe eine Antwort an erika@beispiel.de vorbereitet, sie liegt in deinen Entwürfen. Offen ist der Samstag.");
  assert.equal(berichtPasst("Ich habe die Unterlagen vorbereitet. Das Gespräch ist heute um 14 Uhr.", null), "Das Gespräch ist heute um 14 Uhr.");
});

test("Eine Vorarbeit gilt nur am Tag, an dem sie entstand, und nur, solange sich die Quelle nicht geändert hat", () => {
  assert.equal(nochGut({ quelle: "abc", tag: "2026-12-14" }, "abc", "2026-12-14"), true);
  assert.equal(nochGut({ quelle: "abc", tag: "2026-12-11" }, "abc", "2026-12-14"), false, "ein Bericht von Freitag sagt „heute“ und meint Freitag");
  assert.equal(nochGut({ quelle: "abc", tag: "2026-12-14" }, "xyz", "2026-12-14"), false);
  assert.equal(nochGut(undefined, "abc", "2026-12-14"), false);
});

// Wo der letzte Termin dieser Art war, steht im Kalender (erfundene Termine)
test("Frühere Termine: je Titel einmal, mit letztem und nächstem Datum und Ort", () => {
  const tag = "2026-12-15";
  const liste = [
    { tag: "2026-08-20", zeile: "", titel: "Salon Schnittig", ort: "Salon Schnittig, Bahnhofstraße 5, Musterstadt" },
    { tag: "2026-10-14", zeile: "", titel: "Salon Schnittig" },
    { tag: "2026-12-03", zeile: "", titel: "Training", ort: "Halle" },
    { tag: "2027-01-12", zeile: "", titel: "Salon  Schnittig", ort: "anderswo" },
    { tag: "2026-12-10", zeile: "(kalender gerade nicht erreichbar)" },
  ];
  const t = kalenderTitel(liste, tag);
  assert.equal(t.length, 2);
  const salon = t.find((x) => x.titel === "Salon Schnittig")!;
  assert.deepEqual(salon, { titel: "Salon Schnittig", ort: "Salon Schnittig, Bahnhofstraße 5, Musterstadt", zuletzt: "2026-10-14", naechstes: "2027-01-12", mal: 3 });
  assert.equal(kalenderZeile(salon, tag), "Salon Schnittig: zuletzt Mi 14.10. (vor 2 Monaten), als Nächstes Di 12.1. (in 28 Tagen), 3 Termine, Ort: Salon Schnittig, Bahnhofstraße 5, Musterstadt");
  assert.equal(kalenderZeile({ titel: "Zahnarzt", ort: "", zuletzt: "2026-12-14", naechstes: null, mal: 1 }, tag), "Zahnarzt: zuletzt Mo 14.12. (gestern)");
});

test("Nummern aus der Antwort: nur die, die es gibt, jede einmal, höchstens fünf", () => {
  assert.deepEqual(nummernAus("3, 17", 20), [3, 17]);
  assert.deepEqual(nummernAus("keine", 20), []);
  assert.deepEqual(nummernAus("0, 21, 4, 4", 20), [4]);
  assert.deepEqual(nummernAus("1,2,3,4,5,6,7", 20), [1, 2, 3, 4, 5]);
  assert.deepEqual(nummernAus(undefined, 20), []);
  // Die Begründung steht vor den Nummern: Ollama schreibt die Felder nach dem Alphabet
  assert.ok(FRUEHER_FRAGE.includes('"anlass"') && "anlass" < "nummern");
});

test("Die Lage zeigt frühere Termine derselben Art", () => {
  const a = { id: 1, art: "aufgabe", titel: "Friseurtermin für Mittwoch vereinbaren", faellig: null, warum: "", naechster_schritt: "", quelle: "notiz",
    quelle_id: null, absender: null, datum: null, betreff: null, text: null, pruefsumme: null };
  const l = lage(a, "2026-12-15", [], { kalender: "- Salon Schnittig: zuletzt Mi 14.10. (vor 9 Wochen)" });
  assert.match(l, /FRÜHER UND DEMNÄCHST IM KALENDER[^\n]*\n- Salon Schnittig: zuletzt Mi 14\.10\./);
  assert.match(vorgabe(["suchen", "fertig"]), /FRÜHER UND DEMNÄCHST IM KALENDER/);
});


test("aufgabeKurz: Titel mit Herkunft, bei Mails Absender und Betreff, leere Zeilen fallen weg", () => {
  assert.equal(aufgabeKurz({ titel: "Müll rausbringen", quelle: "aufgaben", warum: "", naechster_schritt: "", absender: null, betreff: null }),
    "AUFGABE: „Müll rausbringen“ (aus seiner Aufgabenliste)");
  assert.equal(aufgabeKurz({ titel: "Antworten", quelle: "mail", warum: "Sie fragt nach", naechster_schritt: "", absender: "Erika Muster", betreff: "Grillen?" }),
    "AUFGABE: „Antworten“ (aus einer Mail von Erika Muster, Betreff „Grillen?“)\nWARUM: Sie fragt nach");
});

test("lohnt: gespeicherte Antwort gilt, Mails und Dokumente immer, ohne das Modell zu fragen", async () => {
  const a = { id: 1, art: "aufgabe", titel: "x", faellig: null, warum: "", naechster_schritt: "", quelle_id: null, absender: null, datum: null,
    betreff: null, text: null, pruefsumme: null };
  assert.equal(await lohnt({ ...a, quelle: "aufgaben", vorarbeit_lohnt: false }), false);
  assert.equal(await lohnt({ ...a, quelle: "aufgaben", vorarbeit_lohnt: true }), true);
  assert.equal(await lohnt({ ...a, quelle: "mail", vorarbeit_lohnt: null }), true);
  assert.equal(await lohnt({ ...a, quelle: "paperless" }), true);
  assert.ok(!AUS_UNTERLAGEN.has("aufgaben") && !AUS_UNTERLAGEN.has("telegram"));
});

test("Einen Entwurf, der keine Antwort auf die Mail ist, legt Alfred nicht an (26.12.)", () => {
  const gut = { noetig: true, entscheidet: false, geld: true, passt: true };
  assert.equal(einwand(gut, "service@stadtwerke.example"), null);
  assert.equal(einwand({ ...gut, passt: undefined }, "service@stadtwerke.example"), null);
  // Eine Notiz an Kim, adressiert an die Stadtwerke: Das Modell erfährt, an wen der Text ginge und worum es dort geht
  const e = einwand({ ...gut, passt: false, entscheidet: true, anliegen: "Die Stadtwerke verlangen eine Nachzahlung." }, "service@stadtwerke.example");
  assert.match(e!, /^Kein Entwurf: Der Text ginge an service@stadtwerke\.example/); assert.match(e!, /Nachzahlung/); assert.match(e!, /in den bericht/);
  assert.match(einwand({ ...gut, noetig: false, passt: false }, "x@y.example")!, /braucht keine Antwort/);
  assert.match(einwand({ ...gut, entscheidet: true }, "x@y.example")!, /Lücke/);
});

test("Ob Kim zurückschreiben muss, entscheidet das Modell erst, nachdem es gesagt hat, was der Absender will", () => {
  assert.deepEqual(Object.keys(ZURUECK_SCHEMA.properties).sort(), ["will", "zurueckschreiben"]);
  for (const f of Object.keys(ZURUECK_SCHEMA.properties)) assert.ok(ZURUECK_FRAGE.includes(`"${f}"`), f);
  // Darf es keinen Entwurf geben, steht das Werkzeug auch nicht in der Vorgabe
  assert.ok(!vorgabe(werkzeugeFuer({ quelle: "mail" }, false, false)).includes('- "entwurf" mit'));
});
