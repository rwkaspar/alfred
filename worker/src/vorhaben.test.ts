import { test } from "node:test";
import assert from "node:assert/strict";
import { alsNachricht, ausUnterlagen, ausrechnen, berichtigt, dieselbe, ergaenzungen, fuerBericht, gehoertDazu, gemischt, giltNoch, gleichesErgebnis, herausgelesen, nachDatum, naheTage, nurBelegtes, planLesen, regelOffen, rueckfrage, sichtbar, suchzeilen, type Punkt, type Vorhaben, unbelegt, unbelegteTage, urteil, verdreht, verglichen, verrechnet, vorhabenBlock } from "./vorhaben.ts";

test("Plan: jede Zeile wird eine Teilfrage, Doppeltes und Fremdes fällt weg", () => {
  const p = planLesen("Hier ist der Plan:\n1. NETZ: Was kostet eine Wärmepumpe?\n- **UNTERLAGEN:** Welche Heizung ist eingebaut?\nNETZ: Was kostet eine Wärmepumpe?\nSonst nichts.", true);
  assert.deepEqual(p.map((x) => [x.wo, x.frage]), [["unterlagen", "Welche Heizung ist eingebaut?"], ["netz", "Was kostet eine Wärmepumpe?"]], "zu Hause zuerst");
  assert.deepEqual(planLesen("NETZ: a b\nUNTERLAGEN: c d", false).map((x) => x.wo), ["unterlagen"], "ohne Internet nur Unterlagen");
  assert.equal(planLesen(Array.from({ length: 9 }, (_, i) => `NETZ: Frage ${i}`).join("\n"), true).length, 5);
});

test("Eine Teilfrage fürs Netz sieht nie, was aus Kims Unterlagen kam", () => {
  const punkte: Punkt[] = [{ wo: "unterlagen", frage: "Welcher Vertrag?", fund: "Kundennummer 4711 [1]" }, { wo: "netz", frage: "Welche Tarife?", fund: "Tarif A [2]" }, { wo: "netz", frage: "Noch offen", fund: null }];
  assert.ok(!sichtbar(punkte, "netz").includes("4711"));
  assert.ok(!sichtbar(punkte, "netz").includes("Welcher Vertrag"));
  const dabei = ausUnterlagen([...punkte, { wo: "unterlagen", frage: "Was steht im Vertrag 4711?", fund: "x", nach: true }]);
  assert.ok(dabei.includes("Welcher Vertrag?") && !dabei.includes("4711"), "nur Fragen aus dem Plan, nie Funde oder später Dazugekommenes");
  assert.ok(sichtbar(punkte, "unterlagen").includes("4711") && sichtbar(punkte, "unterlagen").includes("Tarif A"));
});

test("Rechnen tut der Code", () => {
  assert.equal(ausrechnen("zusammen {412,00 + 142,80 + 5,90 * 12} EUR", false), "zusammen 625,60 EUR");
  assert.equal(ausrechnen("{1.234,50 EUR + 65 EUR} EUR", false), "1.299,50 EUR");
  assert.equal(ausrechnen("{(100 - 20) / 4}, {2.950 x 2}", false), "20, 5.900");
  assert.equal(ausrechnen("{1,234.50 + 65}", true), "1,299.50");
  assert.equal(ausrechnen("{100 / 3}", false), "33,33");
  assert.equal(ausrechnen("{siehe oben} und {5 +} und {1 / 0}", false), "siehe oben und 5 + und 1 / 0");
  assert.equal(ausrechnen("{412,00 [1] + 88,00 [2]}", false), "500,00");
});

test("Rechnen mit Obergrenze", () => {
  assert.equal(ausrechnen("{240,00 * 60 / 100, höchstens 90,00} EUR", false), "90,00 EUR");
  assert.equal(ausrechnen("{100,00 * 60 / 100, höchstens 90,00} EUR", false), "60,00 EUR");
  assert.equal(ausrechnen("{(240,00 * 60 / 100, höchstens 90,00) + 12,50}", false), "102,50");
  assert.equal(ausrechnen("{3 * 4,00, mindestens 15,00}", false), "15,00");
  assert.equal(ausrechnen("{240.00 * 60 / 100, at most 90.00}", true), "90.00");
  assert.equal(ausrechnen("{12,00, vielleicht}", false), "12,00, vielleicht");
});

test("Beträge ohne Beleg: was weder in den Funden steht noch der Code gerechnet hat", () => {
  const funde = "[1] Rechnung:\nMiete 1.250,00 Euro, 3 Stunden zu je 20,00 Euro\nAUSGERECHNET:\nZusammen: 1.310,00 EUR";
  assert.deepEqual(unbelegt("Du zahlst 1.310,00 EUR, davon 1250 Euro Miete und 20 € je Stunde.", funde, false), []);
  assert.deepEqual(unbelegt("Du zahlst 1.270,00 EUR.", funde, false), ["1.270,00"]);
  assert.deepEqual(unbelegt("Du zahlst {1.310,00 - 2 * 20,00} EUR.", funde, false), []);
  assert.deepEqual(unbelegt("You pay €1,310.00 and $99.", funde, true), ["99"]);
  assert.deepEqual(unbelegt("Bis zum 15.01.2027, etwa 4 Wochen", funde, false), []);
});

test("Tage ohne Beleg, in jeder Schreibweise", () => {
  const funde = "Umzutauschen bis 19. Januar 2027 (Stand 2026-12-01)";
  assert.deepEqual(unbelegteTage("Spätestens am 19.01.2027, Stand 1. Dezember 2026", funde), []);
  assert.deepEqual(unbelegteTage("Bis zum 20. Januar 2027", funde), ["20. Januar 2027"]);
  assert.deepEqual(unbelegteTage("By January 19, 2027 or 19 January 2027", funde), []);
  assert.deepEqual(unbelegteTage("Spätestens am {19.01.2027 - 2 Wochen}", funde), []);
  assert.equal(herausgelesen("NEIN: Die Seite behandelt etwas anderes."), "");
});

test("Herausgeschrieben: Zeilen mit erfundenen Zahlen fallen weg", () => {
  const seite = "Ab 120 Minuten gibt es 50 Prozent. Den Antrag stellen Sie binnen drei Monaten, spätestens am 31. Dezember 2026. Beträge unter 1.250,00 Euro.";
  assert.equal(nurBelegtes("Ab 120 Minuten sind es 50 Prozent.\nDie Frist beträgt 3 Monate, bis 31.12.2026.\nAnsprüche verfallen nach 10 Jahren.\nUnter 1250 Euro.\nOhne Zahl.", seite),
    "Ab 120 Minuten sind es 50 Prozent.\nDie Frist beträgt 3 Monate, bis 31.12.2026.\nUnter 1250 Euro.\nOhne Zahl.");
  assert.equal(nurBelegtes("1. Der Antrag ist kostenlos.\nspätestens am {31.12.2026 - 3 Monate}", seite), "1. Der Antrag ist kostenlos.\nspätestens am {31.12.2026 - 3 Monate}");
});

test("Zwei Lösungen: Nur ein Unterschied mit Ergebnis zählt", () => {
  assert.equal(verglichen("UNTERSCHIED: keiner\nNACHGESEHEN: nichts\nRICHTIG: 128,00"), "");
  assert.equal(verglichen("UNTERSCHIED: A nennt die Pauschale\nNACHGESEHEN: [1] A hat recht"), "", "abgeschnitten, ohne Ergebnis");
  assert.equal(verglichen("**UNTERSCHIED:** A nennt die Pauschale\n**NACHGESEHEN:** [1] A hat recht\n**RICHTIG:** 234,20 Euro"), "**NACHGESEHEN:** [1] A hat recht\n**RICHTIG:** 234,20 Euro");
  assert.ok(verglichen("UNTERSCHIED:\n- die Pauschale\nNACHSEHEN:\n- [1] A hat recht\nRICHTIG:\n234,20 Euro"));
});

test("Fristen in der falschen Reihenfolge fallen auf", () => {
  assert.ok(verdreht("- Streaming: 25.01.2027 [1]\n- Handy: 18. Januar 2027 [2]\n- Strom: 15.03.2027 [3]"));
  assert.ok(!verdreht("- Handy: 18.01.2027\n- Streaming: 25.01.2027\nVom 01.01.2027 bis 31.12.2026\n- Fitness: 03.10.2027"));
  assert.ok(!verdreht("Rechnung vom 03.02.2027\nFällig am 01.02.2027"));
});

test("Kims Schreiben für den Bericht: jedes einmal, das älteste zuerst", () => {
  const t = nachDatum(["[2] Neu (Verein, 2026-12-03):\nzwei Stunden weniger\n[1] Alt (Verein, 2026-11-14):\n60 Euro\n[3] Kauf (Laden):\nx", "[2] Neu: steht schon oben\n[4] Mitte (Amt, 2026-11-20):\ny"]);
  assert.deepEqual([...t.matchAll(/^\[(\d)\]/gm)].map((m) => m[1]).join(""), "3142");
  assert.ok(!t.includes("steht schon oben"));
  assert.ok(gehoertDazu("Die Rechnung vom Gasthaus → JA"));
  assert.ok(gehoertDazu("Die Übersicht zeigt, was Kim gezahlt"), "ohne klares Nein bleibt das Schreiben dabei");
  assert.ok(!gehoertDazu("Nur Werbung $\\rightarrow$ NEIN"));
});

test("Nachricht: Verweise laufen von 1 an, erfundene Nummern fallen weg, nichts bricht aus dem HTML aus", () => {
  const quellen = [{ titel: "Alt", url: null, von: "Amt", datum: "2026-01-01" }, { titel: "B <i>", url: "https://b.example/?a=1&b=\"2", von: "b.example", datum: "" }, { titel: "C", url: null, von: "Muster GmbH", datum: "" }];
  const m = alsNachricht("**Nimm B.** [2]\n* Kostet < 5 EUR [3, 2] [99]", quellen);
  assert.ok(m.startsWith(`Nimm B. <a href="https://b.example/?a=1&amp;b=&quot;2">[1]</a>\n- Kostet &lt; 5 EUR [2] <a href=`), m);
  assert.ok(!m.includes("99") && !m.includes("Alt"));
  assert.ok(m.endsWith("1. b.example: B &lt;i&gt;\n2. Muster GmbH: C"), m);
  assert.equal(alsNachricht("Ohne Fundstelle.", quellen), "Ohne Fundstelle.");
  assert.ok(alsNachricht("- eine lange Zeile mit Text [1]\n".repeat(300), quellen).length < 3500);
});

test("Stand im Gespräch", () => {
  const v = { id: 7, text: "Vergleich zwei Tarife", stand: "offen", punkte: [{ wo: "netz", frage: "A?", fund: "x" }, { wo: "netz", frage: "B?", fund: null }], quellen: [], frage: "", ergebnis: "" } as unknown as Vorhaben;
  assert.match(vorhabenBlock([v]), /Nummer 7: „Vergleich zwei Tarife“ – läuft, 1 von 2 Teilfragen geklärt, gerade: B\?/);
  assert.match(vorhabenBlock([{ ...v, stand: "fragt", frage: "Für wen?" }]), /wartet auf .*Antwort auf: „Für wen\?“/);
  assert.equal(vorhabenBlock([]), "");
});

test("Fristen rechnet auch der Code", () => {
  assert.equal(ausrechnen("spätestens am {31.03.2027 - 4 Wochen}", false), "spätestens am 03.03.2027");
  assert.equal(ausrechnen("{31.03.2027 - 1 Monat}, {15.04.2027 - 1 Monat}, {28.02.2026 + 2 Jahre}", false), "28.02.2027, 15.03.2027, 28.02.2028");
  assert.equal(ausrechnen("{2027-02-01 - 7 days}", true), "2027-01-25");
  assert.equal(ausrechnen("{31.02.2027 - 1 Tag}", false), "31.02.2027 - 1 Tag");
  assert.equal(ausrechnen("fällig {03/2027}, {133 bis 159} EUR", false), "fällig 03/2027, 133 bis 159 EUR");
});

test("Je Schreiben zuerst der Grund, dann das Urteil", () => {
  assert.deepEqual(urteil("Der Betrag ist im Hausgeld enthalten. → KEIN POSTEN"), { grund: "Der Betrag ist im Hausgeld enthalten.", wort: "KEIN POSTEN" });
  assert.deepEqual(urteil("Gut.\nNur ein Angebot $\\rightarrow$ KEIN POSTEN."), { grund: "Nur ein Angebot", wort: "KEIN POSTEN" });
  assert.equal(urteil("Regeln und Fristen -> Auskunft").wort, "AUSKUNFT");
  assert.equal(urteil("weiß ich nicht").wort, "");
});

test("Nachgerechnet: falsche Ergebnisse im Lösungsweg fallen auf, richtige und unklare nicht", () => {
  const hinweise = (t: string, en: boolean) => verrechnet(t, en).map((f) => f.hinweis);
  assert.deepEqual(hinweise("Gesamtkosten: 1.289,00 (Gasthaus) + 284,00 (Henrik) + 113,00 (Wiebke) = 1.686,00 Euro\nAnteil: 1.686,00 / 3 = 562,00 Euro", false), []);
  assert.deepEqual(hinweise("Garage im Jahr: 12 * 64,00 Euro = 778,00 Euro", false), ["12 * 64,00 = 778,00 ist falsch, richtig ist 768,00"]);
  assert.deepEqual(hinweise("Vorauszahlung: (3 x 165,00 Euro) + (9 x 190,00 Euro) = 495,00 Euro + 1.710,00 Euro = 2.205,00 Euro", false), []);
  assert.deepEqual(hinweise("Vorauszahlung: (3 * 165,00 €) + (9 * 190,00 €) = 495,00 € + 1.710,00 € = 2.205,00 €", false), []);
  assert.deepEqual(hinweise("Vorauszahlung: (3 x 165,00 Euro) + (9 x 190,00 Euro) = 495,00 Euro + 1.710,00 Euro = 2.305,00 Euro", false), ["495,00 + 1.710,00 = 2.305,00 ist falsch, richtig ist 2.205,00"]);
  assert.deepEqual(hinweise("Verspätung: 21.31 Uhr - 19.24 Uhr = 1 Stunde 57 Minuten", false), ["21:31 - 19:24 = 1 Stunde 57 Minuten ist falsch, richtig ist 127 Minuten, also 2 Std. 7 Min."]);
  assert.equal(hinweise("Verspätung am 13.12.2026 (Ankunft 21.31 Uhr statt 19.24 Uhr = 107 Min. Verspätung)", false).length, 1);
  assert.deepEqual(hinweise("Verspätung: 21:31 - 19:24 = 127 Minuten (2 Stunden 7 Minuten)\nNachts: 23:10 bis 0:20 = 1 Stunde 10 Minuten\nAnkunft: 19.24 Uhr geplant\nArbeit: 3 Stunden * 20,00 = 60,00", false), []);
  assert.deepEqual(hinweise("Arbeitspreis: 36,40 ct * 2.400 = 873,60 Euro\nMehrwertsteuer: 1.267,00 + 19 % = 1.507,73\nAnteil: 100,00 / 3 = 33,33", false), []);
  assert.deepEqual(hinweise("Streaming je Monat: 89,90 / 12 = 7,50\nGrob: 89,90 / 12 = 7", false), ["89,90 / 12 = 7,50 ist falsch, richtig ist 7,49"]);
  assert.deepEqual(hinweise("Garage: 12 * 1,064.50 = 12,774.00\nRest: 562.00 - 284.00 - 150.00 = 138.00", true), ["562.00 - 284.00 - 150.00 = 138.00 ist falsch, richtig ist 128.00"]);
  // Die Zeile mit dem richtigen Ergebnis: Was dahinter davon abhing, fällt weg
  const neu = (t: string) => verrechnet(t, false).map((f) => [f.zeile, f.neu]);
  assert.deepEqual(neu("WAS DASTEHT:\n[1] Verspätung (Ankunft 21.31 Uhr statt 19.24 Uhr = 107 Min. Verspätung). Gutschein 10,00 Euro."), [[1, "[1] Verspätung (Ankunft 21.31 Uhr statt 19.24 Uhr = 127 Minuten, also 2 Std. 7 Min.). Gutschein 10,00 Euro."]]);
  assert.deepEqual(neu("Garage im Jahr: 12 * 64,00 Euro = 778,00 Euro (ohne Strom)"), [[0, "Garage im Jahr: 12 * 64,00 Euro = 768,00 Euro (ohne Strom)"]]);
  assert.deepEqual(neu("Summe: (2 * 10,00) + 5,00 = 20,00 + 6,00 = 26,00"), [[0, "Summe: (2 * 10,00) + 5,00 = 25,00"]]);
});

test("Dieselbe Frage in anderen Worten", () => {
  assert.ok(dieselbe("Wie hoch sind die Gebühren für den Reisepass in Göttingen?", "Wie hoch sind die Gebühren für einen Reisepass in Göttingen?"));
  assert.ok(!dieselbe("Wie hoch sind die Gebühren für den Reisepass?", "Welche Dokumente braucht ein Kind für den Reisepass?"));
});

test("Gelesen: „nein“ lässt das Schreiben weg, „ja“ gibt nur das Herausgeschriebene", () => {
  assert.equal(herausgelesen("Es geht um ein Fitnessstudio → NEIN\nBeitrag 34,90 je Monat"), "");
  assert.equal(herausgelesen("**Eigener Vertrag** → **JA**\nHausrat: 31,15 Euro je Vierteljahr"), "Hausrat: 31,15 Euro je Vierteljahr");
  assert.equal(herausgelesen("Hausrat: 31,15 Euro"), "Hausrat: 31,15 Euro");
  assert.equal(herausgelesen("Eigener Vertrag → JA\nNICHTS"), "");
  assert.equal(herausgelesen("NICHTS"), "");
});

test("Suchen: Zeilen ohne Aufzählung und Anführung, Treffer abwechselnd und jeder nur einmal", () => {
  assert.deepEqual(suchzeilen("1. „Beitrag Hausrat“\n- Kfz Beitrag\nKfz Beitrag\n\nab", 5), ["Beitrag Hausrat", "Kfz Beitrag"]);
  assert.deepEqual(suchzeilen("2026 Steuer Handwerker", 5), ["2026 Steuer Handwerker"]);
  assert.deepEqual(gemischt([["a", "b", "c"], ["b", "d"]], (x) => x, 3), ["a", "b", "d"]);
});

test("Eine Rückfrage statt der Suchanfragen wird erkannt, Suchwörter nicht", () => {
  assert.equal(rueckfrage("RÜCKFRAGE: Mit welcher Fluggesellschaft fliegt ihr?"), "Mit welcher Fluggesellschaft fliegt ihr?");
  assert.equal(rueckfrage("**Rückfrage:** Welches Modell ist es?"), "Welches Modell ist es?");
  assert.equal(rueckfrage("Handgepäck Maße Fluggesellschaften\nKoffer Aufpreis Februar"), "");
});

test("Tage in der nächsten Zeit bekommen den Abstand dazu, ferne und vergangene nicht", () => {
  assert.equal(naheTage("- Teleskop: bis 31. Dezember 2026 abschicken\n- Mantel: bis 02.01.2027", "2026-12-30"), "- Teleskop: bis 31. Dezember 2026 (morgen) abschicken\n- Mantel: bis 02.01.2027 (in 3 Tagen)");
  assert.equal(naheTage("gekauft am 05.12.2026, Umtausch bis 28.02.2027", "2026-12-30"), "gekauft am 05.12.2026, Umtausch bis 28.02.2027");
  assert.equal(naheTage("bis 31.12.2026 (morgen)", "2026-12-30"), "bis 31.12.2026 (morgen)");
  assert.equal(naheTage("endet bereits morgen, am 31.12.2026", "2026-12-30"), "endet bereits morgen, am 31.12.2026");
});

test("Nachgerechnet: auch der letzte Tag einer Frist", () => {
  assert.deepEqual(verrechnet("Letzter Tag: 01.12.2026 + 30 Tage = 30.12.2026", false).map((f) => f.neu), ["Letzter Tag: 01.12.2026 + 30 Tage = 31.12.2026"]);
  assert.deepEqual(verrechnet("Letzter Tag: 11.11.2026 + 8 Wochen = 06.01.2027 (bei der Personalabteilung)", false), []);
  assert.deepEqual(verrechnet("Zustimmung: 11.12.2026 + 2 Monate, zum Monatsende = 31.01.2027 [5]", false).map((f) => f.neu), ["Zustimmung: 11.12.2026 + 2 Monate, zum Monatsende = 28.02.2027 [5]"]);
  assert.deepEqual(verrechnet("Zustimmung: 11.12.2026 + 2 Kalendermonate = 31.01.2027", false).map((f) => f.neu), ["Zustimmung: 11.12.2026 + 2 Kalendermonate = 28.02.2027"], "der Monatsletzte sagt, was gemeint ist");
  assert.deepEqual(verrechnet("11.12.2026 + 2 Monate = 28.02.2027\n11.12.2026 + 2 Monate = 11.02.2027\n30.06.2027 - 3 Monate, zum Monatsende = 31.03.2027", false), []);
  assert.deepEqual(verrechnet("Vertragsende: 01.06.2025 + 24 Monate = 31.05.2027\nGarantie: 05.03.2025 + 2 Jahre = 04.03.2027", false), [], "ein Vertrag endet am Tag davor");
  assert.deepEqual(verrechnet("Vertragsende: 01.06.2025 + 24 Monate = 30.04.2027", false).map((f) => f.neu), ["Vertragsende: 01.06.2025 + 24 Monate = 31.05.2027"]);
  assert.deepEqual(verrechnet("Frist für 2022: 2022 + 4 Jahre = 31.12.2026 [4]\nJahr: 2022 + 4 Jahre = 2026", false), [], "rechts steht ein Tag");
  assert.deepEqual(verrechnet("Garantie: 05.03.2025 + 2 Jahre = 05.03.2026", false).map((f) => f.neu), ["Garantie: 05.03.2025 + 2 Jahre = 05.03.2027"]);
});

test("Für den Bericht zählt ein erfolgloses Nachsehen nicht, eine erfolglose Teilfrage aus dem Plan schon", () => {
  const p: Punkt[] = [{ wo: "unterlagen", frage: "a", fund: "x [1]" }, { wo: "netz", frage: "b", fund: "Dazu war nichts zu finden (3 Seiten gelesen)." }, { wo: "unterlagen", frage: "c", fund: "Dazu war nichts zu finden (0 Schreiben gelesen).", nach: true }, { wo: "netz", frage: "d", fund: null }];
  assert.deepEqual(fuerBericht(p).map((x) => x.frage), ["a", "b"]);
});

test("Offene Regel: nur mit dem Urteil OFFEN, und dann mit dem Grund", () => {
  assert.equal(regelOffen("ANDERS: Manche Orte erlauben nur 15 % [10].\n\nERGEBNIS: OFFEN"), "Manche Orte erlauben nur 15 % [10].");
  assert.equal(regelOffen("**ANDERS:** nur 15 %\n**ERGEBNIS:** OFFEN"), "nur 15 %");
  assert.equal(regelOffen("ANDERS: nichts\nERGEBNIS: FEST"), "");
  assert.equal(regelOffen("ANDERS: Alles offen gelegt.\nERGEBNIS: FEST"), "");
});

test("Zwei Lösungen mit demselben Ergebnis brauchen keinen Vergleich", () => {
  const a = "RECHNUNG:\nHotel: 2 * 98,00 = 196,00\nANTWORT:\nDu bekommst 244,00 € [1, 2]. Frist ist der 06.01.2027 [3].\nUNSICHER: nichts";
  assert.ok(gleichesErgebnis(a, "RECHNUNG:\nanders\nANTWORT: Es sind 244 € bis zum 6. Januar 2027.\nUNSICHER: der Beleg vom 02.01.2027"));
  assert.ok(!gleichesErgebnis(a, a.replace("244,00 €", "238,40 €")));
  assert.ok(!gleichesErgebnis(a, a.replace("06.01.2027", "05.01.2027")));
});

test("Gegenlesen: ein Satz wird nach seiner Fundstelle berichtigt, ausgerechnete Zahlen gehen dabei nicht verloren", () => {
  const f = "Minderjährige Kinder müssen durch die gesetzlichen Vertreter ebenfalls ausgeschlagen werden. Die Frist beträgt sechs Wochen. Winterreifen vom 1. November bis zum 15. April bei Schnee.";
  const a = (stelle: string, unterschied: string, richtig: string) => `STELLE: ${stelle}\nUNTERSCHIED: ${unterschied}\nRICHTIG: ${richtig}`;
  assert.equal(berichtigt("- Die Ausschlagung schützt auch deine Kinder [6].", a("[10] Kinder müssen ebenfalls …", "dreht es um", "Für deine minderjährigen Kinder müssen die Eltern eigens ausschlagen."), f), "- Für deine minderjährigen Kinder müssen die Eltern eigens ausschlagen [6] [10]");
  assert.equal(berichtigt("- Die Frist läuft bis zum 21.01.2027 [2].", a("[2] sechs Wochen", "nennt einen Tag", "Die Frist beträgt sechs Wochen."), f), "- Die Frist läuft bis zum 21.01.2027 [2].", "der ausgerechnete Tag bleibt");
  assert.equal(berichtigt("- Winterreifenpflicht: gilt bis zum 15.04.2027 [7]", a("[7] …", "lässt den Schnee weg", "Winterreifenpflicht: gilt bis zum 15.04.2026 bei Schnee"), f), "- Winterreifenpflicht: gilt bis zum 15.04.2027 [7]", "ein neuer Tag, der nirgends steht");
  assert.equal(berichtigt("- Badekappe ist Pflicht [2]", a("[2] …", "keiner", "Eine Badekappe ist Pflicht."), f), "- Badekappe ist Pflicht [2]");
  assert.equal(berichtigt("- Badekappe ist Pflicht [2]", a("keine", "steht dort nicht", "Vielleicht ist eine Badekappe Pflicht."), f), "- Badekappe ist Pflicht [2]");
  const zecken = "- Zeckenrisiko im Bayerischen Wald: hoch, da Zecken im Frühjahr aktiv sind [8]";
  assert.equal(berichtigt(zecken, a("[8] Zecken sind im Frühjahr aktiv", "nennt den Ort", "Zecken sind im Frühjahr aktiv, aktuell ganzjährig."), f), zecken, "wovon der Satz handelt, geht nicht verloren");
  assert.equal(berichtigt("- Badekappe ist Pflicht [2]", "", f), "- Badekappe ist Pflicht [2]", "keine Antwort ändert nichts");
});

test("Gegenlesen: ergänzt wird nur, was eine Fundstelle hat und keine fremde Zahl enthält", () => {
  const s = new Map([[4, "Die Einrede muss ausdrücklich erklärt werden."], [7, "Frist 14 Tage."]]);
  assert.deepEqual(ergaenzungen("Du musst dich ausdrücklich auf die Verjährung berufen [4, 12].\n- Antworte innerhalb von 14 Tagen auf das Schreiben [7]", s), ["- Du musst dich ausdrücklich auf die Verjährung berufen [4, 12].", "- Antworte innerhalb von 14 Tagen auf das Schreiben [7]"]);
  assert.deepEqual(ergaenzungen("keine", s), []);
  assert.ok(giltNoch("dazu steht dort nichts anderes → GILT") && !giltNoch("das Schreiben vom 18. Dezember verlängert bis zum 30. April → ÜBERHOLT") && !giltNoch("steht schon im BERICHT → DOPPELT") && !giltNoch(""));
  assert.deepEqual(ergaenzungen("Antworte innerhalb von 30 Tagen auf das Schreiben [7]\nDu musst dich auf die Verjährung berufen [99]\nDu musst dich auf die Verjährung berufen", s), []);
});
