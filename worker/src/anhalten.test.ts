import { test } from "node:test";
import assert from "node:assert/strict";
import { bisText, ende, haltTasten, naechsterMorgen, RUHE_SCHEMA } from "./anhalten.ts";

// Freitag, 18.12.2026, 11:00 Uhr in Berlin
const JETZT = new Date("2026-12-18T10:00:00Z");
const berlinZeit = (d: Date | string | null) => (d === null || typeof d === "string" ? d
  : new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" }).format(d));

test("Bis morgen früh: der nächste Morgen zur Zeit der Morgennachricht", () => {
  assert.equal(berlinZeit(naechsterMorgen("06:00", JETZT)), "2026-12-19 06:00");
  // Nachts um drei ist „morgen früh“ der Morgen nach dem Schlafen, also heute. Um 5:55 Uhr ist es der nächste Tag, nicht in fünf Minuten
  assert.equal(berlinZeit(naechsterMorgen("06:00", new Date("2026-12-18T02:00:00Z"))), "2026-12-18 06:00");
  assert.equal(berlinZeit(naechsterMorgen("06:00", new Date("2026-12-18T04:55:00Z"))), "2026-12-19 06:00");
});

test("Bis wann: aus dem, was das Modell gelesen hat, rechnet Alfred selbst", () => {
  assert.equal(ende({ art: "anhalten", ende: "bescheid" }, "06:00", JETZT), null, "bis auf Weiteres");
  assert.equal(berlinZeit(ende({ art: "anhalten", ende: "dauer", sekunden: 7200 }, "06:00", JETZT)), "2026-12-18 13:00");
  assert.equal(berlinZeit(ende({ art: "anhalten", ende: "uhrzeit", uhrzeit: "15:00" }, "06:00", JETZT)), "2026-12-18 15:00");
  assert.equal(berlinZeit(ende({ art: "anhalten", ende: "uhrzeit", tag: "Montag" }, "06:00", JETZT)), "2026-12-21 06:00", "nur ein Tag: bis zu dessen Morgen");
  assert.equal(berlinZeit(ende({ art: "anhalten", ende: "uhrzeit", tag: "morgen", uhrzeit: "12:30" }, "06:00", JETZT)), "2026-12-19 12:30");
  assert.equal(ende({ art: "anhalten", ende: "uhrzeit", tag: "heute", uhrzeit: "08:00" }, "06:00", JETZT), "Heute um 8:00 Uhr ist schon vorbei.");
  // Was angegeben ist, zählt, auch ohne die Art des Endes (Probe: „Sei bis drei Uhr still“)
  assert.equal(berlinZeit(ende({ art: "anhalten", uhrzeit: "15:00" }, "06:00", JETZT)), "2026-12-18 15:00");
  assert.equal(berlinZeit(ende({ art: "anhalten", sekunden: 1800 }, "06:00", JETZT)), "2026-12-18 11:30");
  // „Für heute“ und „bis morgen“: bis zum nächsten Morgen
  assert.equal(berlinZeit(ende({ art: "anhalten", ende: "uhrzeit", tag: "heute" }, "06:00", JETZT)), "2026-12-19 06:00");
  assert.equal(berlinZeit(ende({ art: "anhalten", ende: "uhrzeit", tag: "morgen" }, "06:00", JETZT)), "2026-12-19 06:00");
});

test("Ohne Ende, oder mit einer Angabe, die nicht stimmen kann: bis morgen früh", () => {
  for (const w of [{ art: "anhalten" }, { art: "anhalten", ende: "keins" }, { art: "anhalten", ende: "dauer" },
    { art: "anhalten", ende: "dauer", sekunden: 99_999_999 }, { art: "anhalten", ende: "uhrzeit" }, { art: "anhalten", ende: "uhrzeit", uhrzeit: "25:00" }]) {
    assert.equal(berlinZeit(ende(w, "06:00", JETZT)), "2026-12-19 06:00", JSON.stringify(w));
  }
});

test("Wie Alfred das Ende sagt, und die Tasten darunter", () => {
  const bisMorgen = { seit: JETZT.getTime(), bis: Date.parse("2026-12-19T05:00:00Z") };
  assert.equal(bisText(bisMorgen, JETZT), "bis morgen um 6:00 Uhr");
  assert.equal(bisText({ seit: JETZT.getTime(), bis: null }, JETZT), "bis du „Weiter“ sagst");
  assert.deepEqual(haltTasten(bisMorgen)[0].map((t) => t.callback_data), ["h:weiter", "h:offen"]);
  assert.deepEqual(haltTasten({ seit: 0, bis: null })[0].map((t) => t.callback_data), ["h:weiter"]);
});

test("Rückfrage: erst ob, dann bis wann (Ollama schreibt die Felder nach dem Alphabet)", () => {
  const felder = Object.keys(RUHE_SCHEMA.properties);
  assert.deepEqual([...felder].sort(), felder);
  assert.equal(felder[0], "art");
  // Keine zwei Wahlmöglichkeiten mit demselben Anfang
  const ende = RUHE_SCHEMA.properties.ende.enum;
  assert.equal(new Set(ende.map((w) => w[0])).size, ende.length);
});
