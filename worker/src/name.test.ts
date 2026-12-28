import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { assistentFigur, FIGUR_WORT, figurWort, mitFigur, mitName, NAME_MUSTER } from "./grundlagen.ts";

test("Der gewählte Name steht dort, wo Alfred steht, auch im Genitiv und in Großbuchstaben", () => {
  assert.equal(mitName("Du bist Alfred, Kims Organisationshilfe.", "Iris"), "Du bist Iris, Kims Organisationshilfe.");
  assert.equal(mitName("Alfreds Stimme", "Iris"), "Iris’ Stimme");
  assert.equal(mitName("Alfreds Stimme", "Hugo"), "Hugos Stimme");
  assert.equal(mitName("AUFGABEN, DIE ALFRED ÄNDERN KANN:", "Hugo"), "AUFGABEN, DIE HUGO ÄNDERN KANN:");
  // Adressen und Namen von Dateien bleiben
  assert.equal(mitName("alfre.de und alfred-avatar.svg", "Hugo"), "alfre.de und alfred-avatar.svg");
  assert.equal(mitName("Du bist Alfred.", "Alfred"), "Du bist Alfred.");
});

test("Ein Name ist ein Wort oder zwei aus Buchstaben, höchstens 24 Zeichen", () => {
  for (const n of ["Hugo", "Frau Müller", "Jean-Luc", "Ö"]) assert.ok(NAME_MUSTER.test(n), n);
  for (const n of ["", "<b>", "1Hugo", "x".repeat(25), "Hugo\nZeile"]) assert.ok(!NAME_MUSTER.test(n), n);
});

test("Figur: Herr, wenn nichts oder etwas Unbekanntes eingetragen ist, sonst die Wahl", () => {
  const vorher = process.env.ALFRED_FIGUR;
  try {
    for (const [wert, figur] of [[undefined, "herr"], ["", "herr"], ["dame", "dame"], [" Dame ", "dame"], ["herr", "herr"], ["roboter", "herr"]] as const) {
      if (wert === undefined) delete process.env.ALFRED_FIGUR; else process.env.ALFRED_FIGUR = wert;
      assert.equal(assistentFigur(), figur, String(wert));
    }
  } finally { if (vorher === undefined) delete process.env.ALFRED_FIGUR; else process.env.ALFRED_FIGUR = vorher; }
});

test("Er oder sie: markierte Wörter passend zur Figur, auch groß am Satzanfang, Unmarkiertes bleibt", () => {
  const text = "{{Er}} liest mit, und was du {{ihm}} sagst, weiß {{er}} danach. {{Seine}} Antworten zählen nicht. Der Raspberry läuft, damit er reagiert.";
  assert.equal(mitFigur(text, "herr"), "Er liest mit, und was du ihm sagst, weiß er danach. Seine Antworten zählen nicht. Der Raspberry läuft, damit er reagiert.");
  assert.equal(mitFigur(text, "dame"), "Sie liest mit, und was du ihr sagst, weiß sie danach. Ihre Antworten zählen nicht. Der Raspberry läuft, damit er reagiert.");
  assert.equal(mitFigur("Du bist {{ein britischer Butler}}, auch als {{Butler}}.", "dame"), "Du bist eine britische Hausdame, auch als Hausdame.");
  assert.equal(mitFigur("Wie soll {{dein Assistent}} heißen?", "dame"), "Wie soll deine Assistentin heißen?");
  assert.equal(mitFigur("{{unbekannt}} und { er }", "dame"), "{{unbekannt}} und { er }");
  assert.equal(mitName("{{Er}} heißt Alfred.", "Hugo", "Nutzer", "herr"), "Er heißt Hugo.");
  assert.equal(mitName("{{Er}} heißt Alfred.", "Alfred", "Nutzer", "dame"), "Sie heißt Alfred.");
});

test("Jedes markierte Wort in Seiten und Code kennt Alfred (sonst stünde es mit Klammern beim Nutzer)", () => {
  const dateien = [...readdirSync(new URL("../seite/", import.meta.url)).filter((d) => d.endsWith(".html")).map((d) => new URL(`../seite/${d}`, import.meta.url)),
    ...readdirSync(new URL("./", import.meta.url)).filter((d) => d.endsWith(".ts") && !d.endsWith(".test.ts")).map((d) => new URL(`./${d}`, import.meta.url))];
  let gefunden = 0;
  for (const datei of dateien) {
    for (const [, wort] of readFileSync(datei, "utf8").matchAll(FIGUR_WORT)) {
      gefunden++;
      assert.notEqual(figurWort(wort, "dame"), null, `${datei.pathname.split("/").pop()}: {{${wort}}}`);
    }
  }
  assert.ok(gefunden > 40, `nur ${gefunden} markierte Wörter gefunden`);
});
