// Die KI bei der Einrichtung. Der Rechner ist ein nachgestelltes Ollama.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
process.env.ALFRED_ENV = `${mkdtempSync("/tmp/alfred-ki-")}/env`;
const { adresseLesen, holen, lage, pruefen, setzen, zurWahl } = await import("./ki.ts");

test("KI: die Adresse so, wie Leute sie schreiben", () => {
  assert.equal(adresseLesen("192.168.1.20"), "http://192.168.1.20:11434");
  assert.equal(adresseLesen(" http://rechner:8080/ "), "http://rechner:8080");
  assert.equal(adresseLesen("https://ki.beispiel.de"), "https://ki.beispiel.de");
  for (const falsch of ["", "nicht so", "http://"]) assert.throws(() => adresseLesen(falsch));
});
test("KI: das empfohlene Modell vorn, keine Vektor- oder Zwergmodelle", () => {
  const w = zurWahl([{ name: "bge-m3:latest", groesse: 1.2e9 }, { name: "gemma4:e4b", groesse: 6.6e9 }, { name: "gemma3:1b", groesse: 8e8 }, { name: "anderes:31b", groesse: 19e9 }, { name: "gemma4:26b", groesse: 17e9 }]);
  assert.deepEqual(w.map((m) => m.name), ["gemma4:26b", "anderes:31b", "gemma4:e4b"]);
  assert.equal(w[2].klein, true);
});
test("KI: prüfen, ausprobieren, Vektoren holen, speichern, neu starten", async () => {
  let vektoren = false, antwort = "Dienstag.", gefragt = {} as { stream?: boolean; options?: { num_ctx?: number } };
  const s = createServer(async (req, res) => {
    let t = ""; for await (const x of req) t += x;
    if (req.url === "/api/tags") return void res.end(JSON.stringify({ models: [{ name: "gemma4:26b", size: 17e9 }, ...(vektoren ? [{ name: "bge-m3:latest", size: 1e9 }] : [])] }));
    if (req.url === "/api/ps") return void res.end(JSON.stringify({ models: [{ name: "gemma4:26b", context_length: 65536 }] }));
    if (req.url === "/api/chat") { gefragt = JSON.parse(t); return void res.end(JSON.stringify({ message: { content: antwort } }) + "\n"); }
    if (req.url === "/api/pull") { assert.equal(JSON.parse(t).model, "bge-m3"); res.write('{"digest":"a","total":10,"completed":5}\n'); vektoren = true; return void res.end('{"status":"success"}\n'); }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const adresse = `127.0.0.1:${(s.address() as { port: number }).port}`;
  assert.equal((await pruefen(adresse)).vektoren, false);
  antwort = "???";
  await assert.rejects(setzen({ adresse, modell: "gemma4:26b" }), /nicht brauchbar/);
  await assert.rejects(setzen({ adresse, modell: "fehlt:1b" }), /liegt dort nicht/);
  antwort = "Dienstag.";
  await new Promise<void>((fertig, nein) => { setzen({ adresse, modell: "gemma4:26b" }, fertig).catch(nein); });
  assert.equal(gefragt.stream, true); assert.equal(gefragt.options?.num_ctx, 65536, "mit dem Kontext, mit dem es schon geladen ist");
  const datei = readFileSync(process.env.ALFRED_ENV!, "utf8");
  assert.match(datei, new RegExp(`OLLAMA_DENKER=http://${adresse}`)); assert.match(datei, /OLLAMA_VEKTOR=http/); assert.match(datei, /DENKER_MODELL=gemma4:26b/);
  assert.equal((await lage()).erreichbar, true);
  await assert.rejects(holen("127.0.0.1:1"), /antwortet niemand/);
  s.close();
});
