// Alfred denkt sonst mit einem Modell zu Hause (Ollama). Wer möchte, trägt stattdessen einen Dienst mit Schnittstelle ein: einen KI-Dienst im
// Internet oder einen anderen Server im eigenen Netz (LM Studio, vLLM, llama.cpp). Das ist die Entscheidung des Menschen, die Einrichtung sagt
// vorher, was dann hinausgeht.
//
// Der Rest von Alfred merkt davon nichts: `dienstChat` nimmt eine Anfrage, wie sie an Ollama ginge, übersetzt sie und gibt eine Antwort zurück,
// wie Ollama sie schriebe (eine Zeile JSON je Stück). Zwei Sprachen genügen: die von OpenAI, die fast alle Dienste verstehen, und die von
// Anthropic.
//
// Was ein Dienst nicht kennt, lehnt er ab, und jeder kennt etwas anderes nicht. Statt einer Liste je Anbieter lernt Alfred aus der Ablehnung:
// Er lässt die beanstandete Angabe weg, fragt noch einmal und merkt es sich, solange er läuft.
import { env, log } from "./grundlagen.ts";
import type { Aufruf, Nachricht, Werkzeug } from "./denker.ts";

export type Art = "openai" | "anthropic";
export type Dienst = { art: Art; adresse: string; schluessel: string; modell: string };

/** Der eingetragene Dienst, oder null: Dann denkt Alfred mit Ollama. */
export function dienst(): Dienst | null {
  const art = env("DENKER_ART").trim(), adresse = env("DENKER_ADRESSE").trim().replace(/\/+$/, "");
  if ((art !== "openai" && art !== "anthropic") || !adresse) return null;
  return { art, adresse, schluessel: env("DENKER_SCHLUESSEL").trim(), modell: env("DENKER_MODELL") };
}

/** Steht dieser Server im eigenen Netz? Dann verlässt nichts das Haus. Im Zweifel nein: Lieber einmal zu viel gewarnt. */
export function zuHause(adresse: string): boolean {
  let h: string;
  try { h = new URL(adresse).hostname.toLowerCase().replace(/^\[|\]$/g, ""); } catch { return false; }
  if (h === "localhost" || h === "::1" || h === "host.docker.internal" || /^f[cd][0-9a-f]{2}:/.test(h)) return true;
  if (/^(127|10)\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(h)) return true;   // Tailscale
  return /\.(local|lan|home|internal|home\.arpa|fritz\.box|ts\.net)$/.test(h) || /^[a-z0-9-]+$/.test(h);
}

// ── Was ein Dienst nicht kennt ──────────────────────────────────────────────

/** Manche Modelle denken erst nach, und das zählt bei der Länge mit. Ohne Luft käme die Antwort leer an. Bezahlt wird nur, was entsteht. */
const LUFT = 4000;
/** `denken`: was gegen das Nachdenken noch zu versuchen ist, das Erste gilt. `form`: wie die Antwort zu JSON wird, von streng bis nur gebeten. */
type Eigenheiten = { temperatur: boolean; luft: number; laenge: "max_tokens" | "max_completion_tokens"; denken: string[]; form: string[]; verbrauch: boolean };
const anfangs = (art: Art): Eigenheiten => ({
  temperatur: art === "openai", luft: LUFT, laenge: "max_tokens", verbrauch: true,
  denken: art === "openai" ? ["none", "minimal", "low", ""] : ["disabled", "between_tools", "low", ""],
  form: art === "openai" ? ["streng", "schema", "objekt", "bitte"] : ["streng", "bitte"],
});
const gelernt = new Map<string, Eigenheiten>();
const schluesselZu = (d: Dienst) => `${d.art} ${d.adresse} ${d.modell}`;

/** Zu viel Text auf einmal liegt nicht an einer Angabe. */
const zuVielText = (text: string) => /context.{0,20}(length|window)|too long|too many tokens|request_too_large|maximum context/i.test(text);
/** Aus der Ablehnung lernen: Welche Angabe war es? Gibt die nächste Fassung zurück, oder null, wenn es nichts mehr zu ändern gibt. */
export function anpassen(e: Eigenheiten, text: string, mitForm: boolean): Eigenheiten | null {
  if (zuVielText(text)) return null;
  const weiter = (l: string[]) => (l.length > 1 ? l.slice(1) : null);
  if (/too large|at most|less than|exceed|maximum|>/i.test(text) && /max_(completion_|output_)?tokens|output tokens/i.test(text) && e.luft) return { ...e, luft: 0 };
  if (/temperature/i.test(text) && e.temperatur) return { ...e, temperatur: false };
  if (/max_completion_tokens/i.test(text) && e.laenge === "max_tokens") return { ...e, laenge: "max_completion_tokens" };
  if (/max_completion_tokens/i.test(text) && e.laenge === "max_completion_tokens") return { ...e, laenge: "max_tokens" };
  if (/stream_options|include_usage/i.test(text) && e.verbrauch) return { ...e, verbrauch: false };
  if (/reasoning|effort|thinking/i.test(text) && weiter(e.denken)) return { ...e, denken: weiter(e.denken)! };
  if (mitForm && weiter(e.form) && /response_format|json|schema|strict|grammar|output_config|format/i.test(text)) return { ...e, form: weiter(e.form)! };
  // Der Dienst sagt nicht, woran es liegt: der Reihe nach das weglassen, was am ehesten fehlt
  if (mitForm && weiter(e.form)) return { ...e, form: weiter(e.form)! };
  if (weiter(e.denken)) return { ...e, denken: [""] };
  if (e.verbrauch && e.temperatur) return { ...e, verbrauch: false, temperatur: false };
  return null;
}

// ── Die Antwortform (Schema) ────────────────────────────────────────────────

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[]; description?: string; [k: string]: unknown };
/** Dienste sind bei der Form strenger als Ollama: Jedes Feld ist Pflicht, zusätzliche gibt es nicht, und Grenzen (höchstens 3) kennen nicht
 * alle. Freiwillige Felder dürfen deshalb leer (null) sein, Grenzen stehen in der Beschreibung. Die Felder kommen im Alphabet, wie bei Ollama:
 * Alfreds Fragen verlassen sich darauf, dass das Nachdenken vor dem Urteil steht. */
export function strengesSchema(s: Schema): Schema {
  const { minimum, maximum, minItems, maxItems, minLength, maxLength, ...rest } = s;
  const grenzen = [minimum !== undefined && `mindestens ${minimum}`, maximum !== undefined && `höchstens ${maximum}`,
    minItems !== undefined && `mindestens ${minItems} Einträge`, maxItems !== undefined && `höchstens ${maxItems} Einträge`,
    minLength !== undefined && `mindestens ${minLength} Zeichen`, maxLength !== undefined && `höchstens ${maxLength} Zeichen`].filter(Boolean).join(", ");
  const aus: Schema = { ...rest, ...(grenzen ? { description: [rest.description, `(${grenzen})`].filter(Boolean).join(" ") } : {}) };
  if (s.items) aus.items = strengesSchema(s.items);
  if (s.properties) {
    const pflicht = new Set(s.required ?? []), namen = Object.keys(s.properties).sort();
    aus.properties = Object.fromEntries(namen.map((n) => {
      const f = strengesSchema(s.properties![n]);
      return [n, pflicht.has(n) ? f : { anyOf: [f, { type: "null" }] }];
    }));
    aus.required = namen;
    aus.additionalProperties = false;
  }
  return aus;
}

/** Was in einem freiwilligen Feld leer (null) steht, war nicht gemeint: weglassen, wie Ollama es täte. Und bei einer Auswahl zählt die
 * Schreibweise aus der Liste, manche Dienste nehmen es mit groß und klein nicht genau. */
function ohneLeere(wert: unknown, s: Schema | undefined): unknown {
  if (Array.isArray(wert)) return wert.map((w) => ohneLeere(w, s?.items));
  if (typeof wert === "string" && s?.enum && !s.enum.includes(wert)) return s.enum.find((x) => String(x).toLowerCase() === wert.trim().toLowerCase()) ?? wert;
  if (!wert || typeof wert !== "object" || !s?.properties) return wert;
  const pflicht = new Set(s.required ?? []);
  return Object.fromEntries(Object.entries(wert).filter(([k, v]) => v !== null || pflicht.has(k)).map(([k, v]) => [k, ohneLeere(v, s.properties![k])]));
}
/** Die fertige Antwort als reines JSON, auch wenn das Modell etwas davor oder dahinter geschrieben hat. Lässt es sich nicht lesen, bleibt sie, wie sie ist. */
export function antwortLesen(text: string, schema: object): string {
  const von = text.indexOf("{"), bis = text.lastIndexOf("}");
  if (von < 0 || bis < von) return text;
  try { return JSON.stringify(ohneLeere(JSON.parse(text.slice(von, bis + 1)), schema as Schema)); } catch { return text; }
}

// ── Die Anfrage übersetzen ──────────────────────────────────────────────────

/** Eine Anfrage, wie sie an Ollama ginge (nur, was Alfred benutzt). */
export type Anfrage = { messages: Nachricht[]; stream?: boolean; format?: object; options?: { temperature?: number; num_predict?: number; num_ctx?: number }; tools?: Werkzeug[] };
/** Was der Dienst zu einem Werkzeugaufruf mitgeschickt hat und beim nächsten Mal unverändert zurückhaben will (Unterschriften, Gedachtes). */
type MitBeilage = Aufruf & { beilage?: { extra?: unknown; bloecke?: Record<string, unknown>[] } };

/** Kennungen für Werkzeugaufrufe: Ollama hat keine, die Dienste verlangen sie. Neun Zeichen aus Buchstaben und Ziffern nehmen alle. */
const kennung = (nachricht: number, aufruf: number) => `a${String(nachricht).padStart(5, "0")}${String(aufruf).padStart(3, "0")}`;
const FORM_BITTE = (schema: object) => `\n\nAntworte nur mit einem JSON-Objekt in genau dieser Form, ohne Text davor oder danach:\n${JSON.stringify(schema)}`;
/** Die Felder der Werkzeuge im Alphabet, wie bei Ollama: Was die Art festlegt, steht dort vorn. */
const sortiert = (p: Werkzeug["function"]["parameters"]) => ({ ...p, properties: Object.fromEntries(Object.entries(p.properties).sort(([a], [b]) => (a < b ? -1 : 1))) });
/** Die Vorgaben am Anfang, in einem Stück: Manche Modelle nehmen nur eine. */
const vorgaben = (n: Nachricht[]) => { const i = n.findIndex((x) => x.role !== "system"); return i < 0 ? n.length : i; };

export function fuerOpenai(a: Anfrage, d: Dienst, e: Eigenheiten): Record<string, unknown> {
  const n = vorgaben(a.messages), form = a.format ? e.form[0] : "";
  const system = a.messages.slice(0, n).map((x) => x.content).join("\n\n") + (form === "objekt" || form === "bitte" ? FORM_BITTE(strengesSchema(a.format as Schema)) : "");
  const messages: Record<string, unknown>[] = system.trim() ? [{ role: "system", content: system }] : [];
  let wartend: string[] = [];
  // Jeder Aufruf braucht eine Antwort, sonst lehnt der Dienst das ganze Gespräch ab
  const offene = () => { for (const id of wartend) messages.push({ role: "tool", tool_call_id: id, content: "(ohne Ergebnis)" }); wartend = []; };
  a.messages.slice(n).forEach((x, i) => {
    if (x.role === "tool") { const id = wartend.shift(); if (id) messages.push({ role: "tool", tool_call_id: id, content: x.content }); return; }
    offene();
    if (!x.tool_calls?.length) { messages.push({ role: x.role, content: x.content }); return; }
    const rufe = x.tool_calls as MitBeilage[];
    wartend = rufe.map((_, j) => kennung(i, j));
    messages.push({ role: "assistant", content: x.content || null, tool_calls: rufe.map((r, j) => ({ id: wartend[j], type: "function",
      function: { name: r.function.name, arguments: JSON.stringify(r.function.arguments ?? {}) }, ...(r.beilage?.extra ? { extra_content: r.beilage.extra } : {}) })) });
  });
  offene();
  return {
    model: d.modell, messages, stream: true, [e.laenge]: (a.options?.num_predict ?? 400) + e.luft,
    ...(e.verbrauch ? { stream_options: { include_usage: true } } : {}),
    ...(e.temperatur && a.options?.temperature !== undefined ? { temperature: a.options.temperature } : {}),
    ...(e.denken[0] ? { reasoning_effort: e.denken[0] } : {}),
    ...(form === "streng" || form === "schema" ? { response_format: { type: "json_schema", json_schema: { name: "antwort", strict: form === "streng", schema: strengesSchema(a.format as Schema) } } } : {}),
    ...(form === "objekt" ? { response_format: { type: "json_object" } } : {}),
    ...(a.tools?.length ? { tools: a.tools.map((w) => ({ type: "function", function: { ...w.function, parameters: sortiert(w.function.parameters) } })) } : {}),
  };
}

export function fuerAnthropic(a: Anfrage, d: Dienst, e: Eigenheiten): Record<string, unknown> {
  const n = vorgaben(a.messages), form = a.format ? e.form[0] : "", schema = a.format ? strengesSchema(a.format as Schema) : null;
  // Die feste Vorgabe steht vorn und ändert sich nie: Der Dienst merkt sie sich, das kostet beim nächsten Mal nur einen Bruchteil. Kommt
  // danach noch mehr als die Uhrzeit, lohnt sich auch das
  const system = a.messages.slice(0, n).filter((x) => x.content.trim())
    .map((x, i, alle) => ({ type: "text", text: x.content, ...(i === 0 || i === alle.length - 2 ? { cache_control: { type: "ephemeral" } } : {}) }) as Record<string, unknown>);
  if (form === "bitte") system.push({ type: "text", text: FORM_BITTE(schema!).trim() });
  type Block = Record<string, unknown>;
  const messages: { role: "user" | "assistant"; content: Block[] }[] = [];
  const dazu = (role: "user" | "assistant", bloecke: Block[]) => {
    if (!bloecke.length) return;
    const letzte = messages.at(-1);
    if (letzte?.role === role) letzte.content.push(...bloecke); else messages.push({ role, content: bloecke });
  };
  const text = (t: string): Block[] => (t.trim() ? [{ type: "text", text: t }] : []);
  let wartend: string[] = [];
  const offene = () => { dazu("user", wartend.map((id) => ({ type: "tool_result", tool_use_id: id, content: "(ohne Ergebnis)" }))); wartend = []; };
  a.messages.slice(n).forEach((x, i) => {
    if (x.role === "tool") { const id = wartend.shift(); if (id) dazu("user", [{ type: "tool_result", tool_use_id: id, content: x.content || "(leer)" }]); return; }
    offene();
    if (x.role !== "assistant") { dazu("user", text(x.content)); return; }
    const rufe = (x.tool_calls ?? []) as MitBeilage[], roh = rufe[0]?.beilage?.bloecke;
    if (roh) { wartend = roh.filter((b) => b.type === "tool_use").map((b) => String(b.id)); dazu("assistant", roh); return; }
    wartend = rufe.map((_, j) => kennung(i, j));
    dazu("assistant", [...text(x.content), ...rufe.map((r, j) => ({ type: "tool_use", id: wartend[j], name: r.function.name, input: r.function.arguments ?? {} }))]);
  });
  offene();
  if (messages[0]?.role !== "user") messages.unshift({ role: "user", content: [{ type: "text", text: "(Anfang)" }] });
  const denken = e.denken[0];
  const ausgabe = { ...(form === "streng" ? { format: { type: "json_schema", schema } } : {}), ...(denken === "low" ? { effort: "low" } : {}) };
  return {
    model: d.modell, max_tokens: (a.options?.num_predict ?? 400) + e.luft, stream: true, ...(system.length ? { system } : {}), messages,
    ...(denken === "disabled" || denken === "between_tools" ? { thinking: { type: denken } } : {}),
    ...(Object.keys(ausgabe).length ? { output_config: ausgabe } : {}),
    // Mit Werkzeugen geht dasselbe Gespräch gleich noch einmal hin, um das Ergebnis länger: Dann lohnt es sich, auch das merken zu lassen
    ...(a.tools?.length ? { tools: a.tools.map((w) => ({ name: w.function.name, description: w.function.description, input_schema: sortiert(w.function.parameters) })), cache_control: { type: "ephemeral" } } : {}),
  };
}

// ── Die Antwort lesen ───────────────────────────────────────────────────────

export type Teil = { text?: string; aufrufe?: MitBeilage[]; gelesen?: number; geschrieben?: number; ende?: string };

/** Die Ereignisse eines Stroms (server-sent events), je Ereignis der Inhalt der data-Zeilen. */
async function* ereignisse(koerper: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const lesen = new TextDecoder();
  let rest = "", daten: string[] = [];
  const zeile = function* (z: string) {
    if (z.startsWith("data:")) daten.push(z.slice(5).trim());
    else if (!z.trim() && daten.length) { yield daten.join("\n"); daten = []; }
  };
  for await (const s of koerper) {
    rest += lesen.decode(s, { stream: true });
    for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) { yield* zeile(rest.slice(0, i).replace(/\r$/, "")); rest = rest.slice(i + 1); }
  }
  yield* zeile(rest);
  if (daten.length) yield daten.join("\n");
}
const alsArgumente = (t: string): Record<string, unknown> => { try { const j = JSON.parse(t || "{}"); return j && typeof j === "object" ? j : {}; } catch { return {}; } };
const fehlerText = (e: unknown) => String((e as { message?: string })?.message ?? JSON.stringify(e)).slice(0, 200);

type OpenaiRuf = { index?: number; id?: string; function?: { name?: string; arguments?: string }; extra_content?: unknown };
type OpenaiStueck = { error?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  choices?: { finish_reason?: string | null; delta?: { content?: unknown; tool_calls?: OpenaiRuf[] }; message?: { content?: unknown; tool_calls?: OpenaiRuf[] } }[] };
/** Text steht als Zeichenkette da oder als Liste von Stücken, von denen manche nur Gedachtes sind. */
const openaiText = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x?.type === "text").map((x) => String(x.text ?? "")).join("") : "";

export async function* vonOpenai(r: Response): AsyncGenerator<Teil> {
  const rufe: { id: string; name: string; args: string; extra?: unknown }[] = [];
  let ende = "";
  // Nicht jeder Dienst streamt: Dann kommt die ganze Antwort auf einmal
  const quelle = /application\/json/i.test(r.headers.get("content-type") ?? "") ? (async function* () { yield await r.text(); })() : ereignisse(r.body as unknown as AsyncIterable<Uint8Array>);
  for await (const d of quelle) {
    if (d === "[DONE]") break;
    const s = JSON.parse(d) as OpenaiStueck;
    if (s.error) throw new Error(`Denker: ${fehlerText(s.error)}`);
    const w = s.choices?.[0], n = w?.delta ?? w?.message;
    for (const t of n?.tool_calls ?? []) {
      // Ein Stück gehört zu seiner Nummer. Manche Dienste geben keine oder allen dieselbe: Dann fängt ein Name mit neuer Kennung einen neuen an
      let nr = t.index ?? (t.function?.name ? rufe.length : Math.max(0, rufe.length - 1));
      if (t.function?.name && t.id && rufe[nr]?.id && rufe[nr].id !== t.id) nr = rufe.length;
      const ruf = (rufe[nr] ??= { id: t.id ?? "", name: "", args: "" });
      if (t.function?.name) ruf.name ||= t.function.name;
      ruf.args += t.function?.arguments ?? "";
      if (t.extra_content) ruf.extra = t.extra_content;
    }
    const text = openaiText(n?.content);
    if (text) yield { text };
    if (w?.finish_reason) ende = w.finish_reason;
    if (s.usage) yield { gelesen: s.usage.prompt_tokens ?? 0, geschrieben: s.usage.completion_tokens ?? 0 };
  }
  const fertig = rufe.filter((x) => x?.name).map((x) => ({ function: { name: x.name, arguments: alsArgumente(x.args) }, ...(x.extra ? { beilage: { extra: x.extra } } : {}) }));
  yield { ...(fertig.length ? { aufrufe: fertig } : {}), ende: ende || "stop" };
}

type AnthropicEreignis = { type: string; index?: number; error?: unknown; content_block?: Record<string, unknown>; message?: { usage?: Verbrauch };
  delta?: { type?: string; text?: string; partial_json?: string; thinking?: string; signature?: string; stop_reason?: string }; usage?: Verbrauch };
type Verbrauch = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };

export async function* vonAnthropic(r: Response): AsyncGenerator<Teil> {
  const bloecke: Record<string, unknown>[] = [], args = new Map<number, string>();
  let ende = "", gelesen = 0, geschrieben = 0;
  for await (const d of ereignisse(r.body as unknown as AsyncIterable<Uint8Array>)) {
    const s = JSON.parse(d) as AnthropicEreignis, i = s.index ?? 0;
    if (s.type === "error") throw new Error(`Denker: ${fehlerText(s.error)}`);
    if (s.type === "message_start") { const u = s.message?.usage ?? {}; gelesen = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0); }
    if (s.type === "content_block_start" && s.content_block) { bloecke[i] = { ...s.content_block }; const t = s.content_block.type === "text" ? String(s.content_block.text ?? "") : ""; if (t) yield { text: t }; }
    if (s.type === "content_block_delta" && bloecke[i] && s.delta) {
      const b = bloecke[i], x = s.delta;
      if (x.type === "text_delta") { b.text = String(b.text ?? "") + (x.text ?? ""); if (x.text) yield { text: x.text }; }
      else if (x.type === "input_json_delta") args.set(i, (args.get(i) ?? "") + (x.partial_json ?? ""));
      else if (x.type === "thinking_delta") b.thinking = String(b.thinking ?? "") + (x.thinking ?? "");
      else if (x.type === "signature_delta") b.signature = String(b.signature ?? "") + (x.signature ?? "");
    }
    if (s.type === "message_delta") { ende = s.delta?.stop_reason ?? ende; geschrieben = s.usage?.output_tokens ?? geschrieben; }
  }
  for (const [i, t] of args) if (t) bloecke[i].input = alsArgumente(t);
  yield { gelesen, geschrieben };
  const rufe: MitBeilage[] = bloecke.filter((b) => b?.type === "tool_use").map((b) => ({ function: { name: String(b.name), arguments: (b.input ?? {}) as Record<string, unknown> } }));
  // Mit den Ergebnissen will der Dienst alles unverändert zurück, auch sein Gedachtes. Nur leere Textstücke nimmt er nicht
  if (rufe.length) rufe[0].beilage = { bloecke: bloecke.filter((b) => b && !(b.type === "text" && !String(b.text ?? "").trim())) };
  yield { ...(rufe.length ? { aufrufe: rufe } : {}), ende: ende === "max_tokens" ? "length" : ende || "stop" };
}

/** Manche Modelle schreiben ihr Gedachtes vor die Antwort (<think>…</think>), und um JSON setzen sie gern einen Rahmen. Beides soll niemand
 * hören: Was vor der Antwort steht, fällt weg, während sie ankommt. */
export function anfangSaeubern(mitForm: boolean): (stueck: string) => string {
  let puffer = "", offen = true;
  return (stueck) => {
    if (!offen) return stueck;
    puffer += stueck;
    const t = puffer.trimStart();
    if (!t) return "";
    if (t.startsWith("<think>")) {
      const zu = t.indexOf("</think>");
      if (zu < 0) return "";
      puffer = t.slice(zu + 8).trimStart();
      if (!puffer) return "";
    } else if ("<think>".startsWith(t.slice(0, 7))) return "";   // könnte noch eins werden
    if (mitForm) { const i = puffer.indexOf("{"); if (i < 0) return ""; puffer = puffer.slice(i); }
    offen = false;
    return puffer;
  };
}

// ── Fragen ──────────────────────────────────────────────────────────────────

const kopf = (d: Dienst): Record<string, string> => ({ "content-type": "application/json",
  ...(d.art === "anthropic" ? { "anthropic-version": "2026-10-21", ...(d.schluessel ? { "x-api-key": d.schluessel } : {}) } : d.schluessel ? { authorization: `Bearer ${d.schluessel}` } : {}) });
/** Der Schlüssel darf in keiner Fehlermeldung stehen, die im Protokoll landet. */
const ohneSchluessel = (t: string, d: Dienst) => (d.schluessel ? t.split(d.schluessel).join("…") : t).replace(/\b(sk|key|gsk|xai)[-_][A-Za-z0-9*_-]{6,}/g, "…");
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((gut, schlecht) => {
  const uhr = setTimeout(gut, ms);
  signal?.addEventListener("abort", () => { clearTimeout(uhr); schlecht(signal.reason); }, { once: true });
});

/** Was zuletzt schiefging (für die Einrichtungsseite). Eine gelungene Frage löscht es. */
let stoerung: { um: number; status: number; text: string } | null = null;
export const letzteStoerung = () => stoerung;
/** Wie viele Wortteile seit dem letzten Abholen hin- und hergingen. Dienste rechnen danach ab, die Einrichtungsseite zeigt es (ki.ts). */
let gezaehlt = { gelesen: 0, geschrieben: 0, fragen: 0 };
export function verbrauchAbholen() { const v = gezaehlt; gezaehlt = { gelesen: 0, geschrieben: 0, fragen: 0 }; return v; }

/** Die Anfrage stellen, bis der Dienst sie annimmt: Lehnt er eine Angabe ab, ohne sie noch einmal. Ist er gerade überlastet, kurz warten. */
async function stellen(a: Anfrage, d: Dienst, signal?: AbortSignal): Promise<Response> {
  let e = gelernt.get(schluesselZu(d)) ?? anfangs(d.art), gewartet = 0, knapp = false;
  for (;;) {
    const jetzt = knapp ? { ...e, luft: 0 } : e;
    const r = await fetch(d.art === "openai" ? `${d.adresse}/chat/completions` : `${d.adresse}/v1/messages`, {
      method: "POST", headers: kopf(d), body: JSON.stringify(d.art === "openai" ? fuerOpenai(a, d, jetzt) : fuerAnthropic(a, d, jetzt)), signal });
    if (r.ok) { gelernt.set(schluesselZu(d), e); return r; }
    const text = ohneSchluessel(await r.text().catch(() => ""), d);
    if (r.status === 400 || r.status === 404 || r.status === 422) {
      // Die Luft zum Nachdenken zählt bei manchen zum Platz fürs Lesen: Einmal ohne versuchen
      if (zuVielText(text) && !knapp && e.luft) { knapp = true; continue; }
      const naechste = r.status === 404 && /model/i.test(text) && !/support|parameter/i.test(text) ? null : anpassen(e, text, !!a.format);
      if (naechste) { e = naechste; continue; }
    }
    if ([429, 500, 502, 503, 529].includes(r.status) && gewartet < 3 && !/insufficient_quota|spend|billing/i.test(text)) {
      const sagt = Number(r.headers.get("retry-after"));
      await pause(Math.min(20, sagt > 0 ? sagt : 2 ** gewartet * 2) * 1000, signal);
      gewartet++;
      continue;
    }
    stoerung = { um: Date.now(), status: r.status, text: text.slice(0, 300) };
    return new Response(text, { status: r.status });
  }
}

/** Eine Anfrage, wie sie an Ollama ginge, vom Dienst beantworten lassen. Zurück kommt eine Antwort, wie Ollama sie schriebe. */
export async function dienstChat(a: Anfrage, signal?: AbortSignal, d: Dienst | null = dienst()): Promise<Response> {
  if (!d) throw new Error("Kein KI-Dienst eingetragen");
  const ab = new AbortController(), beide = signal ? AbortSignal.any([signal, ab.signal]) : ab.signal;
  const beginn = performance.now();
  let r: Response;
  try { r = await stellen(a, d, beide); }
  catch (f) { if (!beide.aborted) stoerung = { um: Date.now(), status: 0, text: "" }; throw f; }
  if (!r.ok) return r;

  const zeilen = async function* () {
    const sauber = anfangSaeubern(!!a.format);
    let erstes = 0, gelesen = 0, geschrieben = 0, etwas = false;
    for await (const t of d.art === "openai" ? vonOpenai(r) : vonAnthropic(r)) {
      if (t.gelesen !== undefined) { gelesen = t.gelesen; geschrieben = t.geschrieben ?? 0; }
      const text = t.text ? sauber(t.text) : "";
      if (text || t.aufrufe) { erstes ||= performance.now(); etwas = true; yield { message: { content: text, ...(t.aufrufe ? { tool_calls: t.aufrufe } : {}) } }; }
      if (t.ende === "length" && !etwas) log("Denker: Der Dienst hat nur nachgedacht und nichts geantwortet. Ein Modell ohne Nachdenken passt besser.");
    }
    stoerung = null;
    gezaehlt.gelesen += gelesen; gezaehlt.geschrieben += geschrieben; gezaehlt.fragen++;
    const jetzt = performance.now(), ns = (ms: number) => Math.round(ms * 1e6);
    yield { message: { content: "" }, done: true, prompt_eval_count: gelesen, eval_count: geschrieben,
      prompt_eval_duration: ns((erstes || jetzt) - beginn), eval_duration: ns(jetzt - (erstes || jetzt)) };
  };

  if (!a.stream) {
    let ganz = "", letzte: Record<string, unknown> = {};
    const rufe: MitBeilage[] = [];
    for await (const z of zeilen()) { ganz += z.message.content; if ("tool_calls" in z.message) rufe.push(...(z.message.tool_calls as MitBeilage[])); letzte = z; }
    return new Response(JSON.stringify({ ...letzte, message: { content: ganz, ...(rufe.length ? { tool_calls: rufe } : {}) } }));
  }
  const lauf = zeilen(), schreiben = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    async pull(c) {
      try { const { value, done } = await lauf.next(); if (done) c.close(); else c.enqueue(schreiben.encode(JSON.stringify(value) + "\n")); }
      catch (f) { c.error(f); }
    },
    // Hört niemand mehr zu, soll auch der Dienst aufhören: Er rechnet nach Wortteilen ab
    cancel() { ab.abort(); },
  }));
}

/** Welche Modelle der Dienst anbietet, die sich zum Denken eignen könnten. Wirft den Fehler des Dienstes. */
export async function dienstModelle(d: Omit<Dienst, "modell">): Promise<string[]> {
  const voll = { ...d, modell: "" };
  const r = await fetch(d.art === "openai" ? `${d.adresse}/models` : `${d.adresse}/v1/models?limit=1000`, { headers: kopf(voll), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
  const l = (await r.json().catch(() => null)) as { data?: { id?: string }[]; models?: { id?: string; name?: string }[] } | { id?: string }[] | null;
  const liste = Array.isArray(l) ? l : l?.data ?? l?.models;
  if (!Array.isArray(liste)) throw Object.assign(new Error("keine Liste"), { status: 0 });
  // Was offensichtlich etwas anderes kann (Bilder, Ton, Vektoren), steht nicht zur Wahl
  return [...new Set(liste.map((m) => String(m.id ?? (m as { name?: string }).name ?? "").replace(/^models\//, "")).filter(Boolean))]
    .filter((n) => !/embed|whisper|tts|audio|speech|transcri|image|dall-e|sora|veo|imagen|moderation|realtime|rerank|guard|ocr|bge-/i.test(n)).sort();
}
