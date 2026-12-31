// Prüfen: node --test src/denker.test.ts   (mit einem nachgestellten Modell, ohne echte KI)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { anwaermen, belegt, denkenImHintergrund, denkenStrom, gespraechLaeuft, kannNachdenken, nachdenken, schleife, verirrterAufruf } from "./denker.ts";
import { kiAdresse } from "./grundlagen.ts";

/** Ein Ollama zum Nachstellen: steht `schlange` ms an, dann kommt die Antwort in Stücken, je `takt` ms. */
async function nachgestellt(schlange: number, takt: number, antwort = '{"ok":true}'): Promise<{ server: Server; abgebrochen: () => boolean }> {
  let abgebrochen = false;
  const server = createServer((req, res) => {
    if (req.url === "/api/ps") { res.end("{}"); return; }
    req.resume();
    res.on("close", () => { if (!res.writableEnded) abgebrochen = true; });
    setTimeout(() => {
      if (res.destroyed) return;
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      const teile = antwort.match(/.{1,3}/g) ?? [];
      let i = 0;
      const weiter = () => {
        if (res.destroyed) return;
        if (i < teile.length) { res.write(JSON.stringify({ message: { content: teile[i++] } }) + "\n"); setTimeout(weiter, takt); }
        else res.end(JSON.stringify({ done: true, eval_count: teile.length }) + "\n");
      };
      weiter();
    }, schlange);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OLLAMA_DENKER = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, abgebrochen: () => abgebrochen };
}

test("Ohne Warten gilt die Zeit wie bisher vom Absenden an: In der Schlange ist sie schon um", async () => {
  const { server } = await nachgestellt(1500, 10);
  try {
    await assert.rejects(denkenStrom("S", "E", {}, 1, 50, () => {}), (e) => belegt(e));
  } finally { server.close(); }
});

test("Mit Warten darf die Frage anstehen; danach zählt nur noch das Schreiben", async () => {
  const { server } = await nachgestellt(1500, 10);
  try {
    const r = await denkenStrom<{ ok: boolean }>("S", "E", {}, 1, 50, () => {}, JSON.parse, 0.1, 5);
    assert.deepEqual(r, { ok: true });
  } finally { server.close(); }
});

test("Schreibt das Modell zu langsam, hilft auch das Warten nicht", async () => {
  const { server } = await nachgestellt(10, 400, '{"ok":true,"mehr":"text"}');
  try {
    await assert.rejects(denkenStrom("S", "E", {}, 1, 50, () => {}, JSON.parse, 0.1, 5), (e) => belegt(e));
  } finally { server.close(); }
});

test("Ein Gespräch bricht eine Frage aus dem Hintergrund ab, auch solange sie noch ansteht", async () => {
  const { server, abgebrochen } = await nachgestellt(3000, 10);
  try {
    setTimeout(() => gespraechLaeuft(1), 300);
    await assert.rejects(denkenImHintergrund("S", "E", {}, 5, 50, 1), /zu oft von Gesprächen unterbrochen/);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(abgebrochen(), true);
  } finally { server.close(); }
});

test("Ohne eingetragene KI sagt der Fehler, was fehlt; ein Schrägstrich am Ende stört nicht", () => {
  const vorher = process.env.OLLAMA_VEKTOR;
  try {
    process.env.OLLAMA_VEKTOR = "";
    assert.throws(() => kiAdresse("OLLAMA_VEKTOR"), /Keine KI eingetragen: OLLAMA_VEKTOR fehlt/);
    process.env.OLLAMA_VEKTOR = "http://ki.beispiel:11434/";
    assert.equal(kiAdresse("OLLAMA_VEKTOR"), "http://ki.beispiel:11434");
  } finally { if (vorher === undefined) delete process.env.OLLAMA_VEKTOR; else process.env.OLLAMA_VEKTOR = vorher; }
});

test("Eine Frage wartet auf das laufende Vorwärmen mit derselben Vorgabe, statt denselben Anfang daneben noch einmal zu lesen", async () => {
  const ereignisse: string[] = [];
  const server = createServer((req, res) => {
    if (req.url === "/api/ps") { res.end("{}"); return; }
    let roh = "";
    req.on("data", (d) => { roh += d; });
    req.on("end", () => {
      const b = JSON.parse(roh) as { stream: boolean; messages: { content: string }[] };
      const wer = b.stream ? `frage ${b.messages[0].content}` : "vorwärmen";
      ereignisse.push(`${wer} an`);
      setTimeout(() => { ereignisse.push(`${wer} fertig`); res.end(JSON.stringify(b.stream ? { message: { content: '{"ok":true}' }, done: true } : { done: true }) + "\n"); },
        b.stream ? 50 : 600);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OLLAMA_DENKER = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const warm = anwaermen("VORGABE", "ANGABEN mit Aufgaben", true);
    await new Promise((r) => setTimeout(r, 100));
    // Eine andere Vorgabe (etwa das Einsortieren) wartet nicht, die Frage mit derselben schon
    await Promise.all([denkenStrom("ANDERE", "E", {}, 5, 50, () => {}), denkenStrom("VORGABE", "ANGABEN mit Aufgaben\n\nWie spät ist es?", {}, 5, 50, () => {}), warm]);
    assert.deepEqual(ereignisse, ["vorwärmen an", "frage ANDERE an", "frage ANDERE fertig", "vorwärmen fertig", "frage VORGABE an", "frage VORGABE fertig"]);
  } finally { server.close(); }
});

// Das Modell verfing sich in „Muuuuh…“ bis zur Längengrenze, 37 Sekunden lang
test("Eine Wiederholung am Ende wird erkannt, normale Sätze nicht", () => {
  const muh = "Gewiss. Muu" + "u".repeat(40);
  assert.equal(schleife(muh), muh.indexOf("uuu"));
  assert.ok(schleife("Gewiss. " + "Muh! ".repeat(14)) >= 0);
  assert.equal(schleife("Es sind noch 10 Tage bis Silvester. Das ist am Donnerstag."), -1);
  assert.equal(schleife("Ich klingle um 11:11 Uhr, am 11.11."), -1);
  assert.equal(schleife("..."), -1);
});

// Gemma schrieb einen Werkzeugaufruf als Text in die Antwort, Ollama erkannte ihn nicht
const wz = (name: string, felder: string[], pflicht = felder.slice(0, 1)) =>
  ({ type: "function" as const, function: { name, description: "", parameters: { type: "object" as const, properties: Object.fromEntries(felder.map((f) => [f, { type: "string" }])), required: pflicht } } });
const werkzeuge = [wz("morgengespraech", ["frage"]), wz("wecker", ["art", "sekunden", "tun", "wofuer"]), wz("neue_faehigkeit", ["faehigkeit"]), wz("notieren", ["bezug", "notiz"], ["bezug", "notiz"])];

test("Ein Werkzeugaufruf im Text wird herausgelesen und nie vorgelesen", () => {
  assert.deepEqual(verirrterAufruf('Das ist sicher sehr effizient. morgengespraech{frage:<|"|>Was steht heute an?<|"|>}', werkzeuge),
    { vorher: "Das ist sicher sehr effizient.", aufruf: { function: { name: "morgengespraech", arguments: { frage: "Was steht heute an?" } } } });
  assert.deepEqual(verirrterAufruf('<|tool_call>call:wecker{art:<|"|>timer<|"|>,sekunden:600,tun:<|"|>stellen<|"|>,wofuer:<|"|>die Nudeln<|"|>}<tool_call|>', werkzeuge)?.aufruf,
    { function: { name: "wecker", arguments: { art: "timer", sekunden: 600, tun: "stellen", wofuer: "die Nudeln" } } });
  // Unbekannt oder unlesbar: nur der Text davor bleibt
  assert.deepEqual(verirrterAufruf("Gern. bestellen{was:<|\"|>Pizza", werkzeuge), { vorher: "Gern.", aufruf: null });
  assert.equal(verirrterAufruf("Es sind noch 10 Tage bis Silvester.", werkzeuge), null);
});

// Zwei weitere Schreibweisen, in denen das Modell einen Aufruf als Text schrieb
test("Auch wie in einer Programmiersprache oder mit Doppelpunkt am Zeilenanfang", () => {
  const f = (faehigkeit: string) => ({ function: { name: "neue_faehigkeit", arguments: { faehigkeit } } });
  assert.deepEqual(verirrterAufruf("neue_faehigkeit(faehigkeit='Fernseher leiser stellen')", werkzeuge), { vorher: "", aufruf: f("Fernseher leiser stellen") });
  // Ohne Anführungszeichen, mit Komma im Wert
  assert.deepEqual(verirrterAufruf("neue_faehigkeit(faehigkeit: Benachrichtigung senden, wenn eine neue Mail eingeht)", werkzeuge)?.aufruf,
    f("Benachrichtigung senden, wenn eine neue Mail eingeht"));
  assert.deepEqual(verirrterAufruf("neue_faehigkeit: Licht im Wohnzimmer ausschalten", werkzeuge), { vorher: "", aufruf: f("Licht im Wohnzimmer ausschalten") });
  assert.deepEqual(verirrterAufruf("neue_faehigkeit: E-Mails löschen.", werkzeuge)?.aufruf, f("E-Mails löschen"));
  assert.deepEqual(verirrterAufruf("neue_faehigkeit Licht im Wohnzimmer ausschalten", werkzeuge)?.aufruf, f("Licht im Wohnzimmer ausschalten"));
  // Text davor bleibt und wird gesprochen
  assert.deepEqual(verirrterAufruf('Das kann ich leider nicht.\nneue_faehigkeit(faehigkeit="Musik abspielen")', werkzeuge)?.vorher, "Das kann ich leider nicht.");
  // Mehrere Felder
  assert.deepEqual(verirrterAufruf('notieren(bezug="Reifen", notiz="Am Montag die Winterreifen aufziehen lassen")', werkzeuge)?.aufruf,
    { function: { name: "notieren", arguments: { bezug: "Reifen", notiz: "Am Montag die Winterreifen aufziehen lassen" } } });
  // Mitten im Satz und großgeschrieben ist es kein Aufruf
  assert.equal(verirrterAufruf("Dein Wecker: Er klingelt um sieben. Ich kann das notieren: gern.", werkzeuge), null);
  assert.equal(verirrterAufruf("Der Wecker (im Flur) klingelt.", werkzeuge), null);
});

test("Nachdenken hört an der Grenze auf und bricht die Anfrage ab, das Zeichen dafür steht ganz vorn", async () => {
  let gefragt = "", offen = true;
  const server = createServer((req, res) => {
    if (req.url === "/api/ps") { res.end("{}"); return; }
    req.on("data", (d) => { gefragt += d; });
    res.on("close", () => { offen = false; });
    const weiter = () => { if (!res.destroyed) { res.write(JSON.stringify({ message: { thinking: "Moment, ich prüfe das. " } }) + "\n"); setTimeout(weiter, 1); } };
    req.on("end", weiter);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.OLLAMA_DENKER = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const g = await nachdenken("Du rechnest.", "Was ergibt das?", 200, 5);
    assert.ok(g.length > 150 && g.length <= 200, String(g.length));
    const k = JSON.parse(gefragt);
    assert.ok(k.messages[0].content.startsWith("<|think|>") && !("think" in k), "mit dem Schalter lehnt Ollama die Anfrage ab");
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(offen, false);
  } finally { server.close(); server.closeAllConnections(); }
});

test("Nachdenken nur bei Modellen, von denen man weiß, wie es geht", () => {
  assert.equal(kannNachdenken("hf.co/jemand/gemma-4-26B-A4B-it-GGUF:Q5_K_M"), true);
  assert.equal(kannNachdenken("gemma4:26b"), true);
  assert.equal(kannNachdenken("qwen3:30b"), false);
  assert.equal(kannNachdenken("mistral-small:24b"), false);
});
