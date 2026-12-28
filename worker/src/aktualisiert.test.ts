import { test } from "node:test";
import assert from "node:assert/strict";
import { ausPaket, satz } from "./aktualisiert.ts";

test("Update: ein Satz am Morgen, auch wenn es nicht ging", () => {
  assert.equal(satz({ zeit: "", ok: true, fassung: "x", was: "Alfred kann jetzt Musik" }), "✨ Ich habe mich heute Nacht aktualisiert. Neu: Alfred kann jetzt Musik.");
  assert.match(satz({ zeit: "", ok: false, fassung: "x", was: "zu wenig Platz." }), /ging nicht: zu wenig Platz\. Ich laufe mit der bisherigen/);
});
test("Update: nur ein Paket aktualisiert sich selbst, kein Stand aus Git", () => {
  assert.equal(ausPaket("2026.12.22-3961ca1"), true);
  for (const f of ["3961ca1", "3961ca1+", "unbekannt", ""]) assert.equal(ausPaket(f), false);
});
