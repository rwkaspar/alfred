// Prüft, was Alfred für einen englischen Menschen selbst sagt und erkennt (ALFRED_SPRACHE=en): Sätze, Uhrzeiten, Tage, das Vorlesen und die
// Schutzprüfungen (behauptete Taten, „nichts gefunden“, Entwürfe). Ohne Modell und ohne Datenbank.
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.ALFRED_SPRACHE = "en-GB";
process.env.ALFRED_ZEITZONE = "Europe/London";
const g = await import("./grundlagen.ts");
const { englisch, gebiet, ortszeit, spr, tagWort, uhrText, datumKurz, datumLang, wochentagName, heute, uhrzeit, TZ } = g;

test("Sprache und Zeitzone aus den Einstellungen", () => {
  assert.equal(englisch(), true); assert.equal(gebiet(), "en-GB"); assert.equal(TZ, "Europe/London");
  assert.equal(ortszeit("2027-01-05", "08:00").toISOString(), "2027-01-05T08:00:00.000Z");
  assert.equal(ortszeit("2027-07-05", "08:00").toISOString(), "2027-07-05T07:00:00.000Z", "Sommerzeit");
  assert.equal(heute(new Date("2027-07-05T23:30:00Z")), "2027-07-06"); assert.equal(uhrzeit(new Date("2027-07-05T23:30:00Z")), "00:30");
  for (const falsch of ["", "Berlin'; DROP", "Mond/Krater", "../etc"]) assert.equal(g.zeitzoneGueltig(falsch), false, falsch);
  assert.equal(g.zeitzoneGueltig("America/New_York"), true);
});

test("Feste Sätze auf Englisch, Tage und Uhrzeiten so, wie man sie dort schreibt", () => {
  assert.equal(spr`Welche Aufgabe meinst du? Vorn stehen ${"“Tax return”"}.`, "Which task do you mean? At the top: “Tax return”.");
  assert.equal(datumKurz("2027-01-05"), "Tue 5 Jan"); assert.equal(datumLang("2027-01-05").replace(",", ""), "Tuesday 5 January"); assert.equal(wochentagName(3), "Wednesday");
  assert.equal(uhrText("17:05"), "17:05");
  process.env.ALFRED_SPRACHE = "en-US";
  assert.equal(uhrText("17:05"), "5:05 PM"); assert.equal(uhrText("00:30"), "12:30 AM"); assert.equal(datumKurz("2027-01-05"), "Tue Jan 5");
  process.env.ALFRED_SPRACHE = "en-GB";
  assert.deepEqual(["tomorrow", "Tomorrow", "on Monday", "the day after tomorrow", "2027-01-05", "morgen"].map(tagWort), ["morgen", "morgen", "Montag", "übermorgen", "2027-01-05", "morgen"]);
});

test("Timer, Wecker und Verschieben auf Englisch", async () => {
  const { dauerText, wannText, zielTag, stichwort, gestelltSatz } = await import("./wecker.ts"), a = await import("./abhaken.ts");
  assert.deepEqual([dauerText(60), dauerText(720), dauerText(3900), dauerText(40)], ["one minute", "12 minutes", "one hour and 5 minutes", "40 seconds"]);
  const jetzt = ortszeit("2027-01-05", "10:00");
  assert.equal(wannText(ortszeit("2027-01-06", "07:15"), jetzt), "tomorrow at 7:15"); assert.equal(wannText(ortszeit("2027-01-09", "08:00"), jetzt), "on Saturday at 8:00");
  assert.equal(wannText(ortszeit("2027-01-14", "08:00"), jetzt), "on Thursday, 14 January at 8:00");
  assert.equal(zielTag("tomorrow", "07:00", jetzt), "2027-01-06"); assert.equal(zielTag("Saturday", "07:00", jetzt), "2027-01-09");
  assert.equal(stichwort("for the pasta"), "the pasta"); assert.equal(stichwort("the alarm"), "");
  assert.equal(gestelltSatz({ id: 1, art: "timer", um: new Date(jetzt.getTime() + 720_000), dauer: 720, wofuer: "the pasta" }, jetzt), "Certainly. I'll ring in 12 minutes, at 10:12, for the pasta.");
  assert.equal(a.tagAus("tomorrow", "2027-01-05"), "2027-01-06"); assert.equal(a.tagAus("Monday", "2027-01-05"), "2027-01-11");
  assert.deepEqual([a.dauerText(20), a.dauerText(60), a.dauerText(90), a.dauerText(150)], ["20 minutes", "an hour", "an hour and a half", "two and a half hours"]);
  assert.equal(a.wiederText("2027-01-06", "2027-01-05"), "tomorrow"); assert.equal(a.wiederText("2027-01-09", "2027-01-05"), "on Saturday");
});

test("Daueraufträge: Tage und Monate, wie das Modell sie auf Englisch nennt", async () => {
  const { tageAus, einTag, wannText } = await import("./dauerauftrag.ts");
  const t = (x: string, einmal = false) => tageAus(x, einmal, "2027-01-05");
  assert.deepEqual(t("every day"), { tage: "täglich", tag: null }); assert.equal(t("weekdays")?.tage, "Montag, Dienstag, Mittwoch, Donnerstag, Freitag");
  assert.equal(t("Monday and Thursday")?.tage, "Montag, Donnerstag"); assert.equal(t("every Friday")?.tage, "Freitag"); assert.equal(t("weekend")?.tage, "Samstag, Sonntag");
  assert.equal(t("on the 15th of every month")?.tage, "monatlich 15"); assert.equal(t("last day of the month")?.tage, "monatlich 31"); assert.deepEqual(t("tomorrow", true), { tage: "einmal", tag: "2027-01-06" });
  assert.equal(einTag("6 January", "2027-01-05"), "2027-01-06"); assert.equal(einTag("January 6", "2027-01-05"), "2027-01-06");
  assert.equal(wannText({ tage: "Freitag", tag: null, zeiten: ["17:00"] }, "2027-01-05"), "Every Friday at 17:00"); assert.equal(wannText({ tage: "monatlich 15", tag: null, zeiten: ["08:00"] }, "2027-01-05"), "On day 15 of every month at 8:00");
});

test("Behauptete Taten und „nichts gefunden“ erkennt Alfred auch auf Englisch", async () => {
  const { behauptetTat, willNachsehen, nachSucheNichts } = await import("./auskunft.ts"), { behauptetNichts } = await import("./kern.ts");
  for (const s of ["I've added it to your list.", "I have noted that.", "I’ve moved the tax return to Monday.", "Noted.", "I'll remind you tomorrow.", "It's done.", "I've just checked it off."]) assert.equal(behauptetTat(s), true, s);
  for (const s of ["You have three things on today.", "The bill is due on Friday.", "I can't find anything about that.", "Your dentist appointment is at 9:30.", "Shall I add it?"]) assert.equal(behauptetTat(s), false, s);
  for (const s of ["There is nothing about that in your documents.", "I couldn't find that in your emails.", "Your files don't mention it."]) assert.equal(behauptetNichts(s), true, s);
  for (const s of ["The contract in your documents ends in May.", "It isn't due today."]) assert.equal(behauptetNichts(s), false, s);
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "I can't find any information about that." }, false), true);
  assert.equal(willNachsehen({ absicht: "antwort", antwort: "The bin goes out on Tuesday." }, false), false);
  assert.equal(nachSucheNichts("Could you make sure the bin goes out tonight", "I can't find anything about that."), true);
});

test("Vorarbeit: erfundene Taten und falsche Sätze über Entwürfe fallen auch auf Englisch heraus", async () => {
  const { tatBehauptet, entwurfErwaehnt, berichtPasst } = await import("./vorarbeit.ts");
  for (const s of ["I've booked the table for Friday.", "I have sent the form to the school.", "I paid the invoice.", "I put together a checklist for you.", "I looked up the times and informed the office."]) assert.equal(tatBehauptet(s), true, s);
  for (const s of ["The invoice was paid in May.", "I found that the form was sent last week.", "I couldn't find a booking.", "The deadline is Friday.", "You need to confirm the date."]) assert.equal(tatBehauptet(s), false, s);
  assert.equal(entwurfErwaehnt("A draft reply is waiting for you.", false), false); assert.equal(entwurfErwaehnt("A draft reply is waiting for you.", true), true);
  assert.equal(entwurfErwaehnt("I didn't create a draft.", false), true); assert.equal(entwurfErwaehnt("There is no draft yet.", true), false);
  assert.equal(berichtPasst("The appointment is on 21 January. I've confirmed it for you. Bring the card.", null), "The appointment is on 21 January. Bring the card.");
});

test("Zum Vorlesen: Daten, Uhrzeiten und Kürzel ausgeschrieben", async () => {
  const { fuersOhr, befehl, istFrage, stichworte, ganzeSaetze, geist } = await import("./sprechweise.ts");
  assert.equal(fuersOhr("Dentist · Tue 5 Jan at 17:30, about 20 min"), "Dentist, Tuesday 5 January at 5:30 PM, about 20 minutes.");
  assert.equal(fuersOhr("At 9:05 and at 12:00."), "At 9 oh 5 AM and at 12 PM."); assert.equal(fuersOhr("At 5:30 PM."), "At 5:30 PM.");
  assert.equal(fuersOhr("Wind up to 12 mph, on for 1 hr"), "Wind up to 12 miles per hour, on for one hour.");
  assert.deepEqual(["What's on today?", "Good morning", "What is still open?", "What can you do?", "/today", "/pause", "Number two tomorrow", "One is done", "Call Grandma today"].map(befehl),
    ["/heute", "/heute", "/offen", "/hilfe", "/heute", "/anhalten", "2 morgen", "1 erledigt", "Call Grandma today"]);
  assert.equal(istFrage("When is the parents' evening"), true); assert.equal(istFrage("Can you remind me of the dentist?"), false);
  assert.deepEqual(stichworte("When do I have to take the car to the garage?"), ["car", "garage"]);
  assert.deepEqual(ganzeSaetze("It is on the 5th at 19. Then we eat. Mr. Smith comes too.", true), ["It is on the 5th at 19.", "Then we eat.", "Mr. Smith comes too."]);
  assert.equal(geist("you"), true); assert.equal(geist("Thank you for watching!"), true); assert.equal(geist("Thank you."), false);
});

test("Morgen, Wetter, Einkauf, Feiertage", async () => {
  const { satzPasst } = await import("./morgen.ts"), { dingeAus, dazuSatz } = await import("./einkauf.ts"), { festtage } = await import("./auskunft.ts"), { wetterBlock } = await import("./netz.ts");
  const ohne = { drei: [], wetter: "" };
  assert.equal(satzPasst("There's a draft reply waiting for you.", ohne), false); assert.equal(satzPasst("It will rain this afternoon.", ohne), false); assert.equal(satzPasst("First comes the tax return.", ohne), true);
  assert.deepEqual(dingeAus("milk, 6 eggs and two bottles of water"), [{ name: "Milk", menge: "" }, { name: "Eggs", menge: "6" }, { name: "Water", menge: "two bottles of" }]);
  assert.equal(dazuSatz([{ name: "Milk", menge: "" }, { name: "Eggs", menge: "6" }], []), "Now on the shopping list: Milk and 6 Eggs.");
  const f = festtage("2027-04-20", 6).join("\n"); assert.match(f, /Early May bank holiday: Mon 3 May/); assert.match(f, /Spring bank holiday: Mon 31 May/); assert.doesNotMatch(f, /Pfingst|Tag der/);
  const w = wetterBlock({ name: "Leeds", gegend: "England", kreis: "", land: "United Kingdom", breite: 53.8, laenge: -1.5 }, { current: { temperature_2m: 8.4, weather_code: 61, wind_speed_10m: 20, precipitation: 0 },
    daily: { time: ["2027-01-05"], weather_code: [61], temperature_2m_max: [9], temperature_2m_min: [3], precipitation_sum: [2.4], precipitation_probability_max: [80], wind_speed_10m_max: [30], sunrise: ["2027-01-05T08:20"], sunset: ["2027-01-05T15:58"] } } as never, "2027-01-05");
  assert.equal(w, "WEATHER IN Leeds, England (United Kingdom):\nNow: 8 degrees, light rain, wind 12 mph\nToday, Tuesday 5 Jan: 3 to 9 degrees, light rain, 2.4 mm of precipitation (probability 80 %), wind up to 19 mph, sun from 08:20 to 15:58");
});

test("Das Modell bekommt den Zusatz, auf Englisch zu schreiben", async () => {
  const { inSprache } = await import("./denker.ts");
  const t = inSprache("Schreib zwei Sätze auf Deutsch.");
  assert.match(t, /^Schreib zwei Sätze auf Englisch\./); assert.match(t, /natural British English/);
});
