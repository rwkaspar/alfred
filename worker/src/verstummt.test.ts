import { test } from "node:test";
import assert from "node:assert/strict";
import { faellig, satz } from "./verstummt.ts";

const jetzt = Date.parse("2026-12-24T09:00:00+01:00"), vor = (h: number) => new Date(jetzt - h * 3_600_000);
test("Verstummte Quelle: nach einem Tag einmal, nach einer Woche wieder", () => {
  assert.equal(faellig(null, null, jetzt), false, "der letzte Lauf gelang");
  assert.equal(faellig(vor(5), null, jetzt), false, "ein paar Stunden sind noch kein Alarm");
  assert.equal(faellig(vor(25), null, jetzt), true);
  assert.equal(faellig(vor(50), vor(25).toISOString(), jetzt), false, "schon gesagt");
  assert.equal(faellig(vor(9 * 24), vor(8 * 24).toISOString(), jetzt), true, "nach einer Woche noch einmal");
  assert.equal(faellig(vor(30), vor(60).toISOString(), jetzt), true, "dazwischen ging es wieder: ein neuer Ausfall");
});
test("Verstummte Quelle: der Satz nennt Tag und Quelle", () => {
  assert.match(satz("mail", new Date("2026-12-22T08:00:00+01:00")), /^Seit Dienstag, 22\. Dezember .*Quelle: Mail\./);
});
