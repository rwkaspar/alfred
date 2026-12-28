import test from "node:test";
import assert from "node:assert/strict";
import { anfangen, dreiDinge, dringlichkeit, feld, festeZeit, punkte, sortiert, vorlauf, zurWahl, type Kandidat } from "./rangfolge.ts";
import { ortszeit, datumKurz, heute, plusTage, tageZwischen, uhrzeit } from "./grundlagen.ts";
import { zerlegen, ausHtml, saeubern } from "./text.ts";
import { amPfad, einsetzen } from "./mcp.ts";

const HEUTE = "2026-12-07";
let nr = 0;
const k = (teil: Partial<Kandidat>): Kandidat => ({
  id: ++nr, art: "aufgabe", titel: "x", faellig: null, wichtig: false, dringend: false,
  naechster_schritt: "", erstellt: HEUTE, verschoben: 0, verschoben_auf: null, ...teil,
});

test("Eisenhower-Feld", () => {
  assert.equal(feld(k({ wichtig: true, dringend: true }), HEUTE), 1);
  assert.equal(feld(k({ wichtig: true }), HEUTE), 2);
  assert.equal(feld(k({ dringend: true }), HEUTE), 3);
  assert.equal(feld(k({}), HEUTE), 4);
  // morgen fällig zählt als dringend, auch wenn das Modell es nicht gesagt hat
  assert.equal(feld(k({ wichtig: true, faellig: "2026-12-08" }), HEUTE), 1);
});

test("Überfälliges schlägt Wichtiges ohne Frist", () => {
  const mahnung = k({ titel: "Mahnung", wichtig: true, faellig: "2026-12-05" });
  const idee = k({ titel: "Idee", wichtig: true });
  assert.ok(punkte(mahnung, HEUTE) > punkte(idee, HEUTE));
});

test("höchstens drei, Reihenfolge nach Punkten", () => {
  const liste = [
    k({ titel: "egal" }),
    k({ titel: "wichtig", wichtig: true }),
    k({ titel: "heute fällig", wichtig: true, faellig: HEUTE }),
    k({ titel: "dringend", dringend: true }),
    k({ titel: "überfällig", wichtig: true, dringend: true, faellig: "2026-12-01" }),
  ];
  assert.deepEqual(dreiDinge(liste, HEUTE).map((x) => x.titel), ["überfällig", "heute fällig", "wichtig"]);
});

test("Verschobenes, Ablage und ferne Termine stehen nicht zur Wahl", () => {
  const liste = [
    k({ titel: "auf morgen", verschoben_auf: "2026-12-08" }),
    k({ titel: "wieder da", verschoben_auf: HEUTE }),
    k({ titel: "Beleg", art: "ablage" }),
    k({ titel: "Info", art: "info" }),
    k({ titel: "Elternabend nächste Woche", art: "termin", faellig: "2026-12-15" }),
    k({ titel: "Zahnarzt morgen", art: "termin", faellig: "2026-12-08" }),
  ];
  assert.deepEqual(zurWahl(liste, HEUTE).map((x) => x.titel), ["wieder da", "Zahnarzt morgen"]);
});

test("Frist oder Tag: „am“ erst an seinem Tag und ohne Vorlauf, „bis“ mit Vorlauf vorher (16.12.)", () => {
  const am = k({ titel: "Müll rausstellen", faellig: "2026-12-08", am_tag: true, wichtigkeit: 2 });
  const bis = k({ titel: "Rechnung zahlen", faellig: "2026-12-08", wichtigkeit: 2 });
  assert.deepEqual(zurWahl([am, bis], HEUTE).map((x) => x.titel), ["Rechnung zahlen"]);
  assert.deepEqual(zurWahl([am, bis], "2026-12-08").map((x) => x.titel), ["Müll rausstellen", "Rechnung zahlen"]);
  // Liegt es danach noch, bleibt es da (überfällig)
  assert.deepEqual(zurWahl([am], "2026-12-09").map((x) => x.titel), ["Müll rausstellen"]);
  assert.equal(vorlauf(am), 0);
  assert.equal(vorlauf(bis), 2);
  assert.equal(anfangen(am), "2026-12-08");
});

test("Liegengebliebenes rutscht nach oben", () => {
  const alt = k({ erstellt: "2026-11-20" });
  const neu = k({});
  assert.ok(punkte(alt, HEUTE) > punkte(neu, HEUTE));
  assert.equal(punkte(alt, HEUTE), 10 + 14 * 1.5);
});

test("Zeit in Berlin", () => {
  assert.equal(heute(new Date("2026-12-06T23:30:00Z")), "2026-12-07");
  assert.equal(uhrzeit(new Date("2026-12-06T05:00:00Z")), "06:00");
  assert.equal(ortszeit("2026-12-07", "06:00").toISOString(), "2026-12-07T05:00:00.000Z");
  assert.equal(ortszeit("2026-07-01", "06:00").toISOString(), "2026-07-01T04:00:00.000Z");
  assert.equal(plusTage("2026-12-31", 1), "2027-01-01");
  assert.equal(tageZwischen("2026-12-07", "2026-12-15"), 8);
  assert.equal(datumKurz("2026-12-15"), "Di 15.12.");
});

test("Text zerlegen", () => {
  const lang = Array.from({ length: 30 }, (_, i) => `Das ist Satz Nummer ${i} in einem langen Absatz ohne Umbruch.`).join(" ");
  const teile = zerlegen(`Kurzer Anfang.\n\n${lang}\n\nSchluss mit Gruß.`);
  assert.ok(teile.length >= 2);
  assert.ok(teile.every((t) => t.length <= 800), "kein Abschnitt über 800 Zeichen");
  assert.ok(teile.join(" ").includes("Satz Nummer 29"));
  assert.deepEqual(zerlegen("Oma anrufen"), ["Oma anrufen"]);
  assert.equal(saeubern(ausHtml("<p>Gr&uuml;&szlig;e &amp; bis <b>Freitag</b></p><style>p{}</style>")), "Grüße & bis Freitag");
});

test("Konfiguration: Platzhalter und Pfade", () => {
  process.env.TEST_ORDNER = "Alle Nachrichten";
  assert.deepEqual(
    einsetzen({ uid: "{id}", mailbox: "${TEST_ORDNER}", since: "{seit}", fest: 200, tief: ["x-{id}"] }, { id: 4711, seit: "2026-12-01" }),
    { uid: 4711, mailbox: "Alle Nachrichten", since: "2026-12-01", fest: 200, tief: ["x-4711"] });
  assert.equal(einsetzen("{unbekannt} bleibt"), "{unbekannt} bleibt");
  assert.equal(amPfad({ start: { date: "2026-12-07" } }, "start.dateTime|start.date"), "2026-12-07");
  assert.equal(amPfad({ a: [1] }, "b.c"), undefined);
});

test("Ein Termin, dessen Tag vorbei ist, steht nicht mehr zur Wahl (und nie als überfällig oben)", () => {
  const H = "2026-12-14";
  const vorbei = k({ id: 1, art: "termin", faellig: "2026-12-11", wichtig: true, dringend: true });
  const heute = k({ id: 2, art: "termin", faellig: H, wichtig: true, dringend: true });
  const aufgabe = k({ id: 3, art: "aufgabe", faellig: "2026-12-11", wichtig: true, dringend: true });
  assert.deepEqual(zurWahl([vorbei, heute, aufgabe], H).map((x) => x.id), [2, 3], "eine überfällige Aufgabe bleibt, ein vergangener Termin nicht");
});

// Dauert eine Aufgabe eine Woche, darf sie nicht erst am Abgabetermin nach vorn kommen
test("Dringlichkeit aus Frist und Vorlauf", () => {
  // Abgabe in zehn Tagen, braucht etwa eine Woche: Anfangen in drei Tagen (am 10.), also schon „bald“, und ab dem 10. „jetzt dran“
  const bericht = k({ titel: "Jahresbericht abgeben", faellig: "2026-12-17", vorlauf_tage: 7, wichtigkeit: 3 });
  assert.equal(anfangen(bericht), "2026-12-10");
  assert.equal(dringlichkeit(bericht, HEUTE), 2);
  assert.equal(dringlichkeit(bericht, "2026-12-10"), 3);
  assert.equal(feld(bericht, HEUTE), 1);
  // Dieselbe Frist, aber ein Handgriff: hat noch Zeit
  const ueberweisen = k({ titel: "Beitrag überweisen", faellig: "2026-12-17", vorlauf_tage: 1, wichtigkeit: 3 });
  assert.equal(dringlichkeit(ueberweisen, HEUTE), 1);
  assert.equal(feld(ueberweisen, HEUTE), 2);
  // Der Bericht steht vor dem Handgriff, obwohl beide am selben Tag fällig sind
  assert.deepEqual(dreiDinge([ueberweisen, bericht], HEUTE).map((x) => x.titel), ["Jahresbericht abgeben", "Beitrag überweisen"]);
  // Ohne Schätzung: zwei Tage, bei einer langen Sache drei (wie bisher: in zwei Tagen fällig ist dringend)
  assert.equal(vorlauf(k({})), 2);
  assert.equal(vorlauf(k({ dauer_min: 120 })), 3);
  assert.equal(vorlauf(k({ art: "termin", vorlauf_tage: 7 })), 0);
  assert.equal(dringlichkeit(k({ faellig: "2026-12-09" }), HEUTE), 3);
  assert.equal(dringlichkeit(k({ faellig: "2026-12-12" }), HEUTE), 2);
  assert.equal(dringlichkeit(k({ faellig: "2026-12-20" }), HEUTE), 1);
  // Überfällig und heute fällig ist immer „jetzt dran“; ohne Frist eilt nur, worauf jemand wartet
  assert.equal(dringlichkeit(k({ faellig: "2026-12-01", vorlauf_tage: 1 }), HEUTE), 3);
  assert.equal(dringlichkeit(k({}), HEUTE), 1);
  assert.equal(dringlichkeit(k({ dringend: true }), HEUTE), 2);
});

test("Wichtigkeit in Stufen: im selben Feld zuerst das sehr Wichtige", () => {
  const hoch = k({ titel: "hoch", wichtig: true, wichtigkeit: 3 });
  const mittel = k({ titel: "mittel", wichtig: true, wichtigkeit: 2 });
  const alt = k({ titel: "von vor den Stufen", wichtig: true });
  assert.equal(feld(hoch, HEUTE), feld(mittel, HEUTE));
  assert.ok(punkte(hoch, HEUTE) > punkte(mittel, HEUTE));
  assert.equal(punkte(alt, HEUTE), punkte(mittel, HEUTE));
  // Wichtig und dringend bleibt vor nur sehr wichtig
  assert.ok(punkte(k({ wichtig: true, wichtigkeit: 2, faellig: "2026-12-09" }), HEUTE) > punkte(hoch, HEUTE));
});

test("Wessen Sache: Was nur an jemand anderen gerichtet ist, kommt nicht auf Kims Brett (16.12.)", () => {
  const seins = k({ titel: "Kfz-Steuer zahlen", faellig: "2026-12-08", wichtigkeit: 3 });
  const ihrs = k({ titel: "Beitrag Krankenkasse prüfen", faellig: "2026-12-08", wichtigkeit: 3, fuer: "Anna Beispiel" });
  assert.deepEqual(zurWahl([seins, ihrs], HEUTE).map((x) => x.titel), ["Kfz-Steuer zahlen"]);
});

test("Was Kim auf heute vorzieht, steht heute vor allem anderen, auch ein „am“-Tag, der früher ginge", () => {
  const vor = k({ titel: "vorgezogen", vorgezogen_auf: HEUTE });
  const dringend = k({ titel: "dringend", wichtig: true, dringend: true, faellig: HEUTE, wichtigkeit: 3 });
  assert.equal(dreiDinge([dringend, vor], HEUTE, 1)[0].titel, "vorgezogen");
  // Gestern vorgezogen zählt heute nicht mehr extra
  assert.equal(dreiDinge([dringend, k({ titel: "alt", vorgezogen_auf: "2026-12-06" })], HEUTE, 1)[0].titel, "dringend");
  const amTag = k({ titel: "am Freitag", faellig: "2026-12-11", am_tag: true, vorziehbar: true, vorgezogen_auf: HEUTE });
  assert.equal(zurWahl([amTag], HEUTE).length, 1);
  assert.equal(zurWahl([{ ...amTag, vorziehbar: false }], HEUTE).length, 0);
});

test("Auf einen früheren Tag gelegt: An dem Tag erscheint auch, was erst später geplant war (27.12.)", () => {
  const geplant = k({ titel: "am Freitag", faellig: "2026-12-11", am_tag: true, vorziehbar: true });
  assert.equal(zurWahl([geplant], HEUTE).length, 0);
  assert.equal(zurWahl([{ ...geplant, verschoben_auf: HEUTE }], HEUTE).length, 1);
  assert.equal(zurWahl([{ ...geplant, verschoben_auf: plusTage(HEUTE, 1) }], HEUTE).length, 0);
  assert.equal(zurWahl([{ ...geplant, verschoben_auf: plusTage(HEUTE, 1) }], plusTage(HEUTE, 1)).length, 1);
});

test("Ein fester Termin heute steht in der Rangfolge vor Überfälligem, nimmt aber keinem der drei den Platz (23.12.)", () => {
  const alt = (tage: number) => k({ titel: "überfällig", wichtig: true, wichtigkeit: 3, dringend: true, faellig: plusTage(HEUTE, -tage), erstellt: plusTage(HEUTE, -14), verschoben: 3 });
  const drei = [alt(2), alt(1), alt(4)];
  const call = k({ titel: "Telefonat", art: "termin", wichtig: true, dringend: true, faellig: HEUTE, um: "13:00", vorher_min: 15 });
  assert.equal(sortiert([...drei, call], HEUTE)[0].id, call.id);
  // Er hat auf dem Brett seine eigene Karte (fokus.ts, terminKarten), die drei bleiben Aufgaben
  assert.deepEqual(new Set(dreiDinge([...drei, call], HEUTE).map((d) => d.id)), new Set(drei.map((d) => d.id)));
  // Eine halbe Stunde nach der Uhrzeit ist der Termin vorbei und steht nicht mehr zur Wahl, auch nicht als vierte Aufgabe
  assert.equal(festeZeit(call, HEUTE, "13:29"), true);
  assert.equal(festeZeit(call, HEUTE, "13:30"), false);
  assert.ok(sortiert([...drei, call], HEUTE, "13:29").some((d) => d.id === call.id));
  assert.ok(!sortiert([...drei, call], HEUTE, "13:30").some((d) => d.id === call.id));
  assert.deepEqual(dreiDinge([call], HEUTE, 3, "21:30"), []);
  // Verschoben auf heute zählt genauso, und ohne Uhrzeit bleibt er bis zum Abend
  assert.deepEqual(dreiDinge([{ ...call, faellig: plusTage(HEUTE, -1), verschoben_auf: null, art: "aufgabe" }], HEUTE, 3, "21:30").length, 1);
  assert.equal(dreiDinge([{ ...call, um: null }], HEUTE, 3, "21:30").length, 1);
  // „Kinder abholen“ ist eine Aufgabe: Sie bleibt, bis sie abgehakt ist
  assert.equal(dreiDinge([{ ...call, art: "aufgabe", vorher_min: 30 }], HEUTE, 3, "14:00").length, 1);
  const abholen = k({ titel: "abholen", faellig: HEUTE, um: "15:00", vorher_min: 30 });
  assert.equal(sortiert([...drei, abholen], HEUTE)[0].id, abholen.id);
  const tablette = k({ titel: "Tablette", faellig: HEUTE, um: "08:00", vorher_min: 0 });
  assert.ok(!dreiDinge([...drei, tablette], HEUTE).some((d) => d.id === tablette.id));
  // Morgen ist noch nicht heute, und auf morgen verschoben auch nicht
  assert.notEqual(dreiDinge([...drei, k({ art: "termin", wichtig: true, faellig: "2026-12-08", um: "09:00", vorher_min: 15 })], HEUTE)[0].titel, "x");
  // Was Kim selbst auf heute gezogen hat, bleibt mit vorn
  const gezogen = k({ titel: "gezogen", wichtig: true, vorgezogen_auf: HEUTE });
  assert.deepEqual(new Set(sortiert([...drei, gezogen, call], HEUTE).slice(0, 2).map((d) => d.id)), new Set([gezogen.id, call.id]));
});
