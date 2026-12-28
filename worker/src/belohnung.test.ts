// Belohnung beim Abhaken: Punkte, üblicher Tag, Abendsatz und was an die Wand darf. Nur erfundene Aufgaben.
import { test } from "node:test";
import assert from "node:assert/strict";
import { abendSatz, ERSATZ, lobAngaben, punkteFuer, ueblicherTag, zeigbar, type Erledigt } from "./belohnung.ts";

const d = (x: Partial<Erledigt>): Erledigt => ({ art: "aufgabe", faellig: null, wichtig: false, wichtigkeit: 2, dringend: false, vorlauf_tage: 0, dauer_min: 15, tag: "2026-12-16", ...x });

test("Punkte nach dem Eisenhower-Feld am Tag des Erledigens, Überfälliges bringt mehr", () => {
  assert.equal(punkteFuer(d({ faellig: "2026-12-16" })), 30, "wichtig und heute fällig: Feld 1");
  assert.equal(punkteFuer(d({})), 20, "wichtig, hat Zeit: Feld 2");
  assert.equal(punkteFuer(d({ wichtigkeit: 1, dringend: true })), 15, "dringend, weniger wichtig: Feld 3");
  assert.equal(punkteFuer(d({ wichtigkeit: 1 })), 10, "weder noch: Feld 4");
  assert.equal(punkteFuer(d({ wichtigkeit: 3, faellig: "2026-12-01" })), 40, "überfällig: Feld 1 und 10 dazu");
  // Die Frist zählt vom Tag des Erledigens aus, nicht von heute
  assert.equal(punkteFuer(d({ faellig: "2026-12-20", tag: "2026-12-10" })), 20);
});

test("Ein üblicher Tag: Durchschnitt der Tage mit Haken, auf 5 gerundet, freie Tage zählen nicht", () => {
  assert.equal(ueblicherTag([]), 0);
  assert.equal(ueblicherTag([0, 0]), 0);
  assert.equal(ueblicherTag([60, 0, 90]), 75);
  assert.equal(ueblicherTag([12]), 10);
  assert.equal(ueblicherTag([1]), 5, "nie 0, wenn etwas erledigt wurde");
});

test("Der Abendsatz zählt, was geschafft ist, und vergleicht nur, wenn diese Woche vorn liegt", () => {
  assert.equal(abendSatz({ punkte: 0, anzahl: 0 }, 0, 50), "");
  assert.equal(abendSatz({ punkte: 30, anzahl: 1 }, 30, 0), "🏅 Heute 30 Punkte für eine erledigte Sache.");
  assert.equal(abendSatz({ punkte: 85, anzahl: 4 }, 240, 180), "🏅 Heute 85 Punkte für 4 erledigte Dinge. Diese Woche bisher 240 Punkte. Das sind 60 mehr als letzte Woche um diese Zeit.");
  // Weniger als letzte Woche: kein Vergleich, keine Schuld
  const weniger = abendSatz({ punkte: 20, anzahl: 1 }, 60, 200);
  assert.equal(weniger, "🏅 Heute 20 Punkte für eine erledigte Sache. Diese Woche bisher 60 Punkte.");
  assert.doesNotMatch(weniger, /weniger|nur|letzte Woche/);
  // Heute nichts, aber diese Woche schon
  assert.equal(abendSatz({ punkte: 0, anzahl: 0 }, 90, 0), "🏅 Diese Woche bisher 90 Punkte.");
});

test("An die Wand: Bei Vertraulichem nennt der Satz kein Wort aus dem Titel, das prüft der Code", () => {
  const titel = "Termin beim Therapeuten absagen";
  assert.equal(zeigbar("Erledigt, und das mit Haltung.", titel, true), "Erledigt, und das mit Haltung.");
  assert.equal(zeigbar("Der Therapeuten-Termin ist abgesagt.", titel, true), null);
  assert.equal(zeigbar("Der Therapeuten-Termin ist abgesagt.", titel, undefined), null, "lässt das Modell es offen, gilt es als vertraulich");
  assert.equal(zeigbar("Die Fahrradkette glänzt wieder.", "Fahrradkette ölen", false), "Die Fahrradkette glänzt wieder.");
  assert.equal(zeigbar("„Sehr wohl.“", "x", false), "Sehr wohl.");
  assert.equal(zeigbar("", "x", false), null);
  assert.equal(zeigbar("x".repeat(200), "x", false), null);
  assert.ok(ERSATZ.length >= 3);
});

test("Die Angaben fürs Modell: Feld, überfällig, heute geschafft und was zuletzt gesagt wurde", () => {
  const a = lobAngaben(d({ wichtigkeit: 3, faellig: "2026-12-10" }), "Fahrradkette ölen", 3, ["Wieder eine Sache weniger."], "15:10");
  assert.match(a, /AUFGABE: Fahrradkette ölen/);
  assert.match(a, /Feld: wichtig und dringend/);
  assert.match(a, /War überfällig \(Frist 2026-12-10\)/);
  assert.match(a, /Heute erledigt, mit dieser: 3/);
  assert.match(a, /ZULETZT GESAGT[^\n]*\n- Wieder eine Sache weniger\./);
  assert.doesNotMatch(lobAngaben(d({}), "x", 1, []), /ZULETZT|überfällig/);
  // Vertraulich: Der Titel kommt gar nicht erst beim Modell an
  const ohne = lobAngaben(d({}), null, 1, []);
  assert.match(ohne, /AUFGABE: \(vertraulich/);
});
