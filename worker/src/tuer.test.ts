// Der Schlüssel zur Tür, an einem echten kleinen Server geprüft wäre schöner, aber web.ts hört erst, wenn Alfred läuft: hier die Prüfung selbst.
import { test } from "node:test";
import assert from "node:assert/strict";
import { schluesselPasst } from "./web.ts";

test("Tür: nur der richtige Schlüssel, und ohne Schlüssel passt nichts", () => {
  assert.equal(schluesselPasst("geheim-123", "geheim-123"), true);
  for (const falsch of ["geheim-12", "geheim-1234", "", null, undefined]) assert.equal(schluesselPasst("geheim-123", falsch), false);
  assert.equal(schluesselPasst("", ""), false);
});
