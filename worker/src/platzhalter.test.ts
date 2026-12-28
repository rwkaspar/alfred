// In Alfreds festen Texten heißt der Mensch „Kim“. Diesen Platzhalter tauscht mitName() gegen den Namen aus der Einrichtung, aber nur, wo
// er markiert ist: in fest`…` und in den Beschreibungen der Werkzeuge (fn, text, auswahl in kern.ts). Ein „Kim“ daneben stünde bei jedem
// Nutzer wörtlich da. Heißt jemand zufällig wie der Platzhalter, fällt das nie auf, deshalb prüft es dieser Test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { mitName } from "./grundlagen.ts";
import { werkzeuge } from "./kern.ts";

const ordner = new URL(".", import.meta.url).pathname;
const TEXTE = [ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail];

function unmarkiert(datei: string, quelle: string): string[] {
  const sf = ts.createSourceFile(datei, quelle, ts.ScriptTarget.Latest, true), aus: string[] = [];
  const besuchen = (n: ts.Node, werkzeug: boolean) => {
    const w = werkzeug || (datei === "kern.ts" && ts.isCallExpression(n) && /^(fn|text|auswahl)$/.test(n.expression.getText()));
    if (TEXTE.includes(n.kind) && /\b(Kim|KIM)[sS]?\b/.test(n.getText())) {
      let eltern = n.parent;
      if (ts.isTemplateSpan(eltern)) eltern = eltern.parent;
      if (ts.isTemplateExpression(eltern)) eltern = eltern.parent;
      if (!w && !(ts.isTaggedTemplateExpression(eltern) && /^(fest|spr)$/.test(eltern.tag.getText())))
        aus.push(`${datei}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
    }
    ts.forEachChild(n, (k) => besuchen(k, w));
  };
  besuchen(sf, false);
  return aus;
}

test("Der Platzhalter für den Namen steht nur dort, wo er ersetzt wird", () => {
  const dateien = readdirSync(ordner).filter((d) => d.endsWith(".ts") && !d.endsWith(".test.ts") && d !== "grundlagen.ts");
  assert.deepEqual(dateien.flatMap((d) => unmarkiert(d, readFileSync(ordner + d, "utf8"))), []);
  assert.deepEqual(unmarkiert("x.ts", "const a = `Sag das Kim.`, b = fest`Kim ${c ? `und Kims Rad` : 1}`;"), ["x.ts:1", "x.ts:1"], "auch im Text eines Texts");
});

test("Auch die Werkzeuge nennen den Menschen und den Assistenten beim richtigen Namen", () => {
  const t = mitName(JSON.stringify(werkzeuge()), "Hugo", "Erika", "dame");
  assert.match(t, /Etwas Neues für Erika festhalten/);
  assert.deepEqual(t.match(/.{0,40}(\bKims?\b|\bAlfreds?\b|\u2060).{0,20}/g) ?? [], []);
  JSON.parse(t);
});
