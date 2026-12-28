// Die Seiten auf Englisch (seiten.ts): Jedes Stück aus dem Wörterbuch trifft, nichts Deutsches bleibt übrig, und das Skript darin läuft noch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
process.env.ALFRED_ENV = "/gibt-es-nicht";
process.env.ALFRED_SPRACHE = "en-US";
process.env.ALFRED_ZEITZONE = "America/New_York";
const { seiteInSprache, SEITEN_EN } = await import("./seiten.ts");
const quelle = (datei: string) => {
  if (datei !== "anmelden") return readFileSync(new URL(`../seite/${datei}`, import.meta.url), "utf8");
  const web = readFileSync(new URL("./web.ts", import.meta.url), "utf8");
  return /const ANMELDEN = `([\s\S]*?)`;/.exec(web)![1];
};
/** Ohne Kommentare und Gestaltung: Dort darf Deutsch stehen, das sieht niemand. */
const ohneKommentare = (t: string) => t.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[\s;{}(,])\/\/ .*$/gm, "$1");
const DEUTSCH = /[äöüßÄÖÜ„]|\b(?:nicht|und|ist|eine|einen|deine|dich|dir|wird|kein|sind|Uhr|Aufgabe|Kalender|Speichern|Weiter|Prüfen)\b/;

for (const datei of Object.keys(SEITEN_EN)) {
  test(`${datei}: auf Englisch bleibt nichts Deutsches übrig`, () => {
    const roh = quelle(datei), neu = seiteInSprache(datei, roh);
    for (const [de, en] of Object.entries(SEITEN_EN[datei])) {
      assert.ok(roh.includes(de), `steht nicht mehr auf der Seite: ${de.slice(0, 80)}`);
      assert.ok(neu.includes(en.replaceAll(`"de-DE"`, `"en-US"`)), `kommt nicht an (steckt in einem anderen Stück): ${de.slice(0, 80)}`);
    }
    const uebrig = ohneKommentare(neu).split("\n").filter((z) => DEUTSCH.test(z));
    assert.deepEqual(uebrig.map((z) => z.trim().slice(0, 160)), []);
    assert.ok(!neu.includes(`lang="de"`) && !neu.includes(`"de-DE"`) && !neu.includes(`"Europe/Berlin"`));
    for (const m of neu.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1]));
  });
}
test("eine Seite ohne Wörterbuch bleibt, wie sie ist, nur Gebiet und Zeitzone stimmen", () => {
  assert.equal(seiteInSprache("figur.html", `x("de-DE", "Europe/Berlin")`), `x("en-US", "America/New_York")`);
});
