// Prüft das englische Wörterbuch: Jeder feste Satz im Code (spr`…`) hat eine englische Fassung, mit denselben Einsetzstellen, und
// keine Fassung steht ohne Satz da. So fällt ein neuer Satz ohne Übersetzung hier auf und nicht erst bei einem englischen Menschen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { satzSchluessel } from "./grundlagen.ts";

const ordner = new URL("./", import.meta.url).pathname;
const en = JSON.parse(readFileSync(new URL("../sprachen/en.json", import.meta.url), "utf8")) as Record<string, string>;
const stellen = (t: string) => [...new Set([...t.matchAll(/\{(\d)\}/g)].map((m) => m[1]))].sort();

const saetze = new Map<string, string>();
for (const datei of readdirSync(ordner).filter((d) => d.endsWith(".ts") && !d.endsWith(".test.ts"))) {
  const sf = ts.createSourceFile(datei, readFileSync(ordner + datei, "utf8"), ts.ScriptTarget.Latest, true);
  const besuchen = (n: ts.Node) => {
    if (ts.isTaggedTemplateExpression(n) && n.tag.getText() === "spr") {
      const teile = ts.isTemplateExpression(n.template) ? [n.template.head.text, ...n.template.templateSpans.map((s) => s.literal.text)] : [n.template.text];
      saetze.set(satzSchluessel(teile), `${datei}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
    }
    ts.forEachChild(n, besuchen);
  };
  besuchen(sf);
}

test("Jeder feste Satz hat eine englische Fassung, und keine ist übrig", () => {
  assert.ok(saetze.size > 500, "die Sätze werden gefunden");
  assert.deepEqual([...saetze].filter(([k]) => !(k in en)).map(([k, wo]) => `${wo}: ${k.slice(0, 80)}`), []);
  assert.deepEqual(Object.keys(en).filter((k) => !saetze.has(k)), []);
});

test("Die englische Fassung setzt dasselbe ein und ist englisch", () => {
  // „{0} Aufgaben …“ darf auf Englisch weniger einsetzen (das Verb steckt im Satz), aber nie etwas, das es nicht gibt
  assert.deepEqual(Object.entries(en).filter(([de, e]) => stellen(e).some((s) => !stellen(de).includes(s))).map(([de]) => de), []);
  assert.deepEqual(Object.entries(en).filter(([, e]) => /[äöüÄÖÜß„]|\b(der|das|und|ist|nicht|ein|eine|dein|deine|ich|wird|oder|für|mit|noch|schon|keine?)\b/i.test(e.replace(/alfred\.json|"aufgaben"|“aufgaben”|alfred brett/g, ""))).map(([, e]) => e), []);
  // Name und Figur: Wo die deutsche Fassung den Assistenten mit {{er}} meint, tut es die englische auch
  assert.deepEqual(Object.entries(en).filter(([de, e]) => /\{\{/.test(de) && !/\{\{|\bit\b|\bI\b/.test(e)).map(([de]) => de), []);
});
