// Prüfen: node --test src/abschicken.test.ts   (nur erfundene Adressen und Texte)
import { test } from "node:test";
import assert from "node:assert/strict";
import { kopfAngaben, luecken, rohMail, wahl } from "./abschicken.ts";
import { berichtPasst, imPostfach } from "./vorarbeit.ts";

test("Selbst nur an Bekannte, ohne Geld, ohne Zusage, ohne Lücken; sonst fragen; ohne Recht immer Entwurf", () => {
  const t = "Hallo Erika, danke dir, die Unterlagen schaue ich mir am Wochenende an. Viele Grüße, Kim";
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: false, text: t }), "selbst");
  assert.equal(wahl({ moeglich: true, bekannt: false, geld: false, entscheidet: false, text: t }), "fragen");
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: true, entscheidet: false, text: t }), "fragen");
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: true, text: t }), "fragen");
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: false, text: "Gern am [Dienstag oder Mittwoch]." }), "entwurf");
  assert.equal(wahl({ moeglich: false, bekannt: true, geld: false, entscheidet: false, text: t }), "entwurf");
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: false, text: t, heuteSchon: 4 }), "selbst");
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: false, text: t, heuteSchon: 5 }), "fragen");
  // Die Prüfung vor dem Senden sagt, die Antwort passt nicht genau zur Mail: Kim entscheidet
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: false, passt: false, text: t }), "fragen");
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: false, passt: true, text: t }), "selbst");
  // Erfährt der Absender etwas über Kim, geht auch an Bekannte nichts von selbst
  assert.equal(wahl({ moeglich: true, bekannt: true, geld: false, entscheidet: false, passt: true, verraet: true, text: t }), "fragen");
  assert.equal(luecken("Ich komme um [Uhrzeit]."), true);
  assert.equal(luecken("Siehe Anhang (Seite 2)."), false);
});

test("Die Mail: Umlaute im Betreff, Text in Base64, Antwort in der Unterhaltung", () => {
  const roh = rohMail("erika@beispiel.de", "Re: Unterlagen für Übergabe", "Hallo Erika,\ndanke dir.\nKim",
    { messageId: "<abc@beispiel.de>", references: "<xyz@beispiel.de>" });
  const text = Buffer.from(roh, "base64url").toString("utf8");
  const [kopf, koerper] = text.split("\r\n\r\n");
  assert.match(kopf, /^To: erika@beispiel\.de$/m);
  assert.match(kopf, /^Subject: =\?UTF-8\?B\?.+\?=$/m);
  assert.equal(Buffer.from(kopf.match(/=\?UTF-8\?B\?(.+)\?=/)![1], "base64").toString("utf8"), "Re: Unterlagen für Übergabe");
  assert.match(kopf, /^In-Reply-To: <abc@beispiel\.de>$/m);
  assert.match(kopf, /^References: <xyz@beispiel\.de> <abc@beispiel\.de>$/m);
  assert.equal(Buffer.from(koerper.replace(/\r\n/g, ""), "base64").toString("utf8"), "Hallo Erika,\r\ndanke dir.\r\nKim");
  // Keine Kopfzeile lässt sich über einen Zeilenumbruch im Betreff einschleusen
  assert.doesNotMatch(Buffer.from(rohMail("a@b.de", "Hallo\r\nBcc: x@y.de", "t"), "base64url").toString("utf8"), /^Bcc:/m);
});

test("Message-ID und References aus dem Kopf der Mail", () => {
  const raw = Buffer.from("From: Erika <erika@beispiel.de>\r\nMessage-ID: <abc@beispiel.de>\r\nReferences: <x@b.de>\r\n <y@b.de>\r\n\r\nText").toString("base64url");
  assert.deepEqual(kopfAngaben(raw), { messageId: "<abc@beispiel.de>", references: "<x@b.de> <y@b.de>" });
});

test("Der Bericht sagt, was wirklich geschah: gesendet, in Telegram oder im Postfach", () => {
  const modell = "Ich habe einen Antwortentwurf vorbereitet, er liegt in deinen Entwürfen. Die Unterlagen kamen am 12.12.";
  const gesendet = { betreff: "Re: Unterlagen", an: "erika@beispiel.de", ordner: "gesendet", weg: "gesendet" as const };
  assert.equal(berichtPasst(modell, gesendet), "Ich habe erika@beispiel.de geantwortet („Re: Unterlagen“). Die Unterlagen kamen am 12.12.");
  const telegram = { ...gesendet, ordner: "Telegram", weg: "telegram" as const };
  assert.equal(berichtPasst("Ich habe die Antwort verschickt. Die Unterlagen kamen am 12.12.", telegram),
    "Eine Antwort an erika@beispiel.de liegt dir in Telegram zum Senden bereit. Die Unterlagen kamen am 12.12.");
  assert.equal(imPostfach(gesendet), false);
  assert.equal(imPostfach(telegram), false);
  assert.equal(imPostfach({ betreff: "x", an: "y", ordner: "Entwürfe" }), true);
  assert.equal(imPostfach(null), false);
});
