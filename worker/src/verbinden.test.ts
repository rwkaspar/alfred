import { test } from "node:test";
import assert from "node:assert/strict";
import { linienAus, schema, SYSTEM } from "./verbinden.ts";

test("Linien aus der Antwort: nur bei ja, und nur, wo das Modell die gemeinsame Sache nennt", () => {
  assert.deepEqual(linienAus({ eingang: "Preiserhöhung", nr1: "nein", nr2: "ja: Rahmenvertrag Feinblech.", nr3: "ja", nr4: "Ja, Reise nach Musterhausen" }, 4),
    [{ nr: 2, was: "Rahmenvertrag Feinblech" }, { nr: 4, was: "Reise nach Musterhausen" }]);
  assert.deepEqual(linienAus({ nr1: "nein: Januar", nr2: "Jahresabrechnung", nr3: "ja: Mietvertrag" }, 2), [], "ohne ja keine Linie, und mehr als gefragt zählt nicht");
  assert.deepEqual(linienAus({}, 4), []);
});

test("Jede Unterlage hat ihr eigenes Feld, der Eingang steht im Alphabet davor", () => {
  assert.deepEqual(schema(2).required, ["eingang", "nr1", "nr2"]);
  assert.deepEqual([...schema(8).required].sort(), schema(8).required);
});

test("Die Frage sagt, was nicht reicht: derselbe Absender oder dieselbe Art", () => {
  assert.match(SYSTEM, /dieselbe konkrete Sache/);
  assert.match(SYSTEM, /nur der Absender/);
});
