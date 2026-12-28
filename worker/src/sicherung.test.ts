import { test } from "node:test";
import assert from "node:assert/strict";
import { problem } from "./sicherung.ts";

const jetzt = Date.parse("2026-12-24T09:00:00+01:00");
test("Sicherung: meldet sich nur, wenn etwas nicht stimmt", () => {
  assert.equal(problem(null, jetzt), "");
  assert.equal(problem({ zeit: "2026-12-24T03:20:00+01:00", ok: true }, jetzt), "");
  assert.equal(problem({ zeit: "2026-12-23T03:20:00+01:00", ok: true }, jetzt), "", "eine ausgefallene Nacht ist noch kein Alarm");
  assert.match(problem({ zeit: "2026-12-21T03:20:00+01:00", ok: true }, jetzt), /von Montag, 21\. Dezember\. Seitdem lief keine mehr/);
  assert.match(problem({ zeit: "2026-12-24T03:20:00+01:00", ok: false, grund: "zweiter Rechner" }, jetzt), /fehlgeschlagen \(zweiter Rechner/);
});
