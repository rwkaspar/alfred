// Ein KI-Dienst über eine Schnittstelle: Beide Sprachen gegen nachgestellte Server, mit den Eigenheiten, an denen echte Dienste scheitern.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { anfangSaeubern, antwortLesen, dienstChat, dienstModelle, letzteStoerung, strengesSchema, verbrauchAbholen, zuHause, type Art, type Dienst } from "./dienst.ts";

type Bild = { pfad: string; kopf: IncomingMessage["headers"]; koerper: any };
type Antwort = { status?: number; json?: unknown; sse?: unknown[]; kopf?: Record<string, string> };
/** Ein Dienst, der jede Frage aufhebt und antwortet, was die Probe vorgibt. */
async function mitDienst(art: Art, antworten: (b: Bild, nr: number) => Antwort, tun: (d: Dienst, fragen: Bild[]) => Promise<void>) {
  const fragen: Bild[] = [];
  const server = createServer(async (req, res) => {
    let t = "";
    for await (const s of req) t += s;
    const b = { pfad: req.url!, kopf: req.headers, koerper: t ? JSON.parse(t) : null };
    fragen.push(b);
    const a = antworten(b, fragen.length);
    res.writeHead(a.status ?? 200, { "content-type": a.sse ? "text/event-stream" : "application/json", ...a.kopf });
    if (a.sse) for (const e of a.sse) res.write(`${typeof e === "object" && e && "type" in e ? `event: ${(e as { type: string }).type}\n` : ""}data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`);
    res.end(a.sse ? undefined : JSON.stringify(a.json ?? {}));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}${art === "openai" ? "/v1" : ""}`;
  // Jede Probe hat ihren eigenen Modellnamen: Was Alfred über einen Dienst lernt, gilt sonst für die nächste mit
  try { await tun({ art, adresse, schluessel: "geheim-123", modell: `probe-${Math.random().toString(36).slice(2)}` }, fragen); } finally { server.close(); server.closeAllConnections(); }
}
const oa = (delta: unknown, ende: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason: ende }] });
const text = (t: string) => [oa({ role: "assistant", content: "" }), oa({ content: t }), oa({}, "stop"), { choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } }, "[DONE]"];
const zeilen = async (r: Response) => (await r.text()).split("\n").filter(Boolean).map((z) => JSON.parse(z));
const SCHEMA = { type: "object", properties: { wann: { type: "string" }, art: { type: "string", enum: ["Frist", "Termin"] }, dauer: { type: "integer", minimum: 5, maximum: 90 } }, required: ["art"] };
const NACHRICHTEN = [{ role: "system" as const, content: "Vorgabe" }, { role: "system" as const, content: "Angaben" }, { role: "user" as const, content: "Hallo" }];
const RUF = { type: "function" as const, function: { name: "wecker", description: "Weckt", parameters: { type: "object" as const, properties: { zeit: { type: "string" }, art: { type: "string" } }, required: ["art", "zeit"] } } };

test("OpenAI: Die Antwort kommt Stück für Stück wie von Ollama, mit Verbrauch", async () => {
  await mitDienst("openai", () => ({ sse: text("Guten Morgen.") }), async (d, fragen) => {
    verbrauchAbholen();
    const z = await zeilen(await dienstChat({ messages: NACHRICHTEN, stream: true, options: { temperature: 0.3, num_predict: 50 } }, undefined, d));
    assert.equal(z.map((x) => x.message.content).join(""), "Guten Morgen.");
    assert.equal(z.at(-1).done, true); assert.equal(z.at(-1).prompt_eval_count, 12); assert.equal(z.at(-1).eval_count, 3);
    const f = fragen[0];
    assert.equal(f.pfad, "/v1/chat/completions"); assert.equal(f.kopf.authorization, "Bearer geheim-123");
    assert.deepEqual(f.koerper.messages, [{ role: "system", content: "Vorgabe\n\nAngaben" }, { role: "user", content: "Hallo" }]);
    assert.equal(f.koerper.temperature, 0.3); assert.equal(f.koerper.max_tokens, 4050); assert.equal(f.koerper.reasoning_effort, "none");
    assert.deepEqual(verbrauchAbholen(), { gelesen: 12, geschrieben: 3, fragen: 1 });
  });
});

test("OpenAI: Was der Dienst ablehnt, lässt Alfred weg und merkt es sich", async () => {
  const nein = (message: string): Antwort => ({ status: 400, json: { error: { message } } });
  await mitDienst("openai", ({ koerper: k }) => {
    if ("max_tokens" in k) return nein("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.");
    if ("temperature" in k) return nein("Unsupported value: 'temperature' does not support 0.1 with this model.");
    if (k.reasoning_effort === "none") return nein("Unsupported value: 'reasoning_effort' does not support 'none' with this model. Supported values are: 'minimal'.");
    if (k.response_format?.type === "json_schema") return nein("This response_format type is unavailable now");
    return { sse: text('{"art":"Frist"}') };
  }, async (d, fragen) => {
    const frage = async () => JSON.parse((await zeilen(await dienstChat({ messages: NACHRICHTEN, stream: false, format: SCHEMA, options: { temperature: 0.1, num_predict: 60 } }, undefined, d)))[0].message.content);
    assert.deepEqual(await frage(), { art: "Frist" });
    assert.equal(fragen.length, 6);   // vier Eigenheiten, die Form in zwei Schritten
    const letzte = fragen.at(-1)!.koerper;
    assert.equal(letzte.reasoning_effort, "minimal"); assert.deepEqual(letzte.response_format, { type: "json_object" }); assert.match(letzte.messages[0].content, /Antworte nur mit einem JSON-Objekt/);
    await frage();
    assert.equal(fragen.length, 7, "beim zweiten Mal gleich richtig");
  });
});

test("OpenAI: weniger Luft, wo der Dienst nur kurze Antworten erlaubt oder das Gespräch zu lang wird", async () => {
  await mitDienst("openai", ({ koerper: k }) => (k.max_tokens > 4000 ? { status: 400, json: { error: { message: "max_tokens is too large: 4060. This model supports at most 4000 completion tokens." } } } : { sse: text("Ja.") }), async (d, fragen) => {
    await dienstChat({ messages: NACHRICHTEN, options: { num_predict: 60 } }, undefined, d);
    assert.deepEqual(fragen.map((f) => f.koerper.max_tokens), [4060, 60]);
  });
  await mitDienst("openai", () => ({ status: 400, json: { error: { message: "This model's maximum context length is 8192 tokens. However, you requested 9000 tokens." } } }), async (d, fragen) => {
    assert.equal((await dienstChat({ messages: NACHRICHTEN, options: { num_predict: 60 } }, undefined, d)).status, 400);
    assert.equal(fragen.length, 2, "einmal ohne Luft, dann ist Schluss");
  });
});

test("OpenAI: Werkzeugaufrufe in Stücken, auch ohne Nummer oder alle mit derselben", async () => {
  const stuecke: unknown[][] = [
    [oa({ tool_calls: [{ index: 0, id: "x1", function: { name: "wecker", arguments: '{"art":' } }] }), oa({ tool_calls: [{ index: 0, function: { arguments: '"täglich","zeit":"7:00"}' } }] }), oa({ tool_calls: [{ index: 1, id: "x2", function: { name: "wecker", arguments: "{}" } }] })],
    [oa({ tool_calls: [{ id: "x1", function: { name: "wecker", arguments: '{"art":"täglich","zeit":"7:00"}' } }, { id: "x2", function: { name: "wecker", arguments: "" } }] })],
    [oa({ tool_calls: [{ index: 0, id: "x1", function: { name: "wecker", arguments: '{"art":"täglich","zeit":"7:00"}' } }] }), oa({ tool_calls: [{ index: 0, id: "x2", function: { name: "wecker", arguments: "{}" } }] })],
  ];
  for (const s of stuecke) await mitDienst("openai", () => ({ sse: [...s, oa({}, "tool_calls"), "[DONE]"] }), async (d, fragen) => {
    const z = await zeilen(await dienstChat({ messages: NACHRICHTEN, stream: true, tools: [RUF] }, undefined, d));
    const rufe = z.flatMap((x) => x.message.tool_calls ?? []);
    assert.deepEqual(rufe.map((r) => r.function), [{ name: "wecker", arguments: { art: "täglich", zeit: "7:00" } }, { name: "wecker", arguments: {} }]);
    assert.deepEqual(Object.keys(fragen[0].koerper.tools[0].function.parameters.properties), ["art", "zeit"]);
  });
});

test("OpenAI: Ergebnisse gehen mit passender Kennung und der Unterschrift des Dienstes zurück", async () => {
  const unterschrift = { google: { thought_signature: "abc" } };
  await mitDienst("openai", (_, nr) => ({ sse: nr === 1 ? [oa({ tool_calls: [{ index: 0, id: "x1", extra_content: unterschrift, function: { name: "wecker", arguments: "{}" } }] }, "tool_calls"), "[DONE]"] : text("Steht.") }), async (d, fragen) => {
    const rufe = (await zeilen(await dienstChat({ messages: NACHRICHTEN, stream: true, tools: [RUF] }, undefined, d))).flatMap((x) => x.message.tool_calls ?? []);
    await dienstChat({ messages: [...NACHRICHTEN, { role: "assistant", content: "", tool_calls: [...rufe, ...rufe] }, { role: "tool", content: "gestellt", tool_name: "wecker" }, { role: "user", content: "Danke" }], tools: [RUF] }, undefined, d);
    const m = fragen[1].koerper.messages;
    assert.deepEqual(m[2].tool_calls[0].extra_content, unterschrift);
    assert.equal(m[2].tool_calls[0].id, m[3].tool_call_id); assert.match(m[3].tool_call_id, /^[a-z0-9]{9}$/); assert.equal(m[3].content, "gestellt");
    assert.equal(m[4].tool_call_id, m[2].tool_calls[1].id, "auch ein Aufruf ohne Ergebnis bekommt eine Antwort"); assert.equal(m[5].role, "user");
  });
});

test("OpenAI: Überlastung abwarten, bei falschem Schlüssel gleich melden und ihn nirgends nennen", async () => {
  await mitDienst("openai", (_, nr) => (nr === 1 ? { status: 429, kopf: { "retry-after": "0.05" }, json: { error: { message: "Rate limit" } } } : { sse: text("Da.") }), async (d, fragen) => {
    assert.equal((await dienstChat({ messages: NACHRICHTEN }, undefined, d)).ok, true); assert.equal(fragen.length, 2);
    assert.equal(letzteStoerung(), null);
  });
  await mitDienst("openai", () => ({ status: 401, json: { error: { message: "Incorrect API key provided: geheim-123 (sk-proj-abcdefgh)" } } }), async (d, fragen) => {
    const r = await dienstChat({ messages: NACHRICHTEN }, undefined, d);
    assert.equal(r.status, 401); assert.equal(fragen.length, 1);
    assert.doesNotMatch(await r.text(), /geheim-123|abcdefgh/); assert.equal(letzteStoerung()?.status, 401);
  });
});

test("OpenAI: Wer abbricht, beendet auch die Anfrage beim Dienst", async () => {
  let zu = false;
  const server = createServer((req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(`data: ${JSON.stringify(oa({ content: "Eins." }))}\n\n`); res.on("close", () => { zu = true; }); req.resume(); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await dienstChat({ messages: NACHRICHTEN, stream: true }, undefined, { art: "openai", adresse: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, schluessel: "", modell: "x" });
    for await (const _ of r.body as unknown as AsyncIterable<Uint8Array>) break;
    for (let i = 0; i < 50 && !zu; i++) await new Promise((g) => setTimeout(g, 20));
    assert.equal(zu, true);
  } finally { server.close(); server.closeAllConnections(); }
});

const an = (bloecke: unknown[][], ende = "end_turn") => [{ type: "message_start", message: { usage: { input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 1 } } }, { type: "ping" },
  ...bloecke.flat(), { type: "message_delta", delta: { stop_reason: ende }, usage: { output_tokens: 9 } }, { type: "message_stop" }];
const block = (index: number, content_block: unknown, ...deltas: unknown[]) => [{ type: "content_block_start", index, content_block }, ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })), { type: "content_block_stop", index }];

test("Anthropic: Gespräch mit Werkzeug, Gedachtes geht unverändert zurück", async () => {
  await mitDienst("anthropic", (_, nr) => ({ sse: nr === 1 ? an([
    block(0, { type: "thinking", thinking: "", signature: "" }, { type: "thinking_delta", thinking: "Hm" }, { type: "signature_delta", signature: "sig" }),
    block(1, { type: "text", text: "" }, { type: "text_delta", text: "Moment. " }),
    block(2, { type: "tool_use", id: "toolu_1", name: "wecker", input: {} }, { type: "input_json_delta", partial_json: '{"zeit":' }, { type: "input_json_delta", partial_json: '"7:00"}' }),
  ], "tool_use") : an([block(0, { type: "text", text: "" }, { type: "text_delta", text: "Steht." })]) }), async (d, fragen) => {
    const z = await zeilen(await dienstChat({ messages: NACHRICHTEN, stream: true, tools: [RUF], options: { temperature: 0.3, num_predict: 50 } }, undefined, d));
    const rufe = z.flatMap((x) => x.message.tool_calls ?? []);
    assert.equal(z.map((x) => x.message.content).join(""), "Moment. "); assert.deepEqual(rufe[0].function, { name: "wecker", arguments: { zeit: "7:00" } });
    assert.equal(z.at(-1).prompt_eval_count, 105); assert.equal(z.at(-1).eval_count, 9);
    const f = fragen[0];
    assert.equal(f.pfad, "/v1/messages"); assert.equal(f.kopf["x-api-key"], "geheim-123"); assert.ok(f.kopf["anthropic-version"]);
    assert.equal("temperature" in f.koerper, false); assert.deepEqual(f.koerper.system.map((s: { text: string }) => s.text), ["Vorgabe", "Angaben"]);
    assert.ok(f.koerper.system[0].cache_control); assert.equal(f.koerper.tools[0].input_schema.type, "object");
    await dienstChat({ messages: [...NACHRICHTEN, { role: "assistant", content: "Moment. ", tool_calls: rufe }, { role: "tool", content: "gestellt", tool_name: "wecker" }], tools: [RUF] }, undefined, d);
    const m = fragen[1].koerper.messages;
    assert.deepEqual(m[1].content[0], { type: "thinking", thinking: "Hm", signature: "sig" }); assert.deepEqual(m[1].content[2].input, { zeit: "7:00" });
    assert.deepEqual(m[2], { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "gestellt" }] });
  });
});

test("Anthropic: Nachdenken abschalten, so weit das Modell es zulässt, und eine zu verwickelte Form nur erbitten", async () => {
  await mitDienst("anthropic", ({ koerper: k }) => {
    if (k.thinking) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: `thinking.type: "${k.thinking.type}" is not supported on this model` } } };
    if (k.output_config?.format) return { status: 400, json: { type: "error", error: { type: "invalid_request_error", message: "Schema is too complex for compilation." } } };
    return { sse: an([block(0, { type: "text", text: "" }, { type: "text_delta", text: 'Gern:\n```json\n{"art":"frist","wann":null,"dauer":30}\n```' })]) };
  }, async (d, fragen) => {
    const r = (await zeilen(await dienstChat({ messages: NACHRICHTEN, format: SCHEMA }, undefined, d)))[0];
    assert.deepEqual(JSON.parse(antwortLesen(r.message.content, SCHEMA)), { art: "Frist", dauer: 30 });
    assert.deepEqual(fragen.map((f) => [f.koerper.thinking?.type, f.koerper.output_config?.effort, !!f.koerper.output_config?.format]), [["disabled", undefined, true], ["between_tools", undefined, true], [undefined, "low", true], [undefined, "low", false]]);
  });
});

test("Ein Fehler mitten in der Antwort kommt an", async () => {
  await mitDienst("anthropic", () => ({ sse: [{ type: "message_start", message: {} }, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }] }), async (d) => {
    await assert.rejects(async () => { await (await dienstChat({ messages: NACHRICHTEN, stream: true }, undefined, d)).text(); }, /Overloaded/);
  });
});

test("Die Form: alles Pflicht, im Alphabet, Grenzen in Worten, Leeres fällt wieder weg", () => {
  const s = strengesSchema(SCHEMA) as any;
  assert.deepEqual(Object.keys(s.properties), ["art", "dauer", "wann"]); assert.deepEqual(s.required, ["art", "dauer", "wann"]); assert.equal(s.additionalProperties, false);
  assert.deepEqual(s.properties.dauer, { anyOf: [{ type: "integer", description: "(mindestens 5, höchstens 90)" }, { type: "null" }] });
  assert.equal(antwortLesen('{"art":"Termin","dauer":null}', SCHEMA), '{"art":"Termin"}'); assert.equal(antwortLesen("nichts", SCHEMA), "nichts");
});

test("Gedachtes und Rahmen vor der Antwort fallen weg, auch zerstückelt", () => {
  const lesen = (stuecke: string[], form = false) => { const f = anfangSaeubern(form); return stuecke.map(f).join(""); };
  assert.equal(lesen(["<th", "ink>Erst über", "legen</thi", "nk>\n\nGuten", " Tag"]), "Guten Tag"); assert.equal(lesen(["Gu", "ten Tag <think>"]), "Guten Tag <think>");
  assert.equal(lesen(["```json", "\n{", '"a":1}'], true), '{"a":1}'); assert.equal(lesen(["<", "3 Grüße"]), "<3 Grüße");
});

test("Was im eigenen Netz steht, braucht keinen Hinweis", () => {
  for (const a of ["http://192.168.1.20:1234/v1", "http://localhost:8080", "http://rechner:1234/v1", "http://ki.fritz.box", "http://100.64.0.9:80", "http://[fd12::1]:80"]) assert.equal(zuHause(a), true, a);
  for (const a of ["https://api.openai.com/v1", "https://api.anthropic.com", "http://100.12.1.2", "http://172.40.0.1", "https://192.168.1.20.example.com", "unsinn"]) assert.equal(zuHause(a), false, a);
});

test("Die Liste der Modelle, ohne die, die nicht denken können", async () => {
  await mitDienst("openai", (b) => (b.pfad === "/v1/models" ? { json: { data: [{ id: "gross-2" }, { id: "text-embedding-3" }, { id: "models/klein-1" }, { id: "whisper-1" }] } } : { status: 404 }), async (d) => {
    assert.deepEqual(await dienstModelle(d), ["gross-2", "klein-1"]);
  });
});
