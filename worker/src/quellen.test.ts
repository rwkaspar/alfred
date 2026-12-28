import { test } from "node:test";
import assert from "node:assert/strict";
import { gaesteText, listenDatum, mitName, nameAusAdresse } from "./quellen.ts";

test("Aus einer Mailadresse wird ein Name, wenn der Kalender keinen mitliefert", () => {
  assert.equal(nameAusAdresse("erika.mustermann@beispiel.de"), "Erika Mustermann");
  assert.equal(nameAusAdresse("max_beispiel2@beispiel.org"), "Max Beispiel");
  assert.equal(nameAusAdresse("info@beispiel.de"), "Info");
  assert.equal(nameAusAdresse("ep@beispiel.de"), "ep@beispiel.de", "aus einem Kürzel wird kein Name geraten");
});

test("Hinter einem Termin steht, mit wem er ist: ohne Kim selbst, ohne Räume, höchstens vier Namen", () => {
  const gaeste = [{ email: "kim@beispiel.de", self: true }, { email: "erika.mustermann@beispiel.de" }, { email: "raum-3@resource.calendar.google.com" }];
  assert.equal(gaesteText(gaeste, { email: "erika.mustermann@beispiel.de" }), " (mit Erika Mustermann)");
  assert.equal(gaesteText([], { email: "kim@beispiel.de" }, "kim@beispiel.de"), "", "eigener Termin ohne Gäste");
  assert.equal(gaesteText([{ email: "a@x.de", displayName: "Anna Probe" }], null), " (mit Anna Probe)");
  const viele = ["a.eins", "b.zwei", "c.drei", "d.vier", "e.fuenf"].map((n) => ({ email: `${n}@x.de` }));
  assert.equal(gaesteText(viele, null), " (mit A Eins, B Zwei, C Drei, D Vier und 1 weiteren)");
  assert.equal(gaesteText(undefined, undefined), "");
  assert.equal(gaesteText([{ email: "ep@beispiel.de" }], null, "", new Map([["ep@beispiel.de", "Erika Probe"]])), " (mit Erika Probe)", "der Name aus Kims Mails geht vor");
});

test("Kommt der Absender nur als Adresse, setzt Alfred den Namen davor (Googles Gmail-MCP)", () => {
  const namen = [{ displayName: "Erika Mustermann", emailAddress: "Erika@Beispiel.de" }, { displayName: "Max", emailAddress: "max@beispiel.org" }];
  assert.equal(mitName("erika@beispiel.de", namen), "Erika Mustermann <erika@beispiel.de>");
  assert.equal(mitName("info@beispiel.de", namen), "info@beispiel.de", "ohne passenden Namen bleibt die Adresse");
  assert.equal(mitName("Erika <erika@beispiel.de>", namen), "Erika <erika@beispiel.de>", "steht schon ein Name da, bleibt er");
  assert.equal(mitName("max@beispiel.org", [{ displayName: "max@beispiel.org", emailAddress: "max@beispiel.org" }]), "max@beispiel.org");
  assert.equal(mitName("max@beispiel.org", [{ displayName: 'Max "<Chef>"', emailAddress: "max@beispiel.org" }]), "Max Chef <max@beispiel.org>");
  assert.equal(mitName("max@beispiel.org", undefined), "max@beispiel.org");
});

test("listenDatum: das Datum aus einer Aufgabenliste, ohne „fällig“ und mit Wochentag", () => {
  const z = listenDatum("2027-01-09");
  assert.match(z, /2027-01-09 \(Samstag\)/);
  assert.doesNotMatch(z, /[Ff]ällig/);
  assert.equal(listenDatum(""), "");
  assert.equal(listenDatum("2027-01-09T00:00:00.000Z".slice(0, 10)), z);
  assert.equal(listenDatum("morgen"), "");
});
