// Zugangs-Datei und die Stellen der Konfiguration, die von Zugängen abhängen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const datei = join(mkdtempSync(join(tmpdir(), "alfred-")), "env");
writeFileSync(datei, "# Kommentar bleibt\nMAIL_PASSWORT=\nANDERES=bleibt\n");
process.env.ALFRED_ENV = datei;
const { env, envSetzen, speicherbar } = await import("./grundlagen.ts");
const { jeWerte, mitZusatz, ohneLeere } = await import("./mcp.ts");
const { rechte } = await import("./quellen.ts");
type Quelle = import("./mcp.ts").Quelle;

test("Passwörter mit Sonderzeichen überstehen das Speichern", () => {
  const schwierig = 'a b#c$d"e\\f{g}';
  envSetzen({ MAIL_PASSWORT: schwierig, MAIL_ORDNER: "[Google Mail]/Alle Nachrichten", MAIL_SERVER: "imap.beispiel.de" });
  assert.equal(env("MAIL_PASSWORT"), schwierig);
  assert.equal(env("MAIL_ORDNER"), "[Google Mail]/Alle Nachrichten");
  const zeilen = readFileSync(datei, "utf8").split("\n");
  assert.equal(zeilen[0], "# Kommentar bleibt");
  assert.equal(zeilen[1], `MAIL_PASSWORT='${schwierig}'`);
  assert.equal(zeilen[2], "ANDERES=bleibt");
  assert.ok(zeilen.includes("MAIL_SERVER=imap.beispiel.de"));
  envSetzen({ MAIL_PASSWORT: "" });
  assert.equal(env("MAIL_PASSWORT"), "");
});

test("was sich nicht speichern lässt, wird abgelehnt", () => {
  assert.equal(speicherbar("it's"), false);
  assert.equal(speicherbar("zwei\nZeilen"), false);
  assert.throws(() => envSetzen({ MAIL_PASSWORT: "it's" }));
  assert.equal(speicherbar('alles andere #$" geht'), true);
});

const mail = {
  name: "mail", art: "eingang", server: "mail", felder: {},
  liste: { tool: "list_messages", args: { mailbox: "INBOX", limit: 200 } },
  zusatz: { wenn: "${MAIL_ANBIETER}", ist: { gmail: { liste: { args: { gmail_query: "-in:sent" } }, ausfiltern: { werbung: { gmail_query: "category:promotions" } }, link: "https://beispiel/{messageId}" } } },
} as Quelle;

test("Zusätze gelten nur beim passenden Anbieter", () => {
  envSetzen({ MAIL_ANBIETER: "gmail" });
  const g = mitZusatz(mail);
  assert.deepEqual(g.liste.args, { mailbox: "INBOX", limit: 200, gmail_query: "-in:sent" });
  assert.equal(g.liste.tool, "list_messages");
  assert.deepEqual(g.ausfiltern, { werbung: { gmail_query: "category:promotions" } });
  assert.equal(g.link, "https://beispiel/{messageId}");
  envSetzen({ MAIL_ANBIETER: "gmx" });
  assert.equal(mitZusatz(mail), mail);
  assert.deepEqual(mail.liste.args, { mailbox: "INBOX", limit: 200 }, "die Vorlage bleibt unverändert");
});

test("mehrere Kalender: je Wert ein Aufruf", () => {
  envSetzen({ GOOGLE_KALENDER: "a@beispiel.de, b@group.calendar.google.com,," });
  assert.deepEqual(jeWerte({ tool: "x", je: "${GOOGLE_KALENDER}" }), ["a@beispiel.de", "b@group.calendar.google.com"]);
  envSetzen({ GOOGLE_KALENDER: "" });
  assert.deepEqual(jeWerte({ tool: "x", je: "${GOOGLE_KALENDER}" }), []);
  assert.deepEqual(jeWerte({ tool: "x" }), [undefined]);
});

test("leere Angaben fallen weg", () => {
  assert.deepEqual(ohneLeere({ a: "1", b: "", c: undefined, d: 0, e: false }), { a: "1", d: 0, e: false });
});

test("Rechte: aus dem Eintrag, sonst von der Quelle, sonst alle", () => {
  const zuhause = { felder: { titel: "betreff" } };
  assert.equal(rechte(zuhause, undefined), undefined, "ohne Angabe gilt später: alle");
  assert.deepEqual(rechte({ ...zuhause, sichtbar_fuer: ["familie"] }, undefined), ["familie"]);
  const firma = { felder: { titel: "name", sichtbar_fuer: "lesen" } };
  assert.deepEqual(rechte(firma, ["einkauf", " anna@beispiel.de "]), ["einkauf", "anna@beispiel.de"]);
  assert.deepEqual(rechte(firma, "einkauf, vertrieb"), ["einkauf", "vertrieb"]);
  assert.deepEqual(rechte(firma, undefined), [], "liefert die Quelle sonst Rechte und hier keines, sieht es niemand");
  assert.deepEqual(rechte({ ...firma, sichtbar_fuer: ["alle"] }, undefined), ["alle"]);
});
