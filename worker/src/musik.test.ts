import { test } from "node:test";
import assert from "node:assert/strict";
import { fehlerSatz, senderAus } from "./musik.ts";
import { lage, melden, musikWunsch } from "./satellit.ts";

test("Sender aus dem Verzeichnis: nur laufende MP3- und AAC-Sender, die mit vielen Stimmen zuerst, dünne zuletzt", () => {
  const s = senderAus([
    { name: "Beispiel AAC", url_resolved: "https://a.example/x.aac", codec: "AAC", votes: 900, lastcheckok: 1 },
    // Was die Brücke nicht wandeln kann: HLS (eine Liste kleiner Dateien) und Ogg
    { name: "Beispiel HLS", url_resolved: "https://h.example/live/index.m3u8", codec: "AAC", votes: 2000, lastcheckok: 1 },
    { name: "Beispiel HLS 2", url_resolved: "https://h.example/live", codec: "AAC+", hls: 1, votes: 2000, lastcheckok: 1 },
    { name: "Beispiel Ogg", url_resolved: "https://o.example/x.ogg", codec: "OGG", votes: 2000, lastcheckok: 1 },
    { name: "Beispiel kaputt", url_resolved: "https://b.example/x.mp3", codec: "MP3", votes: 800, lastcheckok: 0 },
    { name: "Beispiel dünn", url_resolved: "https://c.example/x.mp3", codec: "MP3", bitrate: 32, votes: 700, lastcheckok: 1 },
    { name: " Beispiel  Jazz ", url: "http://d.example/pls", url_resolved: "https://d.example/jazz.mp3", codec: "MP3", bitrate: 128, votes: 50, lastcheckok: 1, countrycode: "CH" },
    { name: "Beispiel Datei", url_resolved: "file:///etc/x", codec: "MP3", votes: 1000, lastcheckok: 1 },
  ]);
  assert.deepEqual(s.map((x) => x.name), ["Beispiel AAC", "Beispiel Jazz", "Beispiel dünn"]);
  assert.equal(s[1].url, "https://d.example/jazz.mp3");
  // Zur Musikrichtung: der Sender genau dafür vor dem beliebteren, der sie nur nebenbei führt
  const j = senderAus([
    { name: "Beispiel Bunt", url_resolved: "https://e.example/a.mp3", codec: "MP3", clickcount: 1200, lastcheckok: 1, tags: "anime,dnb,downtempo,experimental,jazz,rock" },
    { name: "Beispiel Smooth Jazz", url_resolved: "https://f.example/b.mp3", codec: "MP3", clickcount: 300, lastcheckok: 1, tags: "jazz,smooth jazz" },
    { name: "Beispiel Lounge", url_resolved: "https://g.example/c.mp3", codec: "MP3", clickcount: 900, lastcheckok: 1, tags: "jazz,lounge" },
  ], "jazz");
  assert.deepEqual(j.map((x) => x.name), ["Beispiel Smooth Jazz", "Beispiel Lounge", "Beispiel Bunt"]);
});

test("Musik an die Brücke: einmal mit der nächsten Meldung, und Alfred weiß, was läuft", () => {
  melden({ name: "Probe", lage: "bereit", lautstaerke: 50 });
  musikWunsch({ url: "https://d.example/jazz.mp3", name: "Beispiel Jazz" });
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 50 }), { ok: true, musik: { url: "https://d.example/jazz.mp3", name: "Beispiel Jazz" } });
  assert.deepEqual(melden({ name: "Probe", lage: "bereit", lautstaerke: 50, musik: "Beispiel Jazz" }), { ok: true }, "nur einmal");
  assert.equal(lage().musik, "Beispiel Jazz");
  melden({ name: "Probe", lage: "bereit", lautstaerke: 50, musik: "" });
  assert.equal(lage().musik, "");
});

test("Kam ein Sender nicht an, sagt Alfred es und bietet einen anderen an", () => {
  assert.equal(fehlerSatz("Beispiel Jazz"), "Beispiel Jazz kommt leider nicht an. Soll ich einen anderen Sender suchen?");
});
