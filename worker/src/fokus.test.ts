// Nachschieben auf dem Brett: drei auf einmal, dann schiebt Alfred nach. Erfundene Nummern.
import { test } from "node:test";
import assert from "node:assert/strict";
import { neuOrdnen, vornEinreihen } from "./fokus.ts";

const TAG = "2026-12-11";
type S = { stand: string; verschoben_auf: string | null };
const lage = (offen: number[], erledigt: number[] = [], sonst: Record<number, S> = {}) =>
  new Map<number, S>([...offen.map((id) => [id, { stand: "offen", verschoben_auf: null }] as const),
    ...erledigt.map((id) => [id, { stand: "erledigt", verschoben_auf: null }] as const), ...Object.entries(sonst).map(([k, v]) => [Number(k), v] as const)]);

test("Ist eins der drei erledigt, rückt das Nächste nach der Rangfolge nach", () => {
  const r = neuOrdnen({ tag: TAG, dinge: [1, 2, 3], geschafft: [] }, lage([2, 3], [1]), [2, 3, 7, 8]);
  assert.deepEqual(r, { dinge: [2, 3, 7], geschafft: [1] });
});

test("Ohne Haken ändert sich nichts, auch wenn die Rangfolge inzwischen anders ist", () => {
  const r = neuOrdnen({ tag: TAG, dinge: [1, 2, 3], geschafft: [9] }, lage([1, 2, 3], [9]), [7, 8, 1, 2, 3]);
  assert.deepEqual(r, { dinge: [1, 2, 3], geschafft: [9] });
});

test("Wieder geöffnet: Es kommt nach vorn, das zuletzt Nachgeschobene tritt zurück", () => {
  const r = neuOrdnen({ tag: TAG, dinge: [2, 3, 7], geschafft: [1] }, lage([1, 2, 3, 7]), [1, 2, 3, 7, 8]);
  assert.deepEqual(r, { dinge: [1, 2, 3], geschafft: [] });
});

test("Verschoben oder gestrichen fällt heraus, ohne als geschafft zu zählen", () => {
  const r = neuOrdnen({ tag: TAG, dinge: [1, 2, 3], geschafft: [] },
    lage([3], [], { 1: { stand: "offen", verschoben_auf: "2026-12-12" }, 2: { stand: "verworfen", verschoben_auf: null } }), [3, 7, 8]);
  assert.deepEqual(r, { dinge: [3, 7, 8], geschafft: [] });
});

test("Kein Tageslimit: Es wird nachgeschoben, solange etwas offen ist, und am Ende bleibt es leer", () => {
  let blatt = { tag: TAG, dinge: [1, 2, 3], geschafft: [] as number[] };
  const offen = new Set([1, 2, 3, 4, 5]);
  for (const id of [1, 2, 3, 4, 5]) {
    offen.delete(id);
    const erledigt = [1, 2, 3, 4, 5].filter((x) => !offen.has(x));
    blatt = { ...blatt, ...neuOrdnen(blatt, lage([...offen], erledigt), [...offen]) };
  }
  assert.deepEqual(blatt.dinge, []);
  assert.deepEqual(blatt.geschafft, [1, 2, 3, 4, 5]);
});

test("Ein Blatt von vor dem Umbau: Erledigtes unter „Wenn noch Luft ist“ zählt als geschafft, der Rest geht in die Matrix", () => {
  const r = neuOrdnen({ tag: TAG, dinge: [1, 2, 3], weitere: [4, 5] }, lage([2, 3, 5], [1, 4]), [2, 3, 5, 7]);
  assert.deepEqual(r, { dinge: [2, 3, 5], geschafft: [1, 4] });
});

test("Wichtiges und Dringendes, das tagsüber hereinkommt, verdrängt das schwächste der drei", () => {
  const p = new Map([[1, 170], [2, 90], [3, 120], [10, 200], [11, 150], [12, 50]]);
  // 10 verdrängt 2 (die wenigsten Punkte), 11 dann 3; die Reihenfolge der Plätze bleibt
  assert.deepEqual(vornEinreihen([1, 2, 3], null, [11, 10], p), { dinge: [1, 10, 11], eingereiht: [10, 11] });
  // nie das, woran Kim gerade sitzt
  assert.deepEqual(vornEinreihen([1, 2, 3], 2, [10], p), { dinge: [1, 2, 10], eingereiht: [10] });
  // was weniger Punkte hat als alle drei, bleibt in der Matrix
  assert.deepEqual(vornEinreihen([1, 2, 3], null, [12], p), { dinge: [1, 2, 3], eingereiht: [] });
  // ist vorn Platz, rückt es einfach nach; was schon vorn steht oder nicht zur Wahl steht, bleibt unberührt
  assert.deepEqual(vornEinreihen([1], null, [12, 1, 99], p), { dinge: [1, 12], eingereiht: [12] });
});

test("Was eine eigene Karte hat, nimmt keinen der drei Plätze; abgehakt steht es unter „Geschafft“ (23.12.)", () => {
  const vorher = { tag: TAG, dinge: [9, 1, 2], geschafft: [] as number[] };          // so stand das Telefonat (9) bis dahin vorn
  const r = neuOrdnen(vorher, lage([1, 2, 3, 9]), [9, 1, 2, 3], [9]);
  assert.deepEqual(r.dinge, [1, 2, 3]);
  const fertig = neuOrdnen({ ...vorher, dinge: r.dinge, fest: [9] }, lage([1, 2, 3], [9]), [1, 2, 3], []);
  assert.deepEqual([fertig.dinge, fertig.geschafft], [[1, 2, 3], [9]]);
  // Haken zurück, und es ist noch Zeit: wieder als Karte, nicht unter den dreien
  const zurueck = neuOrdnen({ tag: TAG, dinge: [1, 2, 3], geschafft: [9], fest: [] }, lage([1, 2, 3, 9]), [9, 1, 2, 3], [9]);
  assert.deepEqual([zurueck.dinge, zurueck.geschafft], [[1, 2, 3], []]);
});
