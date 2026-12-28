import { test } from "node:test";
import assert from "node:assert/strict";
import { geraete } from "./einrichten.ts";

// Die Einrichtung fragt, ob es ein Brett an der Wand und ein Sprachgerät gibt.
test("Welche Geräte es gibt: ohne Antwort steht alles da, sonst nur das Gewählte", () => {
  const vorher = process.env.ALFRED_GERAETE;
  try {
    delete process.env.ALFRED_GERAETE;
    assert.deepEqual(geraete(), { gefragt: false, da: false, brett: true, sprachgeraet: true });
    process.env.ALFRED_GERAETE = "sprachgeraet";
    assert.deepEqual(geraete(), { gefragt: true, da: true, brett: false, sprachgeraet: true });
    process.env.ALFRED_GERAETE = "brett,sprachgeraet";
    assert.deepEqual(geraete(), { gefragt: true, da: true, brett: true, sprachgeraet: true });
    process.env.ALFRED_GERAETE = "keine";
    assert.deepEqual(geraete(), { gefragt: true, da: true, brett: false, sprachgeraet: false });
  } finally {
    if (vorher === undefined) delete process.env.ALFRED_GERAETE; else process.env.ALFRED_GERAETE = vorher;
  }
});
