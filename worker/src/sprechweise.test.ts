import { test } from "node:test";
import assert from "node:assert/strict";
import { befehl, wartetAufAntwort, feldBisher, fragtModell, fuersOhr, ganzeSaetze, geist, istFrage, passtZu, stichworte } from "./sprechweise.ts";

test("Gesprochene Sätze werden Befehle", () => {
  for (const satz of ["Was ist heute dran?", "Alfred, was steht heute an?", "Was liegt heute an", "Mein Plan für heute.", "Heute", "Was muss ich heute machen?"])
    assert.equal(befehl(satz), "/heute", satz);
  for (const satz of ["Was ist noch offen?", "Zeig mir alles Offene", "Offene Aufgaben", "Was ist denn noch alles offen?"])
    assert.equal(befehl(satz), "/offen", satz);
  for (const satz of ["Hilfe", "Was kannst du?", "Alfred, was kannst du alles?"]) assert.equal(befehl(satz), "/hilfe", satz);
});

test("Abhaken mit Zahlwort", () => {
  assert.equal(befehl("Eins ist erledigt."), "1 erledigt");
  assert.equal(befehl("1 erledigt"), "1 erledigt");
  assert.equal(befehl("Die Zwei auf morgen"), "2 morgen");
  assert.equal(befehl("Nummer drei streichen"), "3 unwichtig");
  assert.equal(befehl("Das Erste habe ich geschafft!"), "1 erledigt");
  assert.equal(befehl("Alfred, die Zweite bitte verschieben"), "2 morgen");
  assert.equal(befehl("Drei ist unwichtig"), "3 unwichtig");
});

test("Notizen bleiben Notizen", () => {
  for (const satz of ["Heute Oma anrufen", "Morgen Oma anrufen", "Eins noch: Milch kaufen", "Zwei Karten für Samstag besorgen",
    "Was ist heute dran bei der Steuer, bitte nachsehen und Unterlagen suchen", "Drei Eier kaufen", "Plan für den Urlaub machen", "/heute", "1"])
    assert.equal(befehl(satz), satz, satz);
});

test("Fürs Ohr: Auszeichnungen und Zeichen weg, Daten ausgeschrieben", () => {
  assert.equal(fuersOhr("Notiert: <b>Oma anrufen</b> · morgen fällig"), "Notiert: Oma anrufen, morgen fällig.");
  assert.equal(fuersOhr("Notiert: <b>Geschenk &amp; Karte für Papa besorgen</b> · fällig Sa 12.12."), "Notiert: Geschenk & Karte für Papa besorgen, fällig Samstag, 12. Dezember.");
  assert.equal(fuersOhr("Erledigt ✅ Oma anrufen"), "Erledigt Oma anrufen.");
  assert.equal(fuersOhr("<b>Kann warten</b>\n• Steuer abgeben · fällig Mo 14.12. · etwa 30 Min\n• Paket abholen"),
    "Kann warten. Steuer abgeben, fällig Montag, 14. Dezember, etwa 30 Minuten. Paket abholen.");
  assert.equal(fuersOhr("Termin um 15:00 und um 08:30 Uhr, dauert etwa 1 Std"), "Termin um 15 Uhr und um 8 Uhr 30, dauert etwa eine Stunde.");
  assert.equal(fuersOhr("Mehr unter https://example.org/x?y=1 oder mit /heute"), "Mehr unter oder mit heute.");
  assert.equal(fuersOhr("Abgabe bis 31.01.2027"), "Abgabe bis 31. Januar 2027.");
});

test("Fürs Ohr: lange Nachrichten enden an einem Satzende", () => {
  const lang = Array.from({ length: 40 }, (_, i) => `• Aufgabe Nummer ${i + 1} erledigen`).join("\n");
  const kurz = fuersOhr(lang, 200);
  assert.ok(kurz.length < 240, String(kurz.length));
  assert.ok(kurz.endsWith("erledigen. Den Rest findest du im Chat."), kurz);
});

test("Was die Erkennung bei Stille erfindet, zählt nicht", () => {
  for (const t of ["", " ... ", "Untertitel der Amara.org-Community", "Vielen Dank fürs Zuschauen!", "Untertitelung des ZDF, 2020", "[Musik]"]) assert.equal(geist(t), true, t);
  for (const t of ["Morgen Oma anrufen", "Eins erledigt.", "Danke"]) assert.equal(geist(t), false, t);
});

test("Eine Frage ist ein einzelner Satz mit Fragezeichen", () => {
  for (const satz of ["Wieso steht in meinen Aufgaben für heute nicht drin, dass ich den Keller aufräumen soll?", "Wann ist der Elternabend?",
    "Alfred, wie viel ist noch offen?", "Hallo Alfred. Habe ich die Stromrechnung schon bezahlt?", "Was kostet der Kurs am 12.12.?"])
    assert.equal(istFrage(satz), true, satz);
});

test("Fragen, die das Ohr zerlegt oder ohne Fragezeichen liefert, bleiben Fragen", () => {
  for (const satz of ["Wie weit noch? Bis zum Sommer?", "Wann ist Pfingsten", "Und wie viele Tage sind es noch bis Silvester.",
    "Alfred, welches Datum haben wir heute", "Sag mal, wie spät ist es"])
    assert.equal(istFrage(satz), true, satz);
  for (const satz of ["Wasser für den Keller besorgen", "Wien buchen", "Wann immer es geht, Oma anrufen. Und Blumen mitbringen."])
    assert.equal(istFrage(satz), false, satz);
});

test("Was keine Frage ist, bleibt eine Notiz", () => {
  for (const satz of ["Morgen Oma anrufen", "Wann der Elternabend ist, noch klären", "Kannst du mich morgen an den Zahnarzt erinnern?",
    "Alfred, könntest du bitte notieren, dass der Keller dran ist?", "Erinnerst du mich an die Mülltonnen?", "Notier dir bitte: Reifen wechseln?",
    "Morgen Oma anrufen. Hat sie eigentlich schon Geburtstag gehabt?", "Einkaufen\nBrauchen wir noch Milch?", "/heute?", "?"])
    assert.equal(istFrage(satz), false, satz);
});

test("Tragende Wörter einer Frage finden Aufgaben zum Thema", () => {
  const s = stichworte("Wieso steht in meinen Aufgaben für heute nicht drin, dass ich den Keller aufräumen soll?");
  assert.deepEqual(s, ["keller", "aufräum"]);
  assert.equal(passtZu("Keller entrümpeln", s), true);
  assert.equal(passtZu("Aufräumen im Kellerabteil", s), true);
  assert.equal(passtZu("Steuererklärung abgeben", s), false);
  assert.deepEqual(stichworte("Was ist heute noch offen?"), []);
  assert.deepEqual(stichworte("Und wie viele davon haben eine Frist?"), []);
});

test("Aus dem halbfertigen JSON kommt, was vom Feld schon dasteht", () => {
  assert.equal(feldBisher('{"art":"antw', "antwort"), null);
  assert.deepEqual(feldBisher('{"art":"antwort","antwort":"Heute sind es zw', "antwort"), { text: "Heute sind es zw", zu: false });
  assert.deepEqual(feldBisher('{ "art": "antwort",\n  "antwort": "Er sagt \\"Ja\\". Und d', "antwort"), { text: 'Er sagt "Ja". Und d', zu: false });
  assert.deepEqual(feldBisher('{"art":"antwort","antwort":"Zeile\\nzwei \\u00fcber","notiz":""', "antwort"), { text: "Zeile\nzwei über", zu: true });
  assert.deepEqual(feldBisher('{"art":"antwort","antwort":"halb \\', "antwort"), { text: "halb ", zu: false });
  assert.deepEqual(feldBisher('{"art":"antwort","antwort":"halb \\u00', "antwort"), { text: "halb ", zu: false });
  assert.deepEqual(feldBisher('{"art":"auftrag","antwort":"","notiz":"Morgen', "art"), { text: "auftrag", zu: true });
});

test("Sätze werden einzeln fertig, Zahlen und Abkürzungen trennen nicht", () => {
  assert.deepEqual(ganzeSaetze("Heiligabend ist am 24. Dezember. Es sind noch 14 Ta", false), ["Heiligabend ist am 24. Dezember."]);
  assert.deepEqual(ganzeSaetze("Heiligabend ist am 24. Dezember. Es sind noch 14 Tage.", false), ["Heiligabend ist am 24. Dezember."]);
  assert.deepEqual(ganzeSaetze("Heiligabend ist am 24. Dezember. Es sind noch 14 Tage.", true), ["Heiligabend ist am 24. Dezember.", "Es sind noch 14 Tage."]);
  assert.deepEqual(ganzeSaetze("Das geht z. B. am Montag. Dr. Beispiel hat dann Zeit! Passt das? Gut", true),
    ["Das geht z. B. am Montag.", "Dr. Beispiel hat dann Zeit!", "Passt das?", "Gut"]);
  assert.deepEqual(ganzeSaetze("Der „Keller“ ist dran.“ Danach kommt", false), ["Der „Keller“ ist dran.“"]);
  assert.deepEqual(ganzeSaetze("Noch nichts", false), []);
  assert.deepEqual(ganzeSaetze("Ostersonntag ist am 28. März 2027. Es sind noch 108 Tage. Am 3.12. ist nichts.", true),
    ["Ostersonntag ist am 28. März 2027.", "Es sind noch 108 Tage.", "Am 3.12. ist nichts."]);
  // Früh anfangen: Das erste Stück darf an einem Komma enden, wenn es lang genug ist. Danach nur noch ganze Sätze
  assert.deepEqual(ganzeSaetze("Der Keller steht heute nicht im Plan, weil drei Dinge mit Frist vorgehen, und d", false, true), ["Der Keller steht heute nicht im Plan,"]);
  assert.deepEqual(ganzeSaetze("Der Keller steht heute nicht im Plan, weil drei Dinge vorgehen, also morgen. Gut so.", true, true),
    ["Der Keller steht heute nicht im Plan,", "weil drei Dinge vorgehen, also morgen.", "Gut so."]);
  assert.deepEqual(ganzeSaetze("Ja, das stimmt so. Der Rest kommt morgen, wenn es passt.", true, true), ["Ja, das stimmt so.", "Der Rest kommt morgen, wenn es passt."]);
  assert.deepEqual(ganzeSaetze("Das kostet zusammen etwa 1,5 Stunden deiner Zeit", false, true), []);
  assert.deepEqual(ganzeSaetze("", true), []);
});

test("Bei jedem freien Satz entscheidet das Modell, was gemeint ist: nur Abkürzungen und lange Texte nicht", () => {
  for (const satz of ["Wann ist der Elternabend?", "Morgen Oma anrufen", "Das mit dem Zahnarzt stimmt nicht mehr, streich das.", "Erzähl mir etwas über den Mond", "Okay."])
    assert.equal(fragtModell(befehl(satz)), true, satz);
  for (const satz of ["/heute", "Was ist heute dran?", "Eins ist erledigt", "2 morgen", "3", "", "Erste Zeile\nzweite Zeile", "Ein sehr langer Einfall. ".repeat(30)])
    assert.equal(fragtModell(befehl(satz)), false, satz);
});

test("Wie lange das Modell geladen bleibt: eine Dauer oder -1 für immer", async () => {
  const { haltezeit } = await import("./denker.ts");
  assert.equal(haltezeit("10m"), "10m");
  assert.equal(haltezeit("-1"), -1);
  assert.equal(haltezeit(" 0 "), 0);
  assert.equal(haltezeit(""), "10m");
});

test("Der Morgengruß ist eine Abkürzung fürs Morgengespräch, ein Satz mit mehr darin nicht", () => {
  for (const satz of ["Good morning.", "Guten Morgen, Alfred!", "Hey Alfred, guten Morgen", "Morgen!", "Moin"]) assert.equal(befehl(satz), "/heute", satz);
  for (const satz of ["Guten Morgen, wann muss ich heute zum Zahnarzt?", "Morgen muss ich die Reifen wechseln", "Morgen früh weck mich um sieben"]) assert.notEqual(befehl(satz), "/heute", satz);
});

test("Am Sprachgerät wartet Alfred auf jede Antwort, auch auf Abkürzungen; nur ein langer Text ist gleich eine Notiz", () => {
  for (const satz of ["Good morning.", "Guten Morgen", "Was steht heute an?", "Eins ist erledigt", "Hilfe", "Wie spät ist es?", "Ich muss noch Milch kaufen"])
    assert.equal(wartetAufAntwort(satz), true, satz);
  for (const satz of ["", "Einkauf:\nMilch\nBrot", "x ".repeat(300)]) assert.equal(wartetAufAntwort(satz), false, JSON.stringify(satz.slice(0, 20)));
});

test("Mithören: Die Stücke eines Satzes werden ein Text, der Punkt mitten im Satz wird ein Komma", async () => {
  const { ausStuecken, stueckeVerbinden } = await import("./gespraech.ts");
  assert.equal(stueckeVerbinden(["Kannst du mir morgen früh.", "Noch mal sagen, dass ich die Säge zurückbringen muss?"]), "Kannst du mir morgen früh, Noch mal sagen, dass ich die Säge zurückbringen muss?");
  assert.equal(stueckeVerbinden(["Was war das?", "Sag es noch mal."]), "Was war das? Sag es noch mal.");
  assert.equal(stueckeVerbinden(["", "Stopp."]), "Stopp.", "ein Geräusch vorweg zählt nicht");
  assert.equal(await ausStuecken("gibt-es-nicht", 2), null, "fehlt etwas, hört Alfred den Satz im Ganzen an");
});
