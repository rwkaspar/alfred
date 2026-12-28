import { test } from "node:test";
import assert from "node:assert/strict";
import { mitUeberschneidungen, ueberschneidungen, type Terminzeile } from "./quellen.ts";
import { meldung, neue, schluessel } from "./ueberschneidung.ts";

// Freitag, 18.12.2026, 11:00 Uhr in Berlin. Alle Termine erfunden
const JETZT = new Date("2026-12-18T10:00:00Z");
const termin = (tag: string, von: string, bis: string, titel: string, mehr: Partial<Terminzeile> = {}): Terminzeile =>
  ({ tag, zeile: `${von} ${titel}`, titel, beginn: `${tag}T${von}:00+01:00`, ende: `${tag}T${bis}:00+01:00`, ...mehr });

test("Was sich überschneidet und was nicht", () => {
  const zahnarzt = termin("2026-12-18", "14:00", "15:00", "Zahnarzt");
  const elternabend = termin("2026-12-18", "14:30", "16:00", "Elternabend");
  const danach = termin("2026-12-18", "15:00", "15:30", "Anruf Werkstatt");     // beginnt, wenn der Zahnarzt endet, aber im Elternabend
  const abgesagt = termin("2026-12-18", "14:15", "14:45", "Abgesagtes", { ausfall: true });
  const ganztags: Terminzeile = { tag: "2026-12-18", zeile: "ganztägig Geburtstag Max", titel: "Geburtstag Max" };
  const paare = ueberschneidungen([danach, ganztags, elternabend, abgesagt, zahnarzt]);
  assert.deepEqual(paare.map(([a, b]) => `${a.titel} / ${b.titel}`), ["Zahnarzt / Elternabend", "Elternabend / Anruf Werkstatt"]);
});

test("Derselbe Termin aus zwei Kalendern ist keine Überschneidung", () => {
  const a = termin("2026-12-18", "09:00", "10:00", "Teamrunde", { zeile: "09:00 Teamrunde (mit Erika Muster)" });
  const b = termin("2026-12-18", "09:00", "10:00", "Teamrunde");
  assert.equal(ueberschneidungen([a, b]).length, 0);
});

test("Jede betroffene Zeile sagt selbst, womit sie sich überschneidet", () => {
  const zeilen = mitUeberschneidungen([
    termin("2026-12-18", "14:00", "15:00", "Zahnarzt"), termin("2026-12-18", "14:30", "16:00", "Elternabend"), termin("2026-12-18", "17:00", "18:00", "Sport"),
  ]);
  assert.deepEqual(zeilen.map((z) => z.zeile), [
    "14:00 Zahnarzt (überschneidet sich mit 14:30 Elternabend)", "14:30 Elternabend (überschneidet sich mit 14:00 Zahnarzt)", "17:00 Sport",
  ]);
});

test("Gemeldet wird nur, was neu und noch nicht vorbei ist", () => {
  const vorbei: [Terminzeile, Terminzeile] = [termin("2026-12-18", "08:00", "09:00", "Frühstück"), termin("2026-12-18", "08:30", "09:30", "Anruf")];
  const kommt: [Terminzeile, Terminzeile] = [termin("2026-12-21", "10:00", "11:00", "Friseur"), termin("2026-12-21", "10:30", "11:00", "Paket abholen")];
  assert.deepEqual(neue([vorbei, kommt], {}, JETZT), [kommt]);
  assert.deepEqual(neue([vorbei, kommt], { [schluessel(kommt)]: "2026-12-21" }, JETZT), []);
  // Verschiebt sich einer der beiden, ist es eine neue Überschneidung
  const verschoben: [Terminzeile, Terminzeile] = [kommt[0], termin("2026-12-21", "10:45", "11:15", "Paket abholen")];
  assert.notEqual(schluessel(verschoben), schluessel(kommt));
  assert.equal(meldung([kommt], JETZT),
    "📅 <b>Zwei Termine überschneiden sich</b>\n• Mo 21.12.: 10:00 Friseur und 10:30 Paket abholen\nVerschieben musst du selbst: In deinem Kalender ändere ich nichts.");
});
