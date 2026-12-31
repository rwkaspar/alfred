import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mitTitel, pruefen, schonVorbei, selbstAnsehen, uhrzeitDanach, type Datensatz } from "./auswerten.ts";
import { denkerAntwortet } from "./denker.ts";

test("Was Alfred nicht einordnen kann, kommt ohne Betreff auf die Liste", () => {
  const mail = selbstAnsehen({ quelle: "mail", titel: "Ihr Befund vom 3. Mai", text: "…" });
  assert.match(mail, /^Eine Mail ansehen/);
  assert.doesNotMatch(mail, /Befund/);
  assert.match(selbstAnsehen({ quelle: "paperless", titel: "Mahnung", text: "" }), /^Ein Dokument ansehen/);
});

test("Eigene Notizen stehen mit den eigenen Worten da, auch ohne Titel", () => {
  assert.equal(selbstAnsehen({ quelle: "aufgaben", titel: "Regal  andübeln", text: "" }), "Regal andübeln");
  assert.equal(selbstAnsehen({ quelle: "telegram", titel: "", text: "Batterien kaufen" }), "Batterien kaufen");
});

test("Ob der Denker da ist, zeigt eine winzige Frage", async () => {
  const server = createServer((req, res) => { req.resume(); res.end(JSON.stringify(req.url === "/api/ps" ? {} : { message: { content: '{"da":true}' }, done: true })); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OLLAMA_DENKER = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  assert.equal(await denkerAntwortet(5), true);
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  assert.equal(await denkerAntwortet(5), false);
});

test("Ohne Titel vom Modell gilt der des Eintrags", () => {
  const leer = { art: "aufgabe", titel: " ", wichtigkeit: 2 } as unknown as Datensatz;
  assert.equal(pruefen(mitTitel(leer, { titel: "Regal andübeln", text: "" })).titel, "Regal andübeln");
  assert.equal(mitTitel({ ...leer, titel: "Brief beantworten" }, { titel: "Fwd: Brief", text: "" }).titel, "Brief beantworten");
  assert.throws(() => pruefen(mitTitel(leer, { titel: "", text: "" })), /kein titel/);
});

test("Uhrzeiten aus Mails: War sie beim Eintreffen vorbei, gilt sie am nächsten Tag oder gar nicht", () => {
  const d = (uhr: string, tag = "2026-03-05", art = "aufgabe") => ({ art, titel: "Anmeldung prüfen", faellig: tag, uhrzeit: uhr }) as unknown as Datensatz;
  const um = (quelle: string) => ({ quelle, datum: new Date("2026-03-05T02:08:58+01:00") });
  assert.equal(schonVorbei(d("02:08"), um("mail")), true);
  assert.equal(schonVorbei(d("18:00"), um("mail")), false);
  assert.equal(schonVorbei(d("01:00", "2026-03-06"), um("mail")), false);
  assert.equal(schonVorbei(d("01:00", "2026-03-04"), um("paperless")), true);
  assert.equal(schonVorbei(d(""), um("mail")), false);
  // Kims eigene Worte bleiben
  assert.equal(schonVorbei(d("02:00"), um("telegram")), false);
  assert.equal(uhrzeitDanach(d("02:08"), false).uhrzeit, "");
  assert.deepEqual([uhrzeitDanach(d("08:00"), true).faellig, uhrzeitDanach(d("08:00"), true).uhrzeit], ["2026-03-06", "08:00"]);
  // Der Anfang eines vergangenen Termins bleibt stehen
  assert.equal(uhrzeitDanach(d("02:00", "2026-03-05", "termin"), false).uhrzeit, "02:00");
});
