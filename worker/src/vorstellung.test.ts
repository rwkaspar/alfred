import { test } from "node:test";
import assert from "node:assert/strict";
import { absenderName, haushaltText, zusammenfuehren } from "./vorstellung.ts";
import { fest, mitName, mitNutzer, nameBekannt, nameVorschlagen, nutzerName } from "./grundlagen.ts";
import { morgenText } from "./tagesplan.ts";

test("Vorstellung: Namen aus mehreren Quellen werden ein Mensch, der eigene fällt weg", () => {
  const n = zusammenfuehren("Max", [
    { name: "Erika", woher: "Haushaltstabelle" }, { name: "Erika Muster", woher: "Paperless" }, { name: "Max Muster", woher: "Paperless" },
    { name: "Paul  Muster", woher: "Paperless" }, { name: "<b>", woher: "Paperless" }, { name: "Erika", woher: "Haushaltstabelle" },
  ]);
  assert.deepEqual(n, [{ name: "Erika Muster", woher: ["Haushaltstabelle", "Paperless"] }, { name: "Paul Muster", woher: ["Paperless"] }]);
  assert.equal(zusammenfuehren("", Array.from({ length: 20 }, (_, i) => ({ name: `Name${"abcdefghijklmnopqrst"[i]}`, woher: "x" }))).length, 12);
});

test("Vorstellung: Was das Modell über den Haushalt liest", () => {
  assert.equal(haushaltText(null), "");
  assert.equal(haushaltText({ ich: "Max", personen: [], bestaetigt: "" }), "HAUSHALT: Max lebt allein.");
  assert.equal(haushaltText({ ich: "Max", personen: [{ name: "Erika", rolle: "erwachsen" }, { name: "Paul", rolle: "kind" }], bestaetigt: "" }),
    "HAUSHALT: Max lebt mit Erika (erwachsen), Paul (Kind).");
});

test("Der Name des Menschen steht nur in Alfreds festen Texten, nie in eingesetzten Daten", () => {
  const brief = "Brief von Kim Beispiel";
  const t = fest`Du bist Alfred, Kims Organisationshilfe. Kim fragt: ${brief}. KIM SAGT JETZT: hallo`;
  assert.equal(mitNutzer(t, "Iris"), "Du bist Alfred, Iris’ Organisationshilfe. Iris fragt: Brief von Kim Beispiel. IRIS SAGT JETZT: hallo");
  assert.equal(mitNutzer(t, "Max"), "Du bist Alfred, Max’ Organisationshilfe. Max fragt: Brief von Kim Beispiel. MAX SAGT JETZT: hallo");
  assert.equal(mitNutzer(t, "Erika"), "Du bist Alfred, Erikas Organisationshilfe. Erika fragt: Brief von Kim Beispiel. ERIKA SAGT JETZT: hallo");
  // Ohne Vorstellung bleibt es, wie es war, und keine unsichtbaren Zeichen gehen hinaus
  assert.equal(mitNutzer(t, "Kim"), "Du bist Alfred, Kims Organisationshilfe. Kim fragt: Brief von Kim Beispiel. KIM SAGT JETZT: hallo");
  assert.equal(mitName(t, "Hugo", "Erika"), "Du bist Hugo, Erikas Organisationshilfe. Erika fragt: Brief von Kim Beispiel. ERIKA SAGT JETZT: hallo");
  assert.doesNotMatch(mitName(t), /⁠/);
});

test("Vorstellung: der eigene Name aus dem Absender einer gesendeten Mail", () => {
  assert.equal(absenderName('"Max Muster" <max@beispiel.de>'), "Max Muster");
  assert.equal(absenderName("Max Muster <max@beispiel.de>"), "Max Muster");
  assert.equal(absenderName("max@beispiel.de"), "");
  assert.equal(absenderName("<max@beispiel.de>"), "");
});

test("Ohne Vorstellung ist niemand „Kim“: erst der bestätigte Name, dann der vorgeschlagene, sonst keine Anrede mit Namen", () => {
  const vorher = process.env.ALFRED_NUTZER;
  try {
    delete process.env.ALFRED_NUTZER;
    nameVorschlagen("");
    assert.equal(nutzerName(), "Nutzer");
    assert.equal(nameBekannt(), false);
    assert.match(mitNutzer(morgenText("2026-12-17", [], [], 0)), /^<b>Guten Morgen\.<\/b> /);
    nameVorschlagen("Erika");
    assert.equal(nutzerName(), "Erika");
    assert.match(mitNutzer(morgenText("2026-12-17", [], [], 0)), /^<b>Guten Morgen, Erika\.<\/b> /);
    process.env.ALFRED_NUTZER = "Max";
    assert.equal(nutzerName(), "Max");
  } finally {
    nameVorschlagen("");
    if (vorher === undefined) delete process.env.ALFRED_NUTZER; else process.env.ALFRED_NUTZER = vorher;
  }
});
