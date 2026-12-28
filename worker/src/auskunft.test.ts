// Was der Denker zu einer Frage zu lesen bekommt. Erfundene Beispiele, ohne Datenbank und ohne Modell.
import { test } from "node:test";
import assert from "node:assert/strict";
import { anfang as anfangRoh, angaben as angabenRoh, behauptetTat, dingZeile, festerTeil as festerTeilRoh, festtage, imZusammenhang, lautWunsch, lesen, mitZusammenhang, ostern, satzweise, stundeJetzt, termineGeteilt, type Zeile, uhrzeit, vielleichtMitteilung, nachSucheNichts, weltuhr, willNachsehen, wortwechsel as wortwechselRoh, zumThema, zusammen } from "./auskunft.ts";
import { db } from "./grundlagen.ts";
import { mitNutzer } from "./grundlagen.ts";
// Alfreds feste Texte tragen den Namen des Menschen markiert (fest`…` in grundlagen.ts). Geprüft wird, was das Modell davon liest
const gelesen = <T>(x: T): T => (typeof x === "string" ? mitNutzer(x, "Kim") : Array.isArray(x) ? x.map(gelesen)
  : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, gelesen(v)])) : x) as T;
const anfang = (...a: Parameters<typeof anfangRoh>) => gelesen(anfangRoh(...a));
const angaben = (...a: Parameters<typeof angabenRoh>) => gelesen(angabenRoh(...a));
const wortwechsel = (...a: Parameters<typeof wortwechselRoh>) => gelesen(wortwechselRoh(...a));
const festerTeil = (...a: Parameters<typeof festerTeilRoh>) => gelesen(festerTeilRoh(...a));

const TAG = "2026-12-10";
const ding = (mehr: Partial<Zeile>): Zeile => ({
  id: 1, art: "aufgabe", titel: "Keller aufräumen", faellig: null, wichtig: false, dringend: false, naechster_schritt: "", erstellt: "2026-12-08",
  verschoben: 0, verschoben_auf: null, stand: "offen", zuletzt: "2026-12-08", eintrag_id: null, um: null, neu_um: null, ...mehr,
});

test("Eine Aufgabe sagt, warum sie heute (nicht) im Plan steht", () => {
  assert.equal(dingZeile(ding({}), 7, 23, TAG), "- „Keller aufräumen“ · offen · Platz 7 von 23, steht heute nicht im Plan · ohne Frist · kann warten · angelegt am Di 8.12.");
  assert.match(dingZeile(ding({ faellig: TAG, wichtig: true }), 1, 23, TAG), /Platz 1, steht jetzt im Plan für heute · heute fällig · wichtig und dringend/);
  assert.match(dingZeile(ding({ erstellt: TAG, neu_um: "8:53" }), 3, 23, TAG), /gibt es erst seit heute 8:53 Uhr$/);
  assert.match(dingZeile(ding({ verschoben_auf: "2026-12-12" }), 0, 23, TAG), /verschoben auf Sa 12\.12\., steht bis dahin nicht im Plan/);
  assert.equal(dingZeile(ding({ titel: "Telefonat", art: "termin", faellig: TAG, um: "13:00" }), 0, 23, TAG), "- „Telefonat“ · Termin, schon vorbei · war heute um 13:00 Uhr · nicht abgehakt");
  assert.equal(dingZeile(ding({ stand: "erledigt", zuletzt: "2026-12-09" }), 0, 23, TAG), "- „Keller aufräumen“ · erledigt am Mi 9.12.");
  assert.equal(dingZeile(ding({ stand: "verworfen", zuletzt: "2026-12-09" }), 0, 23, TAG), "- „Keller aufräumen“ · als unwichtig gestrichen am Mi 9.12.");
  assert.equal(dingZeile(ding({ art: "info" }), 0, 23, TAG), "- „Keller aufräumen“ · nur abgelegt, keine Aufgabe");
});

test("Die Angaben nennen Plan, Dinge zum Thema und Unterlagen, auch wenn es keine gibt", () => {
  const leer = angaben(TAG, { dinge: [], weitere: [], termine: null, sonst: 0, geschickt: null }, [], 0, []);
  assert.match(leer, /^ANGABEN\n\nHeute ist Donnerstag, 10\. Dezember \(2026-12-10\)\.\n/);
  assert.match(leer, /PLAN JETZT:\nFür heute steht nichts im Plan\./);
  assert.match(leer, /DINGE ZUM THEMA:\nkeine/);
  assert.match(leer, /UNTERLAGEN:\nkeine$/);
  assert.match(leer, /Offen sind insgesamt 0 Dinge\./);
  assert.doesNotMatch(leer, /TERMINE|GESCHICKT|WEITERE/);
  assert.match(angaben(TAG, { dinge: [], weitere: [], termine: null, sonst: 0, geschickt: null }, [], 0, [], true), /DINGE ZUM THEMA:\n\(allgemeine Frage ohne besonderes Thema\)/);

  const voll = angaben(TAG, { dinge: [ding({ titel: "Steuer abgeben", faellig: TAG })], weitere: [ding({ titel: "Reifen wechseln", faellig: "2026-12-15" }), ding({})],
    termine: ["09:00 Zahnarzt"], sonst: 4, geschickt: ["Reifen wechseln", "Steuer abgeben"] }, [{ d: ding({}), platz: 5 }], 5,
    [{ nr: 1, eintrag: 9, titel: "Einladung Elternabend", absender: "Schule", quelle: "mail", datum: "2026-12-01", link: null, text: "Der Elternabend ist am 15.12. um 19 Uhr." }]);
  assert.match(voll, /PLAN JETZT:\n1\. Steuer abgeben · heute fällig\n\n/);
  assert.match(voll, /WEITERE OFFENE DINGE:\n- Reifen wechseln · fällig Di 15\.12\.\n- Keller aufräumen · ohne Frist\nDazu noch 4 weitere\./);
  assert.match(voll, /Offen sind insgesamt 5 Dinge\./);
  assert.match(voll, /PLAN, WIE GESCHICKT:\n1\. Reifen wechseln\n2\. Steuer abgeben/);
  assert.match(voll, /TERMINE HEUTE:\n09:00 Zahnarzt/);
  assert.match(voll, /Platz 5 von 5, steht heute nicht im Plan/);
  assert.match(voll, /\[1\] Einladung Elternabend \(von Schule, Di 1\.12\.\)\nDer Elternabend ist am 15\.12\. um 19 Uhr\./);
});

test("Tag und Uhrzeit stehen da, damit Alfred mit Daten rechnen kann: die Uhrzeit auf die Minute und ganz hinten", () => {
  const leer = { dinge: [], weitere: [], termine: null, sonst: 0, geschickt: null };
  assert.match(angaben(TAG, leer, [], 0, [], true), /^ANGABEN\n\nHeute ist Donnerstag, 10\. Dezember \(2026-12-10\)\.\n/);
  assert.doesNotMatch(angaben(TAG, leer, [], 0, [], true), /Es ist/);
  // in deutscher Zeit (im Winter eine Stunde nach UTC)
  assert.equal(uhrzeit(new Date("2026-12-10T09:07:40Z")), "10:07 Uhr (deutsche Zeit)");
  assert.equal(uhrzeit(new Date("2026-12-10T23:59:00Z")), "0:59 Uhr (deutsche Zeit)");
  assert.equal(uhrzeit(new Date("2026-07-01T06:00:00Z")), "8:00 Uhr (deutsche Zeit)");
  // Zum Vergleichen die Stunde als Zahl: "9:05" käme beim Textvergleich nach "14:00"
  assert.equal(stundeJetzt(new Date("2026-12-17T08:05:00Z")), 9);
  assert.equal(stundeJetzt(new Date("2026-12-17T23:30:00Z")), 0);
  assert.equal(stundeJetzt(new Date("2026-07-01T12:00:00Z")), 14);
  assert.equal(wortwechsel("Wann ist der Elternabend?", null, "10:07 Uhr (deutsche Zeit)"), "Es ist jetzt 10:07 Uhr (deutsche Zeit).\nKIM SAGT JETZT: Wann ist der Elternabend?");
});

test("Geht es um Uhrzeiten, steht schon da, wie spät es anderswo ist: Sommerzeit und Datumsgrenze eingerechnet", () => {
  const winter = weltuhr(new Date("2026-12-10T13:03:00Z")), sommer = weltuhr(new Date("2026-07-01T13:03:00Z"));
  assert.match(winter, /^- Weltzeit UTC: 13:03 Uhr\n- Großbritannien, Irland, Portugal: 13:03 Uhr\n/);
  assert.match(winter, /\n- Costa Rica, Guatemala, Nicaragua, Honduras, El Salvador: 7:03 Uhr\n/);
  assert.match(sommer, /El Salvador: 7:03 Uhr\n/);      // dort gibt es keine Sommerzeit
  assert.match(winter, /\n- New York, Florida, Washington, Toronto: 8:03 Uhr\n/);
  assert.match(sommer, /Toronto: 9:03 Uhr\n/);
  assert.match(winter, /\n- Sydney, Melbourne: 0:03 Uhr \(dort ist schon morgen\)\n/);
  assert.doesNotMatch(winter, /[()]/.source === "" ? /x/ : /\((?!dort)/);      // keine Klammern außer dem Hinweis auf den anderen Tag
  assert.match(weltuhr(new Date("2026-12-10T05:00:00Z")), /\n- Hawaii: 19:00 Uhr \(dort ist noch gestern\)$/);
  const mit = wortwechsel("Wie spät ist es jetzt in Tokio?", null, "14:03 Uhr (deutsche Zeit)", new Date("2026-12-10T13:03:00Z"));
  assert.match(mit, /^Es ist jetzt 14:03 Uhr \(deutsche Zeit\)\.\nUHRZEIT ANDERSWO:\n- Weltzeit UTC: 13:03 Uhr\n[\s\S]*\n\nKIM SAGT JETZT: Wie spät/);
  assert.doesNotMatch(wortwechsel("Wann ist der Elternabend?", null, "14:03 Uhr (deutsche Zeit)"), /ANDERSWO/);
  for (const hier of ["Wie spät ist es?", "Wie viel Uhr ist es jetzt gerade", "Wieviel Uhr haben wir denn?"]) assert.doesNotMatch(wortwechsel(hier, null, "14:03 Uhr (deutsche Zeit)"), /ANDERSWO/, hier);
  for (const dort of ["Wie spät ist es in Rom?", "Uhrzeit in Tokio?", "Wie viel Uhr ist es bei Tante Erna in Kanada?"]) assert.match(wortwechsel(dort, null, "14:03 Uhr (deutsche Zeit)"), /ANDERSWO/, dort);
  assert.match(wortwechsel("Und jetzt?", { frage: "Wie spät ist es in Rom?", antwort: "In Rom ist es 14:03 Uhr." }, "14:03 Uhr (deutsche Zeit)"), /ANDERSWO/);
});

test("Eine abgeschnittene Antwort des Modells zählt, soweit sie dasteht", () => {
  assert.deepEqual(lesen('{"absicht":"antwort","antwort":"Es sind noch 14 Tage."}'), { absicht: "antwort", antwort: "Es sind noch 14 Tage." });
  assert.deepEqual(lesen('{"absicht":"vergessen","antwort":"","vergiss":"3"}'), { absicht: "vergessen", antwort: "", vergiss: "3" });
  // Eine Liste, die davonläuft, bis die Antwort abbricht: Die Absicht steht trotzdem fest
  const kaputt = lesen('{"absicht":"vergessen","antwort":"","belege":[3,5,22,23,24,25,26,27,28');
  assert.equal(kaputt.absicht, "vergessen");
  assert.equal(kaputt.vergiss, "");
  assert.equal(lesen('{"absicht":"antwort","antwort":"Der Elternabend ist am Donnerstag um sie').antwort, "Der Elternabend ist am Donnerstag um sie");
  assert.throws(() => lesen('{"absicht":"antw'));
  assert.throws(() => lesen(""));
});

test("Der Anfang der Eingabe hängt nicht von der Frage ab: Das Modell liest ihn beim Weckwort schon vor", () => {
  const lage = { dinge: [ding({ titel: "Steuer abgeben", faellig: TAG })], weitere: [], termine: ["09:00 Zahnarzt"], sonst: 0, geschickt: null };
  const fest = festerTeil(TAG, lage, 1, "- Paperless: ja, rund 100 Dokumente, seit 3/2026\n- Aufgaben: ja, alle\n- Alles andere: nein");
  const vorab = anfang(fest, ["Die Restmülltonne wird dienstags geleert."]);
  assert.match(vorab, /ALFRED LIEST MIT:\n- Paperless: ja, rund 100 Dokumente, seit 3\/2026\n- Aufgaben: ja, alle\n- Alles andere: nein\n\nGEDÄCHTNIS \(das hat Kim dir früher gesagt\):\n1\. Die Restmülltonne wird dienstags geleert\.$/);
  const stelle = { nr: 1, eintrag: 9, titel: "Einladung Elternabend", absender: "Schule", quelle: "mail", datum: "2026-12-01", link: null, text: "Der Elternabend ist am 15.12. um 19 Uhr." };
  for (const [dinge, stellen, satz] of [[[], [], "Wie spät ist es?"], [[{ d: ding({}), platz: 5 }], [stelle], "Wann ist der Elternabend?"]] as const) {
    const eingabe = `${vorab}\n\n${zumThema(TAG, [...dinge], 1, [...stellen])}\n\n${wortwechsel(satz, null, "10:07 Uhr")}`;
    assert.ok(eingabe.startsWith(vorab + "\n\nDINGE ZUM THEMA:"));
  }
  assert.equal(anfang(fest, []), `ANGABEN\n\n${fest}`);
});

test("Die Termine der nächsten Tage stehen mit Wochentag und Datum da, die von heute nur mit Uhrzeit", () => {
  const kal = [{ tag: TAG, zeile: "18:00 Training" }, { tag: "2026-12-11", zeile: "ganztägig Urlaub" }, { tag: "2026-12-14", zeile: "09:30 Zahnarzt" }];
  const g = termineGeteilt(kal, TAG);
  assert.deepEqual(g.termine, ["18:00 Training"]);
  assert.deepEqual(g.demnaechst, ["Freitag 11.12. (morgen): ganztägig Urlaub", "Samstag 12.12. (übermorgen): keine Termine", "Montag 14.12. (in 4 Tagen): 09:30 Zahnarzt"]);
  const fest = festerTeil(TAG, { dinge: [], weitere: [], sonst: 0, ...g, geschickt: null }, 0, "");
  assert.match(fest, /TERMINE HEUTE:\n18:00 Training\n\nTERMINE DEMNÄCHST \(die nächsten 30 Tage\):\nFreitag 11\.12\. \(morgen\): ganztägig Urlaub\n/);
  assert.deepEqual(termineGeteilt([{ tag: "2026-12-18", zeile: "10:00 Fahrradwerkstatt" }], TAG).demnaechst,
    ["Freitag 11.12. (morgen): keine Termine", "Samstag 12.12. (übermorgen): keine Termine", "Freitag 18.12. (in 8 Tagen): 10:00 Fahrradwerkstatt"], "ein freier Morgen steht ausdrücklich da");
  assert.match(festerTeil(TAG, { dinge: [], weitere: [], sonst: 0, ...termineGeteilt([], TAG), geschickt: null }, 0, ""), /\(übermorgen\): keine Termine/);
  assert.deepEqual(termineGeteilt(null, TAG), { termine: null, demnaechst: null }, "ohne Kalender nichts");
});

test("Ist der Kalender für heute leer, steht das da: Dann weiß das Modell, dass Alfred nachgesehen hat", () => {
  const lage = (termine: string[] | null) => ({ dinge: [], weitere: [], termine, sonst: 0, geschickt: null });
  assert.match(festerTeil(TAG, lage([]), 0, ""), /TERMINE HEUTE: keine, der Kalender ist für heute leer\./);
  assert.doesNotMatch(festerTeil(TAG, lage(null), 0, ""), /TERMINE HEUTE/, "ohne Kalender keine Zeile");
  assert.match(festerTeil(TAG, lage(["18:00 Training"]), 0, ""), /TERMINE HEUTE:\n18:00 Training/);
});

test("Eine Fundstelle kommt ganz: Die gesuchte Zeile steht oft erst weiter hinten", () => {
  const lang = "Bericht über die Untersuchung des Fahrzeugs. ".repeat(12) + "Nächste Hauptuntersuchung: November 2028.";
  assert.ok(lang.length > 500);
  const text = zumThema(TAG, [], 0, [{ nr: 1, eintrag: 4, titel: "Prüfbericht", absender: "", quelle: "paperless", datum: "2026-11-03", link: null, text: lang }]);
  assert.match(text, /Nächste Hauptuntersuchung: November 2028\.$/);
});

test("Fundstellen zum Satz gehen vor, die zum Gespräch davor füllen auf", () => {
  const s = (eintrag: number, text: string) => ({ nr: 9, eintrag, titel: "T" + eintrag, absender: "", quelle: "mail", datum: "2026-12-01", link: null, text });
  const eigene = [s(1, "a"), s(2, "b"), s(3, "c")], breit = [s(1, "a"), s(7, "x")];
  assert.deepEqual(zusammen(eigene, [], 3).map((x) => [x.nr, x.eintrag]), [[1, 1], [2, 2], [3, 3]]);
  assert.deepEqual(zusammen(eigene, breit, 3).map((x) => [x.nr, x.eintrag]), [[1, 1], [2, 2], [3, 7]]);
  assert.deepEqual(zusammen([], breit, 3).map((x) => x.eintrag), [1, 7]);
});

test("Feiertage sind ausgerechnet, auch die beweglichen", () => {
  assert.equal(ostern(2025), "2025-04-20");
  assert.equal(ostern(2026), "2026-04-05");
  assert.equal(ostern(2027), "2027-03-28");
  const f = festtage(TAG, 12);
  assert.equal(f[0], "Heiligabend: Do 24.12. (in 14 Tagen)");
  assert.equal(f[1], "Erster Weihnachtstag: Fr 25.12. (in 15 Tagen)");
  assert.ok(f.includes("Silvester: Do 31.12. (in 21 Tagen)"));
  assert.ok(f.includes("Neujahr: Fr 1.1.2027 (in 22 Tagen)"));
  assert.ok(f.includes("Karfreitag: Fr 26.3.2027 (in 106 Tagen)"));
  assert.ok(f.includes("Ostersonntag: So 28.3.2027 (in 108 Tagen)"));
  assert.ok(f.includes("Christi Himmelfahrt: Do 6.5.2027 (in 147 Tagen)"));
  assert.ok(f.includes("Pfingstsonntag: So 16.5.2027 (in 157 Tagen)"));
  assert.equal(festtage("2026-12-24", 1)[0], "Heiligabend: Do 24.12. (heute)");
  assert.match(angaben(TAG, { dinge: [], weitere: [], termine: null, sonst: 0, geschickt: null }, [], 0, []), /FESTE TAGE \(schon ausgerechnet\):\nHeiligabend: Do 24\.12\. \(in 14 Tagen\)\n/);
});

test("Sätze kommen einzeln, sobald das Modell sie fertig geschrieben hat", () => {
  const lauf = (ganz: string) => {
    const saetze: string[] = [];
    const weiter = satzweise((s) => saetze.push(s));
    for (let i = 1; i <= ganz.length; i++) weiter(ganz.slice(0, i));     // Zeichen für Zeichen, wie beim Schreiben
    return saetze;
  };
  assert.deepEqual(lauf('{"absicht":"antwort","antwort":"Der Keller ist heute nicht dabei [1]. Drei Dinge mit Frist gehen vor.","notiz":"","belege":[1]}'),
    ["Der Keller ist heute nicht dabei.", "Drei Dinge mit Frist gehen vor."]);
  // Ein Auftrag wird nie vorgelesen, und für "nichts gefunden" hat Alfred einen eigenen Satz
  assert.deepEqual(lauf('{"absicht":"auftrag","antwort":"","notiz":"Morgen Oma anrufen.","belege":[]}'), []);
  assert.deepEqual(lauf('{"absicht":"antwort","antwort":"Dazu finde ich nichts.","notiz":"","belege":[]}'), []);
  assert.deepEqual(lauf('{"absicht":"antwort","antwort":"Dazu finde ich nichts im Plan. Frag morgen noch einmal.","notiz":"","belege":[]}'),
    ["Dazu finde ich nichts im Plan.", "Frag morgen noch einmal."]);
  // Der erste Satz ist da, bevor der zweite fertig ist
  const frueh: string[] = [];
  satzweise((s) => frueh.push(s))('{"absicht":"antwort","antwort":"Es sind noch 14 Tage. Danach ko');
  assert.deepEqual(frueh, ["Es sind noch 14 Tage."]);
});

test("Das Gespräch bisher steht vor dem neuen Satz", () => {
  assert.equal(wortwechsel("Wann ist der Elternabend?"), "KIM SAGT JETZT: Wann ist der Elternabend?");
  assert.equal(wortwechsel("Und wo?", { frage: "Wann ist der Elternabend?", antwort: "Am 15.12. um 19 Uhr." }),
    "GESPRÄCH BISHER:\nKim: Wann ist der Elternabend?\nAlfred: Am 15.12. um 19 Uhr.\n\nKIM SAGT JETZT: Und wo?");
  // Das ganze Gespräch, nicht nur der letzte Wechsel: Worum es ging, steht oft im ersten
  assert.equal(wortwechsel("Am Abend vorher.", { frage: "Wie wäre es, wenn du mich dran erinnerst?", antwort: "Um wie viel Uhr soll ich klingeln?",
    frueher: [{ frage: "Wann holt Musterstadt den Sperrmüll ab?", antwort: "Am Samstag, dem 20. Februar." }] }),
    "GESPRÄCH BISHER:\nKim: Wann holt Musterstadt den Sperrmüll ab?\nAlfred: Am Samstag, dem 20. Februar.\n" +
    "Kim: Wie wäre es, wenn du mich dran erinnerst?\nAlfred: Um wie viel Uhr soll ich klingeln?\n\nKIM SAGT JETZT: Am Abend vorher.");
});

test.after(() => db.end());

test("Alfred sagt nicht 'notiert', bevor etwas notiert ist", () => {
  for (const s of ["Ich habe den Keller für morgen notiert.", "Alles klar, das habe ich für morgen aufgenommen.", "Notiert.", "Ich trage das für Freitag ein.",
    "Ich nehme den Keller für morgen auf.", "Ist notiert.", "Ich merke mir das."]) assert.equal(behauptetTat(s), true, s);
  for (const s of ["Ich habe dazu keine Verbindung nach draußen.", "Die Steuererklärung hast du am Montag erledigt.", "Der Zahnarzt ist für Montag eingetragen.",
    "Ich nehme an, dass der Keller warten kann.", "Heute sind es drei Dinge.", "Das hast du gestern notiert."]) assert.equal(behauptetTat(s), false, s);
  // Beim satzweisen Sprechen bleibt so ein Satz stumm, auch was danach kommt
  const gesagt: string[] = [];
  const hoer = satzweise((s) => gesagt.push(s));
  const ganz = JSON.stringify({ absicht: "antwort", antwort: "Ich habe den Keller für morgen notiert. Er steht dann im Plan.", notiz: "", belege: [] });
  for (let i = 1; i <= ganz.length; i++) hoer(ganz.slice(0, i));
  assert.deepEqual(gesagt, []);
  // Eine Antwort, die mit "ich" anfängt und nichts behauptet, kommt in ganzen Sätzen
  const gesagt2: string[] = [];
  const hoer2 = satzweise((s) => gesagt2.push(s));
  const ganz2 = JSON.stringify({ absicht: "antwort", antwort: "Ich sehe dazu drei Dinge, zwei davon mit Frist. Das dritte kann warten.", notiz: "", belege: [] });
  for (let i = 1; i <= ganz2.length; i++) hoer2(ganz2.slice(0, i));
  assert.deepEqual(gesagt2, ["Ich sehe dazu drei Dinge, zwei davon mit Frist.", "Das dritte kann warten."]);
});

test("Auf eine Mitteilung sagt Alfred nie, er finde dazu nichts: Sie wird notiert", () => {
  // Ob es wirklich eine Mitteilung ist, entscheidet danach das Modell am Sinn. Hier nur: Kann es überhaupt eine sein?
  assert.equal(vielleichtMitteilung("Unsere Restmülltonne wird immer dienstags geleert.", "Dazu finde ich nichts."), true);
  assert.equal(vielleichtMitteilung("Der Schornsteinfeger war heute schon da.", ""), true);
  assert.equal(vielleichtMitteilung("Ich will wissen, wann ich heute zum Training muss.", "Dazu finde ich nichts."), true, "ohne Fragezeichen fragt das Modell nach dem Sinn");
  assert.equal(vielleichtMitteilung("Wann kommt die Restmülltonne?", "Dazu finde ich nichts."), false, "mit Fragezeichen bleibt es eine Frage");
  assert.equal(vielleichtMitteilung("Unsere Restmülltonne wird immer dienstags geleert.", "Gut zu wissen."), false, "eine echte Antwort bleibt stehen");
  assert.equal(vielleichtMitteilung("Ach so.", "Dazu finde ich nichts."), false, "ein Einwurf wird keine Notiz");
});

test("Der beste Fund steht im Zusammenhang da: die Abschnitte davor und danach, bis eine Seite voll ist", () => {
  const rechnung = ["Werkstatt Beispiel, Rechnung 17. Auftrag: Hauptuntersuchung fällig, bitte durchführen.", "Ausgeführt am 12. März: Hauptuntersuchung nach Paragraf 29.", "Summe 120,00 Euro."];
  assert.equal(imZusammenhang(rechnung[0], rechnung), rechnung.join("\n"), "eine kurze Rechnung steht ganz da");
  assert.equal(imZusammenhang(rechnung[2], rechnung), rechnung.join("\n"), "auch wenn die Stelle am Ende liegt");
  assert.equal(imZusammenhang("steht nirgends", rechnung), "steht nirgends");
  const lang = Array.from({ length: 9 }, (_, i) => `Abschnitt ${i} ` + "x".repeat(700));
  const mitte = imZusammenhang(lang[4], lang);
  assert.ok(mitte.includes(lang[4]) && mitte.includes(lang[5]) && mitte.length <= 2000 + 2, "aus einem langen Dokument nur die Umgebung");
  assert.ok(!mitte.includes(lang[0]) && !mitte.includes(lang[8]));

  const s = (nr: number, eintrag: number, text: string) => ({ nr, eintrag, titel: "T", absender: null, quelle: "paperless", datum: "2026-03-12", link: null, text });
  const aus = mitZusammenhang([s(1, 7, rechnung[0]), s(2, 9, "eine andere Mail"), s(3, 7, rechnung[2])] as any, rechnung);
  assert.deepEqual(aus.map((x) => [x.nr, x.eintrag]), [[1, 7], [2, 9]], "was im ersten Fund schon steht, kommt nicht doppelt");
  assert.equal(aus[0].text, rechnung.join("\n"));
  assert.deepEqual(mitZusammenhang([], []), []);
});

test("In die Unterlagen sieht Alfred nur, wenn die Antwort sie braucht", () => {
  assert.match(zumThema("2026-12-10", [], 0, null), /UNTERLAGEN:\nnoch nicht nachgesehen$/);
  assert.match(zumThema("2026-12-10", [], 0, []), /UNTERLAGEN:\nkeine$/);
  assert.equal(willNachsehen({ absicht: "nachsehen", antwort: "" }, false), true);
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "Dazu finde ich nichts." }, false), true, "nichts gefunden, ohne gesucht zu haben");
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "Es ist 14:03 Uhr." }, false), false);
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "Dazu finde ich nichts." }, true), false, "eine Mitteilung wird notiert, nicht gesucht");
  assert.equal(willNachsehen({ absicht: "auftrag", antwort: "" }, false), false);
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "Dazu gibt es keine Angabe in meinem Gedächtnis." }, false), true, "auch anders gesagt");
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "Das weiß ich nicht, dafür habe ich keine Verbindung nach draußen." }, false), false, "das Wetter steht in keiner Unterlage");
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "Nein, das lese ich nicht mit." }, false), false);
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "Dazu gibt es noch keine Aufgabe." }, false), false);
});

test("Gesprochene Sätze sind als gesprochen gekennzeichnet: Das Gehör verhört sich manchmal", () => {
  assert.match(wortwechsel("Welches Fritz Pox ist gemeint?", null, "", new Date(), true), /KIM SAGT JETZT \(gesprochen\): Welches Fritz Pox ist gemeint\?$/);
  assert.match(wortwechsel("Welches Fritz Pox ist gemeint?"), /KIM SAGT JETZT: Welches/);
});

test("Nach dem Nachsehen ohne Fund: auch ein Satz mit Fragezeichen am Ende kann eine Aufgabe enthalten", () => {
  const satz = "Ich muss heute noch den Ruderverein anschreiben. Kannst du mir die Adresse raussuchen?";
  assert.equal(vielleichtMitteilung(satz, "Dazu finde ich nichts."), false, "vor dem Suchen spart das Fragezeichen die Rückfrage");
  assert.equal(nachSucheNichts(satz, "Dazu finde ich nichts."), true);
  assert.equal(nachSucheNichts(satz, ""), true);
  assert.equal(nachSucheNichts(satz, "Die Einladung kam von Lea Beispiel."), false, "wer etwas gefunden hat, antwortet");
  assert.equal(nachSucheNichts("Wann ist der Elternabend?", "Dazu finde ich nichts."), false, "zu kurz für eine Aufgabe");
});

test("Lautstärke: eine genannte Stufe geht vor, sonst Richtung und wie sehr (18.12.)", () => {
  assert.equal(lautWunsch({ stimme: "lauter", genannte_stufe: 7, wie_sehr: "etwas" }), "stufe 7");
  assert.equal(lautWunsch({ stimme: "leiser", genannte_stufe: 0, wie_sehr: "ganz" }), "stufe 0");
  assert.equal(lautWunsch({ stimme: "lauter", genannte_stufe: -1, wie_sehr: "etwas" }), "lauter");
  assert.equal(lautWunsch({ stimme: "leiser", genannte_stufe: -1, wie_sehr: "viel" }), "viel leiser");
  assert.equal(lautWunsch({ stimme: "lauter", genannte_stufe: -1, wie_sehr: "ganz" }), "am lautesten");
  assert.equal(lautWunsch({ stimme: "anderes", genannte_stufe: 3, wie_sehr: "etwas" }), null, "der Fernseher auf Stufe 3");
  assert.equal(lautWunsch({ stimme: "" }), null, "die Rückfrage ging nicht");
});
