import { test } from "node:test";
import assert from "node:assert/strict";
import { abstand, GLEICH_FRAGE, herkunft, kommtInFrage, NAH, naechste, wann } from "./zwilling.ts";

test("abstand: gleiche Richtung 0, senkrecht 1, leer 1", () => {
  assert.equal(abstand([1, 0], [2, 0]), 0);
  assert.equal(abstand([1, 0], [0, 1]), 1);
  assert.equal(abstand([0, 0], [1, 0]), 1);
});

test("naechste: nur unter NAH, die nächste zuerst, höchstens drei", () => {
  const v = (d: number) => [1 - d, Math.sqrt(1 - (1 - d) ** 2)];   // Abstand d zu [1, 0]
  const offen = [0.3, 0.05, NAH + 0.01, 0.2, 0.1].map((d, i) => ({ z: i, v: v(d) }));
  assert.deepEqual(naechste([1, 0], offen), [1, 4, 3]);
  assert.deepEqual(naechste([1, 0], [{ z: "weit", v: v(0.6) }]), []);
});

test("herkunft: in Worten über Kim und an Kim, Unbekanntes beim Namen", () => {
  assert.equal(herkunft("aufgaben"), "aus seiner Aufgabenliste");
  assert.equal(herkunft("aufgaben", true), "aus deiner Aufgabenliste");
  assert.equal(herkunft("telegram", true), "von dir notiert");
  assert.equal(herkunft("caldav"), "aus caldav");
  assert.equal(herkunft(null), "");
});

test("GLEICH_FRAGE: beide Titel mit Herkunft und Tag, ohne Tag gesagt", () => {
  const f = GLEICH_FRAGE({ id: 1, titel: "Lebensmittel einkaufen", quelle: "haushalt", dran: "2026-03-05" },
    { id: 2, titel: "Einkaufen", quelle: "aufgaben", dran: null }, "2026-03-05");
  assert.match(f, /abgehakt: „Lebensmittel einkaufen“ \(aus der Haushaltsaufteilung, heute dran\)/);
  assert.match(f, /offen: „Einkaufen“ \(aus seiner Aufgabenliste, ohne Tag\)/);
  assert.match(f, /"sache": "dieselbe"/);
});

test("kommtInFrage: was erst später sein darf, nie; Frist und geplanter Tag schon", () => {
  const z = (dran: string | null, am_tag: boolean, vorziehbar: boolean) => ({ id: 1, titel: "x", quelle: null, dran, am_tag, vorziehbar });
  assert.equal(kommtInFrage(z("2026-03-06", true, false), "2026-03-05"), false);
  assert.equal(kommtInFrage(z("2026-03-05", true, false), "2026-03-05"), true);
  assert.equal(kommtInFrage(z("2026-03-06", true, true), "2026-03-05"), true);
  assert.equal(kommtInFrage(z("2026-03-20", false, false), "2026-03-05"), true);
  assert.equal(kommtInFrage(z(null, true, false), "2026-03-05"), true);
});

test("wann: der Tag so, wie er gemeint ist", () => {
  const z = (dran: string | null, am_tag = false, vorziehbar = false) => ({ id: 1, titel: "x", quelle: null, dran, am_tag, vorziehbar });
  const T = "2026-03-05";
  assert.equal(wann(z(null), T), "ohne Tag");
  assert.equal(wann(z(T, true), T), "heute dran");
  assert.match(wann(z("2026-03-02", true), T), /^dran seit /);
  assert.match(wann(z("2026-03-20"), T), /^Frist bis /);
  assert.match(wann(z("2026-03-06", true, true), T), /^geplant für /);
  assert.match(wann(z("2026-03-06", true, false), T), /^erst am /);
});
