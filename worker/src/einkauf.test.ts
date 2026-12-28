import { test } from "node:test";
import assert from "node:assert/strict";
import { aufzaehlen, dazuSatz, dingeAus, vorlesenSatz } from "./einkauf.ts";

test("Dinge aus der Rückfrage: getrennt, mit Menge, ohne Doppeltes", () => {
  assert.deepEqual(dingeAus("Milch"), [{ name: "Milch", menge: "" }]);
  assert.deepEqual(dingeAus("Milch, Eier und Butter."), [{ name: "Milch", menge: "" }, { name: "Eier", menge: "" }, { name: "Butter", menge: "" }]);
  assert.deepEqual(dingeAus("6 Eier, 2 Liter Milch, Klopapier"), [{ name: "Eier", menge: "6" }, { name: "Milch", menge: "2 Liter" }, { name: "Klopapier", menge: "" }]);
  assert.deepEqual(dingeAus("eine Packung Kaffee"), [{ name: "Kaffee", menge: "eine Packung" }]);
  assert.deepEqual(dingeAus("Tomaten (500 g)"), [{ name: "Tomaten", menge: "500 g" }]);
  assert.deepEqual(dingeAus("milch, Milch"), [{ name: "Milch", menge: "" }]);
  assert.deepEqual(dingeAus("keine"), []);
  assert.deepEqual(dingeAus(undefined), []);
  assert.equal(dingeAus(Array.from({ length: 15 }, (_, i) => `Ding${i}`).join(", ")).length, 10);
});

test("Was Alfred zur Einkaufsliste sagt", () => {
  assert.equal(aufzaehlen(["Milch", "Eier", "Butter"]), "Milch, Eier und Butter");
  assert.equal(dazuSatz([{ name: "Milch", menge: "" }], []), "Steht auf der Einkaufsliste: Milch.");
  assert.equal(dazuSatz([{ name: "Eier", menge: "6" }, { name: "Butter", menge: "" }], [{ name: "Milch", menge: "" }]),
    "Steht auf der Einkaufsliste: 6 Eier und Butter. Milch stand schon drauf.");
  assert.equal(dazuSatz([], [{ name: "Milch", menge: "" }, { name: "Eier", menge: "" }]), "Milch und Eier standen schon drauf.");
  assert.equal(dazuSatz([{ name: "Senf & Ketchup", menge: "" }], []), "Steht auf der Einkaufsliste: Senf &amp; Ketchup.");
  assert.equal(vorlesenSatz([]), "Die Einkaufsliste ist leer.");
  assert.equal(vorlesenSatz([{ name: "Milch", menge: "" }]), "Auf der Einkaufsliste steht nur Milch.");
  assert.equal(vorlesenSatz([{ name: "Milch", menge: "" }, { name: "Eier", menge: "6" }]), "Auf der Einkaufsliste stehen Milch und 6 Eier.");
  assert.match(vorlesenSatz(Array.from({ length: 14 }, (_, i) => ({ name: `Ding${i}`, menge: "" }))), /^Auf der Einkaufsliste stehen 14 Dinge, darunter Ding0, .* und Ding11\.$/);
});
