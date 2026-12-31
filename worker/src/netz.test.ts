import { test } from "node:test";
import assert from "node:assert/strict";
import { netzBlock, passendeAbsaetze, passendeStelle, privat, seitenText, wetterBlock, wetterWort, ohneEigenenNamen } from "./netz.ts";

test("Seiten im eigenen Netz holt Alfred nie", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "192.168.1.20", "172.16.0.5", "172.31.255.1", "169.254.1.1", "100.64.0.1", "100.127.1.1", "::1", "fd12::1", "fe80::1", "::ffff:192.168.1.1", "0.0.0.0"]) {
    assert.equal(privat(a), true, a);
  }
  for (const a of ["93.184.216.34", "172.32.0.1", "100.128.0.1", "8.8.8.8", "2a00:1450:4001::1"]) assert.equal(privat(a), false, a);
});

test("Vom HTML bleibt der lesbare Text, ohne Menü und Skripte", () => {
  const html = `<html><head><script>var x = "geheim";</script><style>.a{}</style></head><body>
    <nav><a href="/">Startseite mit vielen Links im Menü</a></nav>
    <main><h1>Öffnungszeiten des Beispielmuseums</h1><p>Das Museum hat dienstags bis sonntags von 10 bis 18 Uhr ge&ouml;ffnet.</p>
    <p>Montags bleibt es geschlossen, am 24. und 31. Dezember schließt es um 14 Uhr.</p>
    ${"<p>Ein langer Absatz über die Geschichte des Hauses, der hier nur Platz füllt.</p>".repeat(12)}</main>
    <footer>Impressum und Datenschutz und noch mehr</footer></body></html>`;
  const text = seitenText(html);
  assert.match(text, /von 10 bis 18 Uhr geöffnet/);
  assert.match(text, /Montags bleibt es geschlossen/);
  assert.doesNotMatch(text, /geheim|Startseite mit|Impressum/);
  assert.equal(text.split("\n").filter((z) => z.startsWith("Ein langer Absatz")).length, 1, "doppelte Zeilen nur einmal");
});

test("Von einer Seite nimmt Alfred die Stelle, die zur Suche passt", () => {
  const text = ["Willkommen auf unserer Seite mit allerlei Neuigkeiten", "Anfahrt mit Bus und Bahn zum Haus am See",
    "Öffnungszeiten: dienstags bis sonntags 10 bis 18 Uhr", "Eintritt: 12 Euro, ermäßigt 8 Euro"].join("\n");
  const stelle = passendeStelle(text, "Beispielmuseum Öffnungszeiten", 90);
  assert.match(stelle, /^Anfahrt/);
  assert.match(stelle, /Öffnungszeiten: dienstags/);
  assert.match(passendeStelle(text, "nichts passt hierzu", 60), /^Willkommen/);
});

test("Treffer als flache Liste, mit Quelle und Datum", () => {
  const block = netzBlock([{ nr: 1, titel: "Ergebnisse des Spieltags", url: "https://beispiel.de/a", quelle: "beispiel.de", datum: "2026-12-09", text: "Kurzer Auszug." }]);
  assert.equal(block, "IM NETZ GEFUNDEN:\n[1] Ergebnisse des Spieltags (beispiel.de, 2026-12-09)\nKurzer Auszug.");
  assert.equal(netzBlock([]), "IM NETZ GEFUNDEN:\nnichts");
});

test("Die Wettervorhersage, eine Zeile je Tag, heute und morgen beim Namen", () => {
  const ort = { name: "Beispielstadt", gegend: "Beispielland", land: "Deutschland", breite: 50, laenge: 10 };
  const w = {
    current: { temperature_2m: 4.6, weather_code: 61, wind_speed_10m: 12.2, precipitation: 0.3 },
    daily: { time: ["2026-12-10", "2026-12-11", "2026-12-12"], weather_code: [61, 71, 0], temperature_2m_max: [6.4, 1.2, -0.4],
      temperature_2m_min: [1.5, -2.6, -6.1], precipitation_sum: [3.25, 1.0, 0], precipitation_probability_max: [90, 60, null],
      wind_speed_10m_max: [20.4, 15, 8.8], sunrise: ["2026-12-10T08:10", "2026-12-11T08:11", "2026-12-12T08:12"], sunset: ["2026-12-10T16:20", "2026-12-11T16:20", "2026-12-12T16:21"] },
  };
  assert.equal(wetterBlock(ort, w, "2026-12-10"), [
    "WETTER IN Beispielstadt, Beispielland (Deutschland):",
    "Jetzt: 5 Grad, leichter Regen, Wind 12 km/h",
    "Heute, Donnerstag 10.12.: 2 bis 6 Grad, leichter Regen, 3,3 mm Niederschlag (Wahrscheinlichkeit 90 %), Wind bis 20 km/h, Sonne 08:10 bis 16:20 Uhr",
    "Morgen, Freitag 11.12.: -3 bis 1 Grad, leichter Schneefall, 1 mm Niederschlag (Wahrscheinlichkeit 60 %), Wind bis 15 km/h, Sonne 08:11 bis 16:20 Uhr",
    "Samstag 12.12.: -6 bis 0 Grad, klar, trocken, Wind bis 9 km/h, Sonne 08:12 bis 16:21 Uhr",
  ].join("\n"));
  assert.equal(wetterWort(66), "gefrierender Regen, glatt");
  assert.equal(wetterWort(1234), "unbekannt");
});

test("Der eigene Name geht nie mit einer Suche hinaus", () => {
  assert.equal(ohneEigenenNamen("Erika Beispiel Webseite Profil", "erikabeispiel@example.org"), "Webseite Profil");
  assert.equal(ohneEigenenNamen("Bewerbung Erika Beispiel", "beispiel.erika@example.org"), "Bewerbung");
  assert.equal(ohneEigenenNamen("Louvre Öffnungszeiten", "erikabeispiel@example.org"), "Louvre Öffnungszeiten");
  assert.equal(ohneEigenenNamen("Louvre Öffnungszeiten", ""), "Louvre Öffnungszeiten");
  assert.equal(ohneEigenenNamen("Erika", "erikabeispiel@example.org"), "");
});

test("Tabellen: Betrag und wofür er gilt bleiben in einer Zeile, kurze Zeilen mit Zahl bleiben", () => {
  const t = seitenText("<main><table><tr><th>Reisepass</th><th>Gebühr</th></tr><tr><td><p>unter 24 Jahren</p></td><td>37,50&nbsp;€</td></tr><tr><td>ab 24</td><td>70 €</td></tr></table><p>Menü</p><p>32,00 Euro</p></main>");
  assert.deepEqual(t.split("\n"), ["unter 24 Jahren | 37,50 €", "ab 24 | 70 €", "32,00 Euro"]);
});

test("Lange Seite: die passenden Absätze statt eines Stücks, das vor den Gebühren endet", () => {
  const fuell = (n: number) => Array.from({ length: n }, (_, i) => `Der Reisepass wird im Bürgerbüro beantragt, Absatz ${i} mit allerlei Hinweisen zum Ablauf und zum Termin.`).join("\n");
  const seite = `${fuell(60)}\nGebühren\nWelche Gebühren fallen an?\nPersonen unter 24 Jahren: 37,50 Euro\n${fuell(40).replace(/Absatz/g, "Teil")}`;
  const aus = passendeAbsaetze(seite, "Gebühren Reisepass Kinder", 2000);
  assert.ok(aus.length <= 2000 && aus.includes("37,50 Euro"), aus.slice(0, 300));
  assert.ok(aus.includes("…\n"));
  assert.equal(passendeAbsaetze("kurz", "Gebühren", 2000), "kurz");
});
