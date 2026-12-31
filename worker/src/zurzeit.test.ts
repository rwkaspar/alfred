import { test } from "node:test";
import assert from "node:assert/strict";
import { darfLaut, eigeneZeit, geradeFest, lautText, minuten, NACHFRAGEN_BIS, SPAETESTENS_MIN, text, wasJetzt, type Fall } from "./zurzeit.ts";
import { uhrzeitAus } from "./auswerten.ts";
import { WARTET_MIN } from "./rangfolge.ts";
import { faelligText } from "./tagesplan.ts";

const T = "2026-03-05";
const f = (um: string, nachhaken = false, vorher_min = 0): Fall => ({ id: 7, titel: "Tablette nehmen", art: "aufgabe", um, nachhaken, vorher_min });
const ms = (hhmm: string) => Date.parse(`${T}T${hhmm}:00Z`);   // nur Abstände zählen

test("wasJetzt: erst zur Uhrzeit, mit Vorlauf früher, ohne Nachhaken nur einmal", () => {
  assert.equal(wasJetzt(f("08:00"), undefined, T, minuten("07:59"), ms("07:59")), null);
  assert.equal(wasJetzt(f("08:00"), undefined, T, minuten("08:00"), ms("08:00")), "erinnern");
  assert.equal(wasJetzt(f("15:00", false, 30), undefined, T, minuten("14:30"), ms("14:30")), "erinnern");
  assert.equal(wasJetzt(f("08:00"), { tag: T, mal: 1, zuletzt: ms("08:00") }, T, minuten("10:00"), ms("10:00")), null);
});

test("wasJetzt: zu spät ohne Nachhaken nichts mehr, mit Nachhaken doch", () => {
  const spaet = minuten("08:00") + SPAETESTENS_MIN + 1;
  assert.equal(wasJetzt(f("08:00"), undefined, T, spaet, 0), null);
  assert.equal(wasJetzt(f("08:00", true), undefined, T, spaet, 0), "erinnern");
});

test("wasJetzt: Nachfragen nach 15, 30, 60 Minuten, dann stündlich, nicht ab 22 Uhr", () => {
  const n = f("08:00", true);
  assert.equal(wasJetzt(n, { tag: T, mal: 1, zuletzt: ms("08:00") }, T, minuten("08:14"), ms("08:14")), null);
  assert.equal(wasJetzt(n, { tag: T, mal: 1, zuletzt: ms("08:00") }, T, minuten("08:15"), ms("08:15")), "nachfragen");
  assert.equal(wasJetzt(n, { tag: T, mal: 2, zuletzt: ms("08:15") }, T, minuten("08:44"), ms("08:44")), null);
  assert.equal(wasJetzt(n, { tag: T, mal: 2, zuletzt: ms("08:15") }, T, minuten("08:45"), ms("08:45")), "nachfragen");
  assert.equal(wasJetzt(n, { tag: T, mal: 3, zuletzt: ms("08:45") }, T, minuten("09:45"), ms("09:45")), "nachfragen");
  assert.equal(wasJetzt(n, { tag: T, mal: 9, zuletzt: ms("10:00") }, T, minuten("11:00"), ms("11:00")), "nachfragen");
  assert.equal(wasJetzt(n, { tag: T, mal: 9, zuletzt: ms("20:00") }, T, minuten(NACHFRAGEN_BIS), ms("22:00")), null);
});

test("wasJetzt: „in 15 Min“ kommt wieder, auch ohne Nachhaken; ein Stand von gestern zählt nicht", () => {
  const p = { tag: T, mal: 1, zuletzt: ms("08:00"), pause_bis: ms("08:15") };
  assert.equal(wasJetzt(f("08:00"), p, T, minuten("08:10"), ms("08:10")), null);
  assert.equal(wasJetzt(f("08:00"), p, T, minuten("08:15"), ms("08:15")), "nachfragen");
  assert.equal(wasJetzt(f("08:00"), { tag: "2026-03-04", mal: 3, zuletzt: 0 }, T, minuten("08:00"), ms("08:00")), "erinnern");
});

test("text: Uhrzeit ohne führende Null, vorher mit Minuten; laut nie mit Titel", () => {
  assert.equal(text(f("08:00"), "erinnern", minuten("08:00")), "⏰ 8:00 Uhr: <b>Tablette nehmen</b>");
  assert.equal(text(f("15:00", false, 30), "erinnern", minuten("14:30")), "⏰ Um 15:00 Uhr: <b>Tablette nehmen</b>. Noch 30 Minuten.");
  assert.match(text(f("08:00", true), "nachfragen", 0), /^⏰ Noch offen seit 8:00 Uhr/);
  for (const w of ["erinnern", "nachfragen"] as const) assert.doesNotMatch(lautText(f("08:00"), w), /Tablette/);
});

test("eigeneZeit: heute oder später mit Uhrzeit; vorbei nur, wenn täglich", () => {
  assert.equal(eigeneZeit({ um: "08:00", faellig: T }, T), true);
  assert.equal(eigeneZeit({ um: "08:00", faellig: "2026-03-09" }, T), true);
  assert.equal(eigeneZeit({ um: null, faellig: T }, T), false);
  assert.equal(eigeneZeit({ um: "08:00", faellig: "2026-03-01" }, T), false);
  assert.equal(eigeneZeit({ um: "08:00", faellig: "2026-03-04", wiederholung: "täglich" }, T), true);
  assert.equal(eigeneZeit({ um: "08:00", faellig: "2026-03-01", verschoben_auf: T }, T), true);
});

test("uhrzeitAus: nur gültige Uhrzeiten, immer zweistellig", () => {
  assert.equal(uhrzeitAus("8:00"), "08:00");
  assert.equal(uhrzeitAus("15.30"), "15:30");
  assert.equal(uhrzeitAus("24:00"), "");
  assert.equal(uhrzeitAus("8 Uhr"), "");
  assert.equal(uhrzeitAus(""), "");
});

test("faelligText: mit Uhrzeit dahinter, vor der Wiederholung", () => {
  assert.equal(faelligText(T, T, { am_tag: true, um: "08:00", wiederholung: "täglich" }), "heute dran, 8:00 Uhr, jeden Tag");
  assert.equal(faelligText(T, T, { am_tag: true }), "heute dran");
});

test("wasJetzt: mit Vorlauf erst nach der Uhrzeit selbst nachfragen", () => {
  const k = f("15:00", true, 30);
  const erst = { tag: T, mal: 1, zuletzt: ms("14:30") };
  assert.equal(wasJetzt(k, erst, T, minuten("14:46"), ms("14:46")), null);
  assert.equal(wasJetzt(k, erst, T, minuten("15:14"), ms("15:14")), null);
  assert.equal(wasJetzt(k, erst, T, minuten("15:15"), ms("15:15")), "nachfragen");
});

test("Jemand wartet (23.12.): eine Viertelstunde vorher, zur Uhrzeit noch einmal, danach nichts mehr", () => {
  const call = f("13:00", false, WARTET_MIN), um = (hhmm: string, s?: Parameters<typeof wasJetzt>[1]) => wasJetzt(call, s, T, minuten(hhmm), ms(hhmm));
  assert.equal(um("12:44"), null);
  assert.equal(um("12:45"), "erinnern");
  const vorher = { tag: T, mal: 1, zuletzt: ms("12:45") };
  assert.equal(um("12:59", vorher), null);
  assert.equal(um("13:00", vorher), "jetzt");
  assert.equal(um("13:07", vorher), "jetzt", "Alfred war kurz weg");
  assert.equal(um("13:11", vorher), null, "zu spät für „Jetzt“");
  assert.equal(um("13:01", { tag: T, mal: 2, zuletzt: ms("13:00") }), null);
  // Kam die Mail erst kurz vorher, gibt es trotzdem beide, kam sie danach, nur eine
  assert.equal(um("12:58"), "erinnern");
  assert.equal(um("13:00", { tag: T, mal: 1, zuletzt: ms("12:58") }), "jetzt");
  assert.equal(um("13:04", { tag: T, mal: 1, zuletzt: ms("13:03") }), null);
  // „in 15 Min“ um 12:46 gedrückt: um 13:01 wieder, um 12:30 gedrückt: vorher wieder und zur Uhrzeit noch einmal
  assert.equal(um("13:01", { tag: T, mal: 1, zuletzt: ms("12:46"), pause_bis: ms("13:01") }), "nachfragen");
  assert.equal(um("12:50", { tag: T, mal: 1, zuletzt: ms("12:35"), pause_bis: ms("12:50") }), "erinnern");
  assert.equal(um("13:00", { tag: T, mal: 2, zuletzt: ms("12:50") }), "jetzt");
  // Wer los muss (30 Minuten vorher), bekommt zur Uhrzeit keine zweite
  assert.equal(wasJetzt(f("15:00", false, 30), { tag: T, mal: 1, zuletzt: ms("14:30") }, T, minuten("15:00"), ms("15:00")), null);
  // Mit Nachhaken fragt Alfred eine Viertelstunde nach der Uhrzeit nach, wie sonst auch
  assert.equal(wasJetzt(f("13:00", true, WARTET_MIN), { tag: T, mal: 2, zuletzt: ms("13:00") }, T, minuten("13:15"), ms("13:15")), "nachfragen");
});

test("Jemand wartet: die Texte, laut ohne Titel", () => {
  const call = { ...f("13:00", false, WARTET_MIN), titel: "Telefonat mit Frau Beispiel" };
  assert.equal(text(call, "erinnern", minuten("12:45")), "⏰ Um 13:00 Uhr: <b>Telefonat mit Frau Beispiel</b>. Noch 15 Minuten.");
  assert.equal(text(call, "jetzt", minuten("13:00")), "⏰ Jetzt, 13:00 Uhr: <b>Telefonat mit Frau Beispiel</b>");
  assert.equal(lautText(call, "erinnern"), "Um 13:00 Uhr hast du einen Termin.");
  assert.doesNotMatch(lautText(call, "jetzt"), /Beispiel/);
});

test("geradeFest: Kurz vor und während eines festen Termins stupst Alfred nichts anderes an", () => {
  const call = { um: "13:00", art: "termin", vorher_min: WARTET_MIN };
  assert.deepEqual(["12:02", "12:44", "12:45", "13:03", "13:29", "13:30"].map((z) => geradeFest(call, minuten(z))), [false, false, true, true, true, false]);
  assert.equal(geradeFest({ ...call, dauer_min: 60 }, minuten("13:45")), true);
  assert.equal(geradeFest({ um: "08:00", art: "aufgabe", vorher_min: 0 }, minuten("08:00")), false, "eine Tablette hält nichts auf");
});

test("Jemand wartet: „Jetzt“ kommt genau einmal, auch wenn die Runden ein paar Sekunden verrutschen (23.12.)", () => {
  const call = { ...f("13:00", false, WARTET_MIN), art: "termin" };
  for (const versatz of [0, 1_000, 20_100, 59_900]) {
    let st: { tag: string; mal: number; zuletzt: number } | undefined;
    const kam: string[] = [];
    // Jede Runde dauert etwas länger als eine Minute
    for (let z = ms("12:40") + versatz; z < ms("13:40"); z += 61_013) {
      const min = Math.floor((z - ms("00:00")) / 60_000), was = wasJetzt(call, st, T, min, z);
      if (was) { kam.push(was); st = { tag: T, mal: (st?.mal ?? 0) + 1, zuletzt: z }; }
    }
    assert.deepEqual(kam, ["erinnern", "jetzt"], `Versatz ${versatz}`);
  }
});

test("nachts: Nachfragen nur kurz nach der Uhrzeit, dann erst wieder am Morgen", () => {
  const n = f("02:08", true), st = (mal: number, um: string) => ({ tag: T, mal, zuletzt: ms(um) });
  assert.equal(wasJetzt(n, st(1, "02:08"), T, minuten("02:23"), ms("02:23")), "nachfragen");
  assert.equal(wasJetzt(n, st(4, "03:53"), T, minuten("04:53"), ms("04:53")), null);
  assert.equal(wasJetzt(n, st(4, "03:53"), T, minuten("07:00"), ms("07:00")), "nachfragen");
  const frueh = f("05:30", true);
  assert.equal(wasJetzt(frueh, st(1, "05:30"), T, minuten("05:45"), ms("05:45")), "nachfragen");
});

test("nachts: Was aus einer Mail stammt, kommt still und ohne Nachfragen", () => {
  const n = { ...f("02:08", true), fremd: true };
  assert.equal(wasJetzt(n, undefined, T, minuten("02:08"), ms("02:08")), "erinnern");
  assert.equal(wasJetzt(n, { tag: T, mal: 1, zuletzt: ms("02:08") }, T, minuten("02:30"), ms("02:30")), null);
  assert.equal(darfLaut(n, minuten("02:08")), false);
  assert.equal(darfLaut(n, minuten("22:00")), false);
  assert.equal(darfLaut(n, minuten("07:00")), true);
  assert.equal(darfLaut(f("02:08", true), minuten("02:08")), true);
});
