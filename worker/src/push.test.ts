// Mitteilungen an die App. Alles erfunden.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aboLesen, appDa, mitteilung, pushen, setzenFuerTest, type Abo } from "./push.ts";
import { tastenDa } from "./verlauf.ts";

const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
test("App: nur echte Zustelldienste, nie eine Adresse im eigenen Netz", () => {
  assert.ok(aboLesen({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys }));
  for (const endpoint of ["http://fcm.googleapis.com/x", "https://192.168.1.5/x", "https://[::1]/x", "https://paperless/x", "https://nas.local/x",
    "https://rechner.beispiel.ts.net/x", "https://fcm.googleapis.com:8443/x", "kein-link"]) assert.equal(aboLesen({ endpoint, keys }), null, endpoint);
  assert.equal(aboLesen({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "kurz", auth: "x" } }), null);
  assert.equal(aboLesen(null), null);
});
test("App: aus Alfreds Nachricht wird Überschrift und Text, ohne Auszeichnung", () => {
  assert.deepEqual(mitteilung("<b>Neu und dringend</b>\n• Rechnung &amp; Mahnung"), { titel: "Neu und dringend", text: "• Rechnung & Mahnung" });
  assert.deepEqual(mitteilung("🔔 Das dauert nur 5 Minuten."), { titel: "Alfred", text: "🔔 Das dauert nur 5 Minuten." });
});
test("App: ein Handy ohne die App fliegt heraus, ein kurzer Ausfall nicht", async () => {
  process.env.APP_OEFFENTLICH = "x"; process.env.APP_GEHEIM = "y";
  const abo = (n: string): Abo => ({ endpoint: `https://push.beispiel.de/${n}`, keys, name: n, seit: "" });
  setzenFuerTest([abo("da"), abo("weg"), abo("aus")]);
  const an: string[] = [];
  const n = await pushen("Hallo", false, async (a, inhalt) => {
    an.push(a.name); assert.match(inhalt, /Hallo/);
    if (a.name === "weg") throw Object.assign(new Error("gone"), { statusCode: 410 });
    if (a.name === "aus") throw Object.assign(new Error("aus"), { statusCode: 503 });
  });
  assert.equal(n, 1); assert.equal(an.length, 3);
  an.length = 0; await pushen("Noch einmal", false, async (a) => { an.push(a.name); });
  assert.deepEqual(an, ["da", "aus"]);
  setzenFuerTest([]); assert.equal(appDa(), false);
});
test("Chat-Seite: Tasten zu Aufgaben, solange sie offen sind, andere drei Tage", () => {
  const t = (d: string) => [{ text: "x", callback_data: d }];
  const alle = [t("e:1"), t("e:2"), t("v:2-ab"), t("i:1")], tag = 86_400_000;
  assert.deepEqual(tastenDa(alle, new Set([1]), tag), [alle[0], alle[2], alle[3]]);
  assert.deepEqual(tastenDa(alle, new Set([1]), 4 * tag), [alle[0]]);
});
