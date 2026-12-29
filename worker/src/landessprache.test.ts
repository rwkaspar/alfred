// Sprache und Zeitzone auf der Einrichtungsseite, und die Anbieter für Englisch. Ohne Datenbank, mit einer eigenen Einstellungsdatei.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
process.env.ALFRED_ENV = `${mkdtempSync("/tmp/alfred-sprache-")}/env`;
process.env.ALFRED_SPRACHE = "";
process.env.ALFRED_ZEITZONE = "";
const { landessprache, landesspracheSetzen } = await import("./einrichten.ts");
const datei = () => readFileSync(process.env.ALFRED_ENV!, "utf8");

test("Ohne Wahl gilt Deutsch mit der Zeit von Berlin, und niemand hat etwas gewählt", () => {
  assert.deepEqual(landessprache(), { sprache: "de", zeitzone: "Europe/Berlin", spracheGewaehlt: false, zeitzoneGewaehlt: false });
});

test("Bleibt alles, wie es ist, startet nichts neu; eine andere Sprache oder Zeitzone startet genau einmal", () => {
  let neu = 0;
  assert.deepEqual(landesspracheSetzen({ sprache: "de", zeitzone: "Europe/Berlin" }, () => neu++), { neu: false });
  assert.equal(neu, 0);
  assert.match(datei(), /^ALFRED_SPRACHE=de$/m, "gewählt ist gewählt, auch wenn es die Vorgabe ist");
  assert.deepEqual(landesspracheSetzen({ sprache: "en-GB", zeitzone: "America/New_York" }, () => neu++), { neu: true });
  assert.equal(neu, 1);
  assert.match(datei(), /^ALFRED_SPRACHE=en-GB$/m);
  assert.match(datei(), /^ALFRED_ZEITZONE=America\/New_York$/m);
});

test("Unbekannte Sprachen und Zeitzonen lehnt er ab und ändert nichts", () => {
  const vorher = datei();
  for (const b of [{ sprache: "fr" }, { sprache: "en" }, { zeitzone: "Mars/Olympus" }, { zeitzone: "x\nPG_PASSWORD=1" }])
    assert.throws(() => landesspracheSetzen(b, () => assert.fail("darf nicht neu starten")));
  assert.equal(datei(), vorher);
});

test("Die englische Anbieterliste ist vollständig: jeder mit Namen, Schritten und dem, was die Seite braucht", () => {
  const lies = (n: string) => JSON.parse(readFileSync(new URL(`../seite/${n}.json`, import.meta.url), "utf8"));
  const en = lies("anbieter.en"), de = lies("anbieter");
  for (const art of ["mail", "kalender"] as const) {
    assert.equal(en[art].at(-1).id, de[art].at(-1).id, "zuletzt steht der Weg für alle anderen");
    for (const a of en[art]) {
      assert.ok(a.id && a.name && (a.schritte?.length || ["google", "microsoft"].includes(a.art)), `${art}: ${a.id}`);
      assert.doesNotMatch(JSON.stringify(a), /[äöüßÄÖÜ„]|\b(und|oder|nicht|dein|dort|dein Passwort)\b/, `${a.id} ist englisch`);
      const d = de[art].find((x: any) => x.id === a.id);
      if (d) for (const feld of ["server", "art", "muster", "pruefstelle", "leerzeichen_raus"]) assert.deepEqual(a[feld], d[feld], `${a.id}: ${feld} ist in beiden gleich`);
    }
  }
});
