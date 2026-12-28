import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { behalten, eintraegeAus, googleZugangAus } from "./mcp.ts";

test("Einträge aus verschachtelten Listen: die Mails aus jeder Unterhaltung", () => {
  const antwort = { threads: [{ id: "t1", messages: [{ id: "a" }, { id: "b" }] }, { id: "t2", messages: [{ id: "c" }] }, { id: "t3" }] };
  assert.deepEqual(eintraegeAus(antwort, "threads[].messages"), [{ id: "a" }, { id: "b" }, { id: "c" }]);
  assert.deepEqual(eintraegeAus(antwort, "threads"), antwort.threads, "ohne [] wie bisher");
  assert.equal(eintraegeAus(antwort, undefined), antwort);
  assert.deepEqual(eintraegeAus({ threads: [] }, "threads[].messages"), []);
  assert.equal(eintraegeAus({}, "threads[].messages"), undefined, "fehlt die Liste, bleibt es keine Liste (der Abgleich bricht dann ab)");
});

test("Weglassen: eigene gesendete Mails und Entwürfe, bei Listen und bei Text", () => {
  const weg = { labelIds: ["SENT", "DRAFT"] };
  assert.equal(behalten({ labelIds: ["INBOX", "UNREAD"] }, weg), true);
  assert.equal(behalten({ labelIds: ["SENT"] }, weg), false);
  assert.equal(behalten({ labelIds: ["INBOX", "DRAFT"] }, weg), false);
  assert.equal(behalten({}, weg), true);
  assert.equal(behalten({ art: "werbung" }, { art: ["werbung"] }), false);
  assert.equal(behalten({ labelIds: ["SENT"] }, undefined), true);
});

test("Google-Zugang: einmal holen, wiederverwenden, vor Ablauf neu holen", async () => {
  const pfad = join(mkdtempSync(join(tmpdir(), "alfred-")), "tokens.json");
  writeFileSync(pfad, JSON.stringify({ type: "authorized_user", client_id: "id-beispiel", client_secret: "geheim-beispiel", refresh_token: "dauer-beispiel" }));
  let n = 0, gueltig = 3600;
  const f = mock.method(globalThis, "fetch", async (_u: unknown, init?: RequestInit) => {
    n++;
    const koerper = new URLSearchParams(String(init?.body));
    assert.equal(koerper.get("grant_type"), "refresh_token");
    assert.equal(koerper.get("refresh_token"), "dauer-beispiel");
    return new Response(JSON.stringify({ access_token: `zugang-${n}`, expires_in: gueltig }));
  });
  try {
    assert.equal(await googleZugangAus(pfad), "zugang-1");
    assert.equal(await googleZugangAus(pfad), "zugang-1", "noch gültig: kein neuer Abruf");
    assert.equal(n, 1);
    gueltig = 60;   // läuft in einer Minute ab: wird beim nächsten Mal nicht mehr genommen
    const pfad2 = pfad.replace("tokens.json", "andere.json");
    writeFileSync(pfad2, JSON.stringify({ client_id: "id-beispiel", client_secret: "x", refresh_token: "dauer-beispiel" }));
    assert.equal(await googleZugangAus(pfad2), "zugang-2");
    assert.equal(await googleZugangAus(pfad2), "zugang-3", "kurz vor Ablauf: neu geholt");
    await assert.rejects(googleZugangAus(join(tmpdir(), "gibt-es-nicht.json")), /Anmeldung fehlt/);
  } finally { f.mock.restore(); }
});

test("Zwei Aufrufe zugleich starten den Server nur einmal, und danach ist er beendet (23.12.: Speicher voll)", async () => {
  const ordner = mkdtempSync(join(tmpdir(), "alfred-mcp-")), protokoll = join(ordner, "starts.txt");
  const server = join(import.meta.dirname, "probe-server.mjs");
  writeFileSync(join(ordner, "alfred.json"), JSON.stringify({ mcpServers: { probe: { command: process.execPath, args: [server, protokoll] } }, quellen: [] }));
  // Eigener Prozess: Die Konfiguration wird nur einmal gelesen
  const skript = `import { aufrufen, mcpSchliessen } from ${JSON.stringify(join(import.meta.dirname, "mcp.ts"))};
    const r = await Promise.all([1, 2, 3].map((n) => aufrufen("probe", "echo", { n })));
    await mcpSchliessen(); const nochmal = await aufrufen("probe", "echo", { n: 4 }); await mcpSchliessen();
    console.log("ERGEBNIS " + JSON.stringify([...r, nochmal])); process.exit(0);`;
  const aus = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", skript],
    { env: { ...process.env, ALFRED_KONFIG: join(ordner, "alfred.json") }, encoding: "utf8", timeout: 30_000 });
  assert.deepEqual(JSON.parse(aus.split("ERGEBNIS ")[1]), [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }]);
  const pids = readFileSync(protokoll, "utf8").trim().split("\n").map(Number);
  assert.equal(pids.length, 2, "einmal für die drei zugleich, einmal nach dem Schließen");
  await new Promise((r) => setTimeout(r, 300));
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), "der Server läuft nicht weiter");
});
