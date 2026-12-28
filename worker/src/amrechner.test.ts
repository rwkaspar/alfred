import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  adresseAus, amTag, dauer, einrichtungsSkript, ersatz, faktenText, gemerkt, gespraechText, hinweisAngaben, hinweisFaellig, OHNE_HINWEIS,
  pulsSpanne, regelFuer, satzOk, stuecke, tagesbild, ueblicheMinuten, urteilAngaben, HINWEIS_SCHEMA, URTEIL_SCHEMA,
} from "./amrechner.ts";

const M = 60_000;
const T0 = Date.parse("2026-12-16T09:00:00+01:00");
const um = (min: number) => T0 + min * M;

test("Ein Puls verlängert die Spanne seines Geräts oder beginnt eine neue; ohne Tätigkeit bleibt nichts", () => {
  assert.equal(pulsSpanne(null, um(10), false, 300), null);
  const erste = pulsSpanne(null, um(10), true, 5)!;
  assert.deepEqual(erste, { neu: true, spanne: { von: um(9), bis: um(10) - 5000 } });
  // eine Minute später, wieder jemand da: dieselbe Spanne, länger
  assert.deepEqual(pulsSpanne(erste.spanne, um(11), true, 0), { neu: false, spanne: { von: um(9), bis: um(11) } });
  // nach zehn Minuten Ruhe: eine neue Spanne
  assert.equal(pulsSpanne({ von: um(9), bis: um(11) }, um(21), true, 0)!.neu, true);
  // derselbe Puls zweimal: nichts Neues
  assert.equal(pulsSpanne({ von: um(9), bis: um(11) }, um(11), true, 0), null);
});

test("Stücke: Geräte zusammen, kurze Lücken gehören dazu, ab fünf Minuten ist es eine Pause", () => {
  const st = stuecke([{ von: um(0), bis: um(30) }, { von: um(20), bis: um(40) }, { von: um(43), bis: um(50) }, { von: um(70), bis: um(80) }]);
  assert.deepEqual(st, [{ von: um(0), bis: um(50) }, { von: um(70), bis: um(80) }]);
  const b = tagesbild([{ von: um(0), bis: um(30) }, { von: um(20), bis: um(40) }, { von: um(43), bis: um(50) }, { von: um(70), bis: um(80) }], um(81));
  assert.equal(b.minuten, 60);
  assert.equal(b.stuecke, 2);
  assert.equal(b.lange, 1);
  assert.equal(b.langeMinuten, 50);
  assert.equal(b.laengstes, 50);
  assert.equal(b.pausen, 1);
  assert.equal(b.anfang, um(0));
  assert.equal(b.dabeiSeit, um(70));            // läuft noch (vor einer Minute zuletzt)
  assert.equal(tagesbild([{ von: um(0), bis: um(10) }], um(30)).dabeiSeit, null);   // seit 20 Minuten Pause
  assert.equal(tagesbild([]).minuten, 0);
});

test("Spannen über Mitternacht zählen nur mit ihrem Teil am Tag", () => {
  const nacht = { von: Date.parse("2026-12-15T23:30:00+01:00"), bis: Date.parse("2026-12-16T00:30:00+01:00") };
  assert.equal(tagesbild(amTag([nacht], "2026-12-16")).minuten, 30);
  assert.equal(tagesbild(amTag([nacht], "2026-12-15")).minuten, 30);
  assert.equal(tagesbild(amTag([nacht], "2026-12-17")).minuten, 0);
});

test("Ein üblicher Tag: Durchschnitt der Tage, an denen jemand da war, auf 5 Minuten gerundet", () => {
  assert.equal(ueblicheMinuten([]), 0);
  assert.equal(ueblicheMinuten([0, 0]), 0);
  assert.equal(ueblicheMinuten([240, 0, 300, 0]), 270);
  assert.equal(ueblicheMinuten([2]), 5);
});

test("Dauer als Text", () => {
  assert.equal(dauer(45), "45 Min.");
  assert.equal(dauer(120), "2 Std.");
  assert.equal(dauer(190), "3 Std. 10 Min.");
});

test("Hinweise je Stufe: Aus nie, Sanft nur die Pause, sonst Pause, Haltung, Trinken; nie zu dicht hintereinander", () => {
  const z = { ...OHNE_HINWEIS };
  assert.equal(regelFuer(0), null);
  assert.equal(hinweisFaellig(0, z, um(0), um(0), um(200)), null);
  assert.equal(hinweisFaellig(2, z, null, um(0), um(200)), null);                 // gerade Pause: nichts
  // Normal (Pause nach 60, Haltung alle 45, Trinken alle 90)
  assert.equal(hinweisFaellig(2, z, um(0), um(0), um(30)), null);
  assert.equal(hinweisFaellig(2, z, um(0), um(0), um(45)), "haltung");            // die Pause kommt erst in 15 Minuten
  assert.equal(hinweisFaellig(2, z, um(0), um(0), um(55)), null);                 // die Pause kommt gleich: kein Haltungswechsel davor
  assert.equal(hinweisFaellig(2, z, um(0), um(0), um(61)), "pause");
  const nachPause = gemerkt(z, "pause", um(61));
  assert.equal(hinweisFaellig(2, nachPause, um(0), um(0), um(75)), null);         // Abstand
  assert.equal(hinweisFaellig(2, nachPause, um(0), um(0), um(92)), "pause");      // er macht weiter: nach 30 Minuten wieder
  // Nach der Pause beginnt ein neues Stück: alles von vorn
  assert.equal(hinweisFaellig(2, nachPause, um(70), um(0), um(100)), null);
  assert.equal(hinweisFaellig(2, nachPause, um(70), um(0), um(116)), "haltung");
  // Trinken: gemessen am Anfang des Tages, ein Hinweis auf die Pause zählt mit
  const ohnePause = gemerkt(gemerkt(z, "haltung", um(160)), "haltung", um(160));
  assert.equal(hinweisFaellig(2, ohnePause, um(150), um(0), um(181)), "trinken");
  // Sanft: nur die Pause, nach 90 Minuten
  assert.equal(hinweisFaellig(1, z, um(0), um(0), um(80)), null);
  assert.equal(hinweisFaellig(1, z, um(0), um(0), um(91)), "pause");
  assert.equal(hinweisFaellig(1, z, um(0), um(0), um(500)), "pause");
  // Hartnäckig: Pause nach 45
  assert.equal(hinweisFaellig(4, z, um(0), um(0), um(46)), "pause");
});

test("Die Angaben für den Hinweis: Art, Minuten am Stück, das Gedächtnis und was zuletzt gesagt wurde", () => {
  const a = hinweisAngaben("haltung", 52.4, 190, "15:20", ["Kim hat einen Steh-Sitz-Tisch."], ["Kurz aufstehen?"]);
  assert.match(a, /^ART: haltung\nAM STÜCK: 52 Minuten\nHEUTE AM RECHNER: 3 Std\. 10 Min\.\nUHRZEIT: 15:20\nGEDÄCHTNIS/);
  assert.match(a, /Steh-Sitz-Tisch/);
  assert.match(a, /ZULETZT GESAGT \(sag es diesmal anders\):\n- Kurz aufstehen\?/);
  assert.doesNotMatch(hinweisAngaben("trinken", 10, 10, "", [], []), /GEDÄCHTNIS|ZULETZT|UHRZEIT/);
  // Erst das Urteil über den Stehtisch, dann der Satz (Ollama schreibt die Felder in der Reihenfolge des Alphabets)
  assert.deepEqual(HINWEIS_SCHEMA.required, ["hat_stehtisch", "satz"]);
  assert.ok("hat_stehtisch" < "satz");
  assert.deepEqual(URTEIL_SCHEMA.required, ["urteil"]);
});

test("Ersatzsätze und die Prüfung des Satzes vom Modell", () => {
  assert.equal(ersatz("pause", 62.2, 0), "Seit 62 Minuten am Stück. Zeit für fünf Minuten Pause: aufstehen, ein paar Schritte, ein Glas Wasser.");
  assert.ok(ersatz("trinken", 0, 1).length > 10);
  assert.equal(satzOk("„Zeit für eine Pause, Sir.“"), "Zeit für eine Pause, Sir.");
  assert.equal(satzOk(""), null);
  assert.equal(satzOk("x".repeat(300)), null);
});

test("Die Fakten des Tages, im Rückblick und im Gespräch", () => {
  const b = tagesbild([{ von: um(0), bis: um(95) }, { von: um(110), bis: um(150) }, { von: um(160), bis: um(170) }], um(171));
  assert.equal(faktenText(b, 270), "2 Std. 25 Min., davon 2 Stücke ab 25 Minuten (zusammen 2 Std. 15 Min., das längste 1 Std. 35 Min.), 2 Pausen. Ein üblicher Tag: 4 Std. 30 Min.");
  assert.equal(faktenText(tagesbild([{ von: um(0), bis: um(10) }]), 0), "10 Min., davon kein Stück ab 25 Minuten (das längste 10 Min.), keine Pause.");
  const g = gespraechText(b, 270, um(171), { anzahl: 3, punkte: 70, ueblich: 155 });
  assert.match(g, /^AM RECHNER HEUTE \(von Alfreds Fühler gemessen, bis jetzt\): 2 Std\. 25 Min\./);
  assert.match(g, /Ein üblicher ganzer Tag: 4 Std\. 30 Min\./);
  assert.match(g, /Gerade seit 11 Minuten am Stück dabei\./);
  assert.match(g, /Erledigt heute: 3 Dinge, 70 Punkte \(ein üblicher Tag: 155\)\.\n\n$/);
  assert.equal(gespraechText(tagesbild([]), 0, um(0), null), "");
  const u = urteilAngaben(b, 270, { anzahl: 1, punkte: 30, ueblich: 0 });
  assert.match(u, /^HEUTE AM RECHNER: 2 Std\. 25 Min\.\nSTÜCKE AB 25 MINUTEN: 2, zusammen 2 Std\. 15 Min\., das längste 1 Std\. 35 Min\.\nPAUSEN: 2\nEIN ÜBLICHER TAG AM RECHNER: 4 Std\. 30 Min\.\nERLEDIGT HEUTE: 1 Sache, 30 Punkte$/);
});

test("Die Adresse für den Fühler kommt aus dem Host der Anfrage, aber nur, wenn sie wie eine aussieht", () => {
  assert.equal(adresseAus("100.64.0.10:3098"), "http://100.64.0.10:3098");
  assert.equal(adresseAus("alfred:3099"), "http://alfred:3099");
  assert.equal(adresseAus("[fd7a::1]:3098"), "http://[fd7a::1]:3098");
  assert.equal(adresseAus("böse\n.de"), null);
  assert.equal(adresseAus("a b"), null);
  assert.equal(adresseAus(undefined), null);
});

test("Das Einrichtungsskript: Zugang nur für den Benutzer, Fühler und Dienst, nichts wird eingesetzt, gültiges sh", () => {
  const py = "#!/usr/bin/env python3\nprint('$HOME ${x} `kein` \\\\n')\n";
  const s = einrichtungsSkript("http://192.168.1.5:3099", "abcdefghijklmnopqrstuvwx", py);
  assert.match(s, /<<'ALFRED_ZUGANG'\n\{"adresse":"http:\/\/192\.168\.1\.5:3099","schluessel":"abcdefghijklmnopqrstuvwx"\}\nALFRED_ZUGANG\n/);
  assert.match(s, /chmod 600 "\$KONF\/zugang\.json"/);
  assert.ok(s.includes(`<<'ALFRED_FUEHLER'\n${py.trimEnd()}\nALFRED_FUEHLER\n`));
  assert.match(s, /RestartPreventExitStatus=3/);
  assert.match(s, /systemctl --user enable alfred-fuehler\.service/);
  assert.match(s, /fuehler\.py" --probe/);
  assert.throws(() => einrichtungsSkript("http://x:1", "kurz", py));
  assert.throws(() => einrichtungsSkript("http://a b", "abcdefghijklmnopqrstuvwx", py));
  assert.throws(() => einrichtungsSkript("http://x:1", "abcdefghijklmnopqrstuvwx", "a\nALFRED_FUEHLER\nb"));
  const r = spawnSync("sh", ["-n"], { input: s });
  assert.equal(r.status, 0, String(r.stderr));
});
