import { test } from "node:test";
import assert from "node:assert/strict";
import { bestaetigung, bestaetigungTasten, gemeinte, labelIdAus, plusAdresse, suche } from "./analfred.ts";
import { anAlfred } from "./auswerten.ts";
import type { GMail } from "./gmail.ts";

test("Die Plus-Adresse", () => {
  assert.equal(plusAdresse("Max.Muster@gmail.com"), "max.muster+alfred@gmail.com");
  assert.equal(plusAdresse("max+liste@beispiel.de"), "max+alfred@beispiel.de");
  assert.equal(plusAdresse(""), "");
  assert.equal(plusAdresse("kein-at"), "");
});

test("Die Suche: Label und Plus-Adresse, auch gesendet, ohne Entwürfe", () => {
  const s = suche("max+alfred@gmail.com");
  assert.match(s, /\(label:alfred OR to:max\+alfred@gmail\.com\)/);
  assert.ok(!/-in:sent/.test(s), "Weiterleiten an sich selbst ist gesendet");
  assert.match(s, /-in:drafts/);
  assert.equal(suche(""), "newer_than:3d (label:alfred) -in:drafts -in:chats -in:spam -in:trash");
});

test("Das Label findet Alfred am Namen, egal wie geschrieben", () => {
  assert.equal(labelIdAus({ labels: [{ id: "INBOX", name: "INBOX" }, { id: "Label_7", name: "Alfred" }] }), "Label_7");
  assert.equal(labelIdAus({ labels: [{ id: "Label_1", name: "Alfred/Archiv" }] }), null);
  assert.equal(labelIdAus(null), null);
});

const M = (id: string, date: string, x: Partial<GMail> = {}): GMail => ({ id, date, labelIds: [], toRecipients: [], ...x });

test("Welche Mails gemeint sind", () => {
  const plus = "max+alfred@gmail.com";
  // Weitergeleitet an die Plus-Adresse: jede einzeln
  const fw = [M("a", "2026-12-18T08:00:00Z", { toRecipients: ["Max+Alfred@gmail.com"], labelIds: ["SENT", "INBOX"] }),
    M("b", "2026-12-18T09:00:00Z", { toRecipients: [plus], labelIds: ["SENT", "INBOX"] })];
  assert.deepEqual(gemeinte(fw, null, plus).map((m) => m.id), ["b", "a"]);
  // Label an der ganzen Unterhaltung: nur die neueste, die nicht von Kim ist
  const faden = [M("c", "2026-12-17T08:00:00Z", { labelIds: ["Label_7", "INBOX"] }), M("d", "2026-12-17T10:00:00Z", { labelIds: ["Label_7", "SENT"] }),
    M("e", "2026-12-17T09:00:00Z", { labelIds: ["Label_7", "INBOX"] })];
  assert.deepEqual(gemeinte(faden, "Label_7", plus).map((m) => m.id), ["e"]);
  // Entwürfe nie, und was die Suche sonst findet, zählt nicht (weder Label noch Plus-Adresse)
  const sonst = [M("f", "2026-12-17T08:00:00Z", { toRecipients: ["max@gmail.com"] }), M("g", "2026-12-17T11:00:00Z", { labelIds: ["DRAFT", "Label_7"], toRecipients: [plus] })];
  assert.deepEqual(gemeinte(sonst, "Label_7", plus), []);
  assert.deepEqual(gemeinte([], "Label_7", plus), []);
});

test("Die Bestätigung sagt, was daraus wurde", () => {
  const auf = bestaetigung("Angebot <Küche>", { art: "aufgabe", titel: "Angebot prüfen", faellig: "2026-12-21" }, "2026-12-18", true);
  assert.match(auf, /„Angebot &lt;Küche&gt;“/);
  assert.match(auf, /Auf der Liste: Angebot prüfen · fällig Mo 21\.12\./);
  assert.match(auf, /bereite vor/);
  assert.ok(!/bereite vor/.test(bestaetigung("X", { art: "frist", titel: "Y", faellig: "" }, "2026-12-18", false)));
  assert.match(bestaetigung("Newsletter", { art: "ablage", titel: "Newsletter", faellig: "" }, "2026-12-18", true), /in der Ablage/);
  assert.deepEqual(bestaetigungTasten({ id: 42, art: "ablage" }), [[{ text: "Doch auf die Liste", callback_data: "o:42" }]]);
  assert.equal(bestaetigungTasten({ id: 42, art: "aufgabe" }), undefined);
});

test("Das Zeichen am Eintrag", () => {
  assert.ok(anAlfred({ tags: ["an_alfred", "von_mir"] }));
  assert.ok(!anAlfred({ tags: [] }));
  assert.ok(!anAlfred({ tags: null }));
  assert.ok(!anAlfred({}));
});
