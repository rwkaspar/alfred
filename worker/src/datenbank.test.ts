import { test } from "node:test";
import assert from "node:assert/strict";
import { offeneDateien } from "./datenbank.ts";

const DA = ["schema.sql", "2026-12-22-vorziehen.sql", "2026-12-06-quelle-frei.sql", "2027-01-05-neu.sql", "liesmich.txt"];
test("Datenbank: nur was fehlt, der Reihe nach", () => {
  assert.deepEqual(offeneDateien(DA, ["2026-12-06-quelle-frei.sql", "2026-12-22-vorziehen.sql"], true), ["2027-01-05-neu.sql"]);
  assert.deepEqual(offeneDateien(DA, ["2026-12-06-quelle-frei.sql", "2026-12-22-vorziehen.sql", "2027-01-05-neu.sql"], true), []);
});
test("Datenbank: Stand vom 22.12. ohne Merker bekommt nur Neueres, ein älterer alles", () => {
  assert.deepEqual(offeneDateien(DA, null, true), ["2027-01-05-neu.sql"]);
  assert.deepEqual(offeneDateien(DA, null, false), ["2026-12-06-quelle-frei.sql", "2026-12-22-vorziehen.sql", "2027-01-05-neu.sql"]);
});
