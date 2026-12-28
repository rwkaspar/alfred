import { test } from "node:test";
import assert from "node:assert/strict";
import { anstossen, beiLautstaerke, beiMusikFehler, fassungHinweis, geraetBlock, lautstaerkeSatz, lautstaerkeStellen, melden, sprichtAbwarten, stufe, warten, type Wunsch } from "./satellit.ts";

test("Lauter und leiser: was Alfred dazu sagt", () => {
  assert.equal(lautstaerkeSatz("leiser", 50, true, true), "Gern, etwas leiser. Ist es so recht?");
  assert.equal(lautstaerkeSatz("am leisesten", 50, true, true), "So leise, wie ich kann. Hörst du mich noch?");
  assert.match(lautstaerkeSatz("lauter", 100, true, true), /^Lauter geht es nicht/);
  assert.match(lautstaerkeSatz("viel leiser", 0, true, true), /^Leiser geht es nicht/);
  assert.equal(lautstaerkeSatz("lauter", 40, false, true), "Gern, ich stelle das Sprachgerät lauter.");
  assert.match(lautstaerkeSatz("lauter", null, false, false), /nicht verbunden/);
  assert.equal(lautstaerkeSatz("lauter", null, true, false), "Gern, etwas lauter. Ist es so recht?", "spricht Kim am Gerät, ist es da");
});

test("Gleich auf eine Stufe springen", () => {
  assert.equal(stufe(7), "stufe 7");
  assert.equal(stufe(12), "stufe 10");
  assert.equal(stufe(-2), "stufe 0");
  assert.equal(lautstaerkeSatz(stufe(7), 40, true, true), "Gern, Stufe 7. Ist es so recht?");
  assert.equal(lautstaerkeSatz(stufe(7), 68, true, true), "Ich stehe schon auf Stufe 7.");
  assert.equal(lautstaerkeSatz(stufe(3), 70, false, true), "Gern, ich stelle das Sprachgerät auf Stufe 3.");
  assert.equal(lautstaerkeSatz(stufe(10), 100, true, true), "Ich stehe schon auf Stufe 10.");
  assert.match(lautstaerkeSatz(stufe(0), 50, true, true), /^Stufe 0, so leise/);
  assert.match(lautstaerkeSatz("lauter", 96, true, true), /^Lauter geht es nicht/, "zwischen zwei Stufen am oberen Ende");
  assert.equal(lautstaerkeSatz("lauter", 94, true, true), "Gern, etwas lauter. Ist es so recht?");
  melden({ name: "Probe", lage: "bereit", lautstaerke: 70 });
  assert.match(lautstaerkeStellen(stufe(7)), /^Ich stehe schon/);
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 70 }), { ok: true }, "dann liegt auch nichts bereit");
  assert.match(lautstaerkeStellen(stufe(4)), /auf Stufe 4/);
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 70 }), { ok: true, lautstaerke: "stufe 4" }, "aus dem Chat geht es an die Brücke");
});

test("Spricht Alfred am Gerät, erfährt es das Brett gleich, und nur wenn sich etwas ändert", async () => {
  melden({ name: "Probe", lage: "bereit", lautstaerke: 50, spricht: false });
  assert.deepEqual(await sprichtAbwarten(true, 1), { spricht: false }, "weiß das Brett es falsch, kommt die Antwort sofort");
  const wartet = sprichtAbwarten(false, 5);
  const los = Date.now();
  setTimeout(() => melden({ name: "Probe", lage: "bereit", lautstaerke: 50, spricht: true }), 50);
  assert.deepEqual(await wartet, { spricht: true });
  assert.ok(Date.now() - los < 1000);
  const bleibt = Date.now();
  assert.deepEqual(await sprichtAbwarten(true, 0.2), { spricht: true }, "ohne Änderung erst nach der Wartezeit");
  assert.ok(Date.now() - bleibt >= 150);
  const fertig = sprichtAbwarten(true, 5);
  melden({ name: "Probe", lage: "getrennt", lautstaerke: 50, spricht: true });
  assert.deepEqual(await fertig, { spricht: false }, "ohne Gerät spricht auch keiner");
});

test("Am Gerät geht der Wunsch sofort an die laufende Antwort, aus dem Chat mit der nächsten Meldung der Brücke", async () => {
  melden({ name: "Probe", lage: "bereit", lautstaerke: 55 });
  const bekommen: Wunsch[] = [];
  const ab = beiLautstaerke((w) => bekommen.push(w));
  assert.equal(lautstaerkeStellen("leiser"), "Gern, etwas leiser. Ist es so recht?");
  ab();
  assert.deepEqual(bekommen, ["leiser"]);
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 40 }), { ok: true }, "nichts liegt bereit");

  const wartet = warten(5);
  assert.match(lautstaerkeStellen("viel lauter"), /^Gern, ich stelle das Sprachgerät lauter/);
  assert.deepEqual(await wartet, { neu: true }, "die wartende Brücke erfährt es gleich");
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 40 }), { ok: true, lautstaerke: "viel lauter" });
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 70 }), { ok: true }, "nur einmal");

  melden({ name: "Probe", lage: "bereit", lautstaerke: 100 });
  assert.match(lautstaerkeStellen("lauter"), /^Lauter geht es nicht/);
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 100 }), { ok: true }, "geht es nicht, liegt auch nichts bereit");
});

test("Neues für die Brücke geht nicht verloren, auch wenn sie gerade nicht wartet", async () => {
  anstossen();
  assert.deepEqual(await warten(5), { neu: true });
  const los = Date.now();
  assert.deepEqual(await warten(0.2), { neu: false }, "danach liegt nichts mehr bereit");
  assert.ok(Date.now() - los >= 150);
});

test("Fassung: Alfred merkt, wenn die Brücke nicht zu ihm passt", () => {
  assert.equal(fassungHinweis("abc1234", "abc1234"), "", "passt");
  assert.equal(fassungHinweis("unbekannt", "abc1234"), "", "Alfred ohne scripts/dc gebaut: nichts zu sagen");
  assert.equal(fassungHinweis("abc1234", "unbekannt"), "", "Brücke ohne scripts/dc gebaut: nichts zu sagen");
  assert.match(fassungHinweis("abc1234", "0ff0ff0"), /anderen Fassung gebaut \(0ff0ff0\).*\(abc1234\).*--build worker satellit/);
  assert.match(fassungHinweis("abc1234", undefined), /älter als dieser Alfred/, "eine alte Brücke meldet gar keine Fassung (16.12.)");
});

test("Sprachgerät: was dort war und was das Licht bedeutet", () => {
  const jetzt = new Date("2026-12-19T14:45:00Z");
  const um = (iso: string) => Math.round(Date.parse(iso) / 1000);
  melden({ name: "Beispielgerät", lage: "bereit", weckwort: "hey_alfred", lautstaerke: 40, modell: "formatbce.Respeaker Lite Satellite", wlan: -33, weg_seit: null,
    vorfaelle: [{ um: um("2026-12-18T10:00:00Z"), art: "weg", sekunden: 9 },                  // älter als ein Tag: fällt weg
      { um: um("2026-12-19T01:56:42Z"), art: "absturz", grund: "Task wdt" },
      { um: um("2026-12-19T09:20:00Z"), art: "wlan_schwach", dbm: -76 },
      { um: um("2026-12-19T10:07:40Z"), art: "nichts_gesagt" },
      { um: um("2026-12-19T10:09:20Z"), art: "wlan_gut", dbm: -35, tief: -82 },
      { um: um("2026-12-19T14:39:45Z"), art: "weg", sekunden: 4 },
      { um: um("2026-12-19T14:40:00Z"), art: "unbekannt" },                                   // kennt Alfred nicht: fällt weg
      { art: "weg" }] });
  const b = geraetBlock(jetzt);
  assert.match(b, /^SPRACHGERÄT \(„Beispielgerät“/);
  assert.match(b, /Jetzt: verbunden und hört auf „hey_alfred“, WLAN -33 dBm \(gut\)/);
  assert.match(b, /- heute 02:56: das Gerät meldete beim Anmelden, dass es vor seinem letzten Start abgestürzt war \(Task wdt\)/);
  assert.match(b, /- heute 11:07: nach „Hey Alfred“ kam kein Satz.*schnell rot/);
  assert.match(b, /- heute 11:09: WLAN wieder gut \(-35 dBm, zwischendurch bis -82 dBm\)/);
  assert.match(b, /- heute 15:39: Verbindung zwischen Gerät und Alfred 4 Sekunden weg.*langsam rot/);
  assert.doesNotMatch(b, /9 Sekunden|unbekannt/);
  assert.ok(b.indexOf("02:56") < b.indexOf("15:39"), "das Neueste unten");
  assert.match(b, /Das Licht am Gerät: aus: wartet auf „Hey Alfred“\..*Langsam rot pulsierend: keine Verbindung/);
  // Ohne Verbindung: seit wann, und ein Gerät mit anderer Software bekommt keine Lichtliste
  melden({ name: "Beispielgerät", lage: "getrennt", weckwort: "", lautstaerke: null, modell: "anderes.Geraet", weg_seit: um("2026-12-19T14:30:00Z"), vorfaelle: [] });
  const g = geraetBlock(jetzt);
  assert.match(g, /Jetzt: nicht verbunden seit heute 15:30, das Licht pulsiert langsam rot\./);
  assert.match(g, /- nichts Besonderes/);
  assert.doesNotMatch(g, /Das Licht am Gerät/);
});

test("Ein Sender, der am Gerät nicht ankam, geht einmal an die, die es wissen wollen (musik.ts)", () => {
  const gehoert: string[] = [];
  beiMusikFehler((n) => { gehoert.push(n); });
  melden({ name: "Probe", lage: "bereit", lautstaerke: 50, musik: "" });
  melden({ name: "Probe", lage: "bereit", lautstaerke: 50, musik: "", musik_fehler: "Beispiel Jazz" });
  melden({ name: "Probe", lage: "bereit", lautstaerke: 50, musik: "" });
  assert.deepEqual(gehoert, ["Beispiel Jazz"]);
});
