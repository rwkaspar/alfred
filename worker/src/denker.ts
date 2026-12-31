// Der Denker: ein Ollama-Modell im Heimnetz (Adresse in OLLAMA_DENKER), oder ein Dienst mit Schnittstelle, wenn einer eingetragen ist
// (dienst.ts). Antwortet immer als JSON nach Schema.
import { db, env, kiAdresse, log, mitName, englisch, gebiet } from "./grundlagen.ts";
import { antwortLesen, dienst, dienstChat, type Anfrage } from "./dienst.ts";

// Die Anweisungen sind deutsch, auch für einen englischen Menschen: Das Modell versteht sie, und so gibt es sie nur einmal. In der Probe
// (25 Gespräche, 6 Mails) antwortete es mit diesem Zusatz durchweg richtig auf Englisch. Tageswörter bleiben deutsch, damit rechnet der Code.
const AUF_ENGLISCH = () => `

LANGUAGE: The person you work for speaks English. These instructions are in German, but everything the person will read or hear is written in natural ${gebiet() === "en-US" ? "American" : "British"} English: answers, titles, notes, reasons, first steps, drafts, reports. Quote English words with “ ”. Names, quotes and fixed words that the instructions ask for (JA, NEIN, field names, listed choices, and day words such as heute, morgen, Montag, täglich in fields for a day) stay exactly as given. A reply to someone else is written in the language of their message.`;
export const inSprache = (system: string): string =>
  englisch() ? system.replace(/\bauf Deutsch\b/g, "auf Englisch").replace(/\bdeutscher Satz\b/g, "englischer Satz") + AUF_ENGLISCH() : system;

export const MODELL = env("DENKER_MODELL", "gemma4:26b");
/** Modelle mit Denkmodus sollen direkt antworten, sonst dauert jeder Eintrag Minuten oder die Antwort bleibt leer.
 * Erkannt wird das am Namen, auch bei Modellen von Hugging Face ("hf.co/…/gemma-4-26B-…"). DENKER_DENKEN=an oder =aus legt es fest. */
export function ohneDenken(modell: string, wunsch = ""): boolean {
  if (/^(an|aus)$/i.test(wunsch.trim())) return wunsch.trim().toLowerCase() === "aus";
  return /(^|[/:_-])(gemma-?4|qwen-?3|alfred|deepseek-r1)/i.test(modell);
}
const OHNE_DENKEN = ohneDenken(MODELL, env("DENKER_DENKEN")) ? { think: false } : {};

/** Was der letzte Aufruf gekostet hat: Zeiten in Millisekunden, Mengen in Wortteilen. Für Zeilen im Protokoll, ohne Inhalt. */
export let messung = { laden: 0, lesen: 0, schreiben: 0, gelesen: 0, geschrieben: 0 };

type Stueck = {
  message?: { content?: string }; done?: boolean; error?: string;
  load_duration?: number; prompt_eval_duration?: number; eval_duration?: number; prompt_eval_count?: number; eval_count?: number;
};
const messen = (a: Stueck) => {
  const ms = (n?: number) => Math.round((n ?? 0) / 1e6);
  messung = { laden: ms(a.load_duration), lesen: ms(a.prompt_eval_duration), schreiben: ms(a.eval_duration),
    gelesen: a.prompt_eval_count ?? 0, geschrieben: a.eval_count ?? 0 };
};
// Was das Modell zuletzt gelesen hat: Fängt die nächste Eingabe genauso an, hat es diesen Anfang noch im Zwischenspeicher
let zuletzt = { system: "", eingabe: "", um: 0 };

/** Mit wie viel Kontext Alfred fragt: mindestens DENKER_CTX, oder mehr, wenn das Modell gerade mit mehr geladen ist.
 * Ollama lädt das Modell neu, sobald eine Anfrage einen anderen Kontext verlangt (auf dem KI-Rechner etwa 10 Sekunden). Einmal hatte ein
 * anderes Programm dasselbe Modell mit 40960 statt 16384 geladen: Jede Frage an Alfred hätte es neu geladen, und danach das andere
 * Programm wieder. Mehr Kontext schadet nicht, das Neuladen schon. */
export const kontextFuer = (soll: number, geladenMit: number): number => (geladenMit > soll ? geladenMit : soll);
let geladen = { ctx: 0, um: 0 };
async function kontext(): Promise<number> {
  const soll = Number(env("DENKER_CTX", "8192"));
  if (dienst()) return soll;
  if (Date.now() - geladen.um > 15_000) {
    geladen = { ctx: 0, um: Date.now() };
    try {
      const r = await fetch(`${kiAdresse("OLLAMA_DENKER")}/api/ps`, { signal: AbortSignal.timeout(1500) });
      const m = ((await r.json()) as { models?: { name?: string; model?: string; context_length?: number }[] }).models
        ?.find((x) => x.name === MODELL || x.model === MODELL);
      geladen.ctx = Number(m?.context_length) || 0;
    } catch { /* dann der eigene */ }
  }
  return kontextFuer(soll, geladen.ctx);
}

/** Die Anfrage dorthin schicken, wo Alfred denkt. Ein Dienst bekommt sie übersetzt und antwortet, wie Ollama es täte. */
const chat = (koerper: Anfrage & Record<string, unknown>, signal: AbortSignal): Promise<Response> => dienst() ? dienstChat(koerper, signal)
  : fetch(`${kiAdresse("OLLAMA_DENKER")}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(koerper), signal });
/** Die fertige Antwort als JSON-Text. Ein Dienst hält sich nicht so streng an die Form wie Ollama. */
const alsForm = (text: string, schema: object) => (dienst() ? antwortLesen(text, schema) : text);

const anfrage = async (system: string, eingabe: string, schema: object, sekunden: number, laenge: number, stream: boolean, temperatur = 0.1,
  signal: AbortSignal = AbortSignal.timeout(sekunden * 1000)) => {
  await vorgewaermt(system);
  zuletzt = { system, eingabe, um: Date.now() };
  const num_ctx = await kontext();
  return chat({
    model: MODELL, ...OHNE_DENKEN, stream, format: schema, keep_alive: halten(),
    options: { temperature: temperatur, num_ctx, num_predict: laenge },
    // Das System bleibt vorne gleich, damit Ollama diesen Teil aus dem Zwischenspeicher nimmt
    messages: [{ role: "system", content: inSprache(mitName(system)) }, { role: "user", content: mitName(eingabe) }],
  }, signal);
};

/** War der Denker zu lange belegt oder zu langsam? Dann lohnt es sich gerade nicht, gleich die nächste Frage zu stellen. */
export const belegt = (e: unknown): boolean => (e as Error)?.name === "TimeoutError";

/** Eine Frage an den Denker. Bricht nach `sekunden` ab (der KI-Rechner hat nur einen Slot und schläft manchmal). */
export async function denken<T>(system: string, eingabe: string, schema: object, sekunden = 120, laenge = 400, deuten: (text: string) => T = JSON.parse): Promise<T> {
  const r = await anfrage(system, eingabe, schema, sekunden, laenge, false);
  if (!r.ok) throw new Error(`Denker: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  const antwort = (await r.json()) as Stueck;
  messen(antwort);
  return deuten(alsForm(antwort.message?.content ?? "", schema));
}

/** Antwortet der Denker überhaupt? Eine winzige Frage nach einem Fehler: So zeigt sich, ob es an der Sache lag oder ob der KI-Rechner weg
 * oder belegt ist. */
export async function denkerAntwortet(sekunden = 60): Promise<boolean> {
  try {
    await denken("Antworte als JSON in einer Zeile.", "Schreib {\"da\":true}", { type: "object", properties: { da: { type: "boolean" } }, required: ["da"] }, sekunden, 20);
    return true;
  } catch { return false; }
}

/** Wie `denken`, aber die Antwort kommt beim Schreiben an: `bisher` bekommt jedes Mal alles, was schon dasteht.
 * So kann Alfred den ersten Satz sprechen, während das Modell den zweiten schreibt. Bricht Alfred ab, hört auch das Modell auf.
 * `deuten` liest die fertige Antwort (sonst strenges JSON).
 * `warten`: so viele Sekunden darf die Anfrage zusätzlich in der Schlange stehen, bevor das Modell anfängt; die `sekunden` gelten dann
 * erst ab dem ersten Wort. `halt` wird jede Sekunde gefragt, auch in der Schlange: Sagt es ja, bricht die Anfrage ab. */
export async function denkenStrom<T>(system: string, eingabe: string, schema: object, sekunden: number, laenge: number, bisher: (text: string) => void | boolean,
  deuten: (text: string) => T = JSON.parse, temperatur = 0.1, warten = 0, halt?: () => boolean): Promise<T> {
  const ab = new AbortController();
  const zuLange = () => ab.abort(new DOMException(warten ? "Der Denker war zu lange belegt." : "Der Denker war zu langsam.", "TimeoutError"));
  let uhr = setTimeout(zuLange, (warten + sekunden) * 1000);
  const wache = halt ? setInterval(() => { if (halt()) ab.abort(new DOMException("Abgebrochen.", "AbortError")); }, 1000) : undefined;
  try {
    const r = await anfrage(system, eingabe, schema, sekunden, laenge, true, temperatur, ab.signal);
    if (!r.ok || !r.body) throw new Error(`Denker: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const lesen = new TextDecoder();
    let text = "", rest = "", genug = false, angefangen = false;
    const zeile = (z: string) => {
      if (!z.trim() || genug) return;
      const s = JSON.parse(z) as Stueck;
      if (s.error) throw new Error(`Denker: ${s.error.slice(0, 200)}`);
      // Das Modell schreibt: Ab jetzt zählt nur noch die Zeit fürs Schreiben
      if (warten && !angefangen) { angefangen = true; clearTimeout(uhr); uhr = setTimeout(zuLange, sekunden * 1000); }
      // Gibt der Mitleser true zurück, reicht ihm, was da ist: Der Rest wird nicht mehr geschrieben
      if (s.message?.content) { text += s.message.content; if (bisher(text) === true) genug = true; }
      if (s.done) messen(s);
    };
    for await (const stueck of r.body as unknown as AsyncIterable<Uint8Array>) {
      rest += lesen.decode(stueck, { stream: true });
      for (let ende = rest.indexOf("\n"); ende >= 0; ende = rest.indexOf("\n")) { zeile(rest.slice(0, ende)); rest = rest.slice(ende + 1); }
      // Das Verlassen der Schleife bricht die Anfrage ab, auch auf dem KI-Rechner. Gemessen hat das Modell dann nichts
      if (genug) { messung = { laden: 0, lesen: 0, schreiben: 0, gelesen: 0, geschrieben: 0 }; break; }
    }
    if (!genug) zeile(rest);
    return deuten(alsForm(text, schema));
  } finally { clearTimeout(uhr); clearInterval(wache); }
}

// ── Das Gespräch mit Werkzeugen (Gesprächskern, kern.ts) ──────────────────────────────────────────────────────────
// Statt eines Formulars (JSON nach Schema) ein echtes Gespräch: Nachrichten hin und her, und das Modell ruft Werkzeuge auf, wenn es
// etwas tun oder nachsehen will. In der Probe machte dasselbe Modell so aus „Am Abend vorher.“ mitten im Gespräch einen
// Wecker am richtigen Tag, wo das Formular „Am Abend vor dem Termin an den Nutzer erinnern.“ schrieb.

export type Nachricht = { role: "system" | "user" | "assistant" | "tool"; content: string; tool_calls?: Aufruf[]; tool_name?: string };
export type Aufruf = { function: { name: string; arguments: Record<string, unknown> } };
export type Werkzeug = { type: "function"; function: { name: string; description: string; parameters: { type: "object"; properties: Record<string, unknown>; required?: string[] } } };

/** Wo eine Wiederholung anfängt, in der sich das Modell verfangen hat („Muuuuuh…“ bis zur Grenze: 400 Wortteile in
 * 37 Sekunden, am Ende stand nur „Gewiss.“), sonst -1. Dasselbe Stück aus bis zu acht Zeichen zwölfmal hintereinander am Ende. */
export function schleife(text: string): number {
  const ende = text.slice(-300), m = /(.{1,8}?)\1{11,}$/su.exec(ende);
  return m ? text.length - ende.length + m.index : -1;
}

/** Gemma schreibt einen Werkzeugaufruf manchmal als Text in die Antwort, und Ollama erkennt ihn dann nicht. Drei Schreibweisen kamen vor:
 * - Gemmas eigene („… meiner Rechenkapazität. morgengespraech{frage:<|"|>Was steht heute an?<|"|>}“),
 * - wie in einer Programmiersprache („kann_ich_noch_nicht(faehigkeit='Fernseher leiser stellen')“),
 * - am Anfang einer Zeile, mit Doppelpunkt oder ohne („kann_ich_noch_nicht: Licht im Wohnzimmer ausschalten“,
 * „neue_faehigkeit Licht im Wohnzimmer ausschalten“).
 * Alfred liest ihn selbst heraus: Vorgelesen wird er nie, und kennt Alfred das Werkzeug, wird er ausgeführt. Ein Wert ohne Feldnamen
 * gehört zum ersten Pflichtfeld. `vorher` ist der Text davor. Die beiden letzten Schreibweisen erkennt Alfred nur an den Namen seiner
 * Werkzeuge, ohne Klammer nur am Zeilenanfang: Mitten in einem deutschen Satz steht so etwas nicht, und ein Satz fängt nicht klein an. */
const GEMMA = /(?:<\|tool_call>)?(?:call:)?\b([a-z_]+)\{|<\|/u;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ohneZeichen = (s: string) => s.trim().replace(/[,;.]\s*$/u, "").replace(/^[`*"'„“‚‘«»]+|[`*"'“”‘’«»]+$/gu, "").trim();

function argumente(innen: string, w: Werkzeug): Record<string, unknown> | null {
  const felder = Object.keys(w.function.parameters.properties);
  const paare = [...innen.matchAll(/(?:^|,)\s*([A-Za-z_]\w*)\s*[=:]\s*/gu)].filter((m) => felder.includes(m[1]));
  if (!paare.length) {
    const feld = w.function.parameters.required?.[0] ?? felder[0], wert = ohneZeichen(innen);
    return feld && wert ? { [feld]: wert } : null;
  }
  const args: Record<string, unknown> = {};
  paare.forEach((m, i) => { args[m[1]] = ohneZeichen(innen.slice(m.index! + m[0].length, i + 1 < paare.length ? paare[i + 1].index : innen.length)); });
  return args;
}

export function verirrterAufruf(text: string, werkzeuge: Werkzeug[] = []): { vorher: string; aufruf: Aufruf | null } | null {
  type Treffer = { an: number; name: string; lesen: (w: Werkzeug) => Record<string, unknown> | null };
  const treffer: Treffer[] = [];
  const g = GEMMA.exec(text);
  if (g) treffer.push({ an: g.index, name: g[1] ?? "", lesen: () => {
    const roh = text.slice(g.index + g[0].length - 1).replace(/<tool_call\|>[\s\S]*$/u, "").trim();
    try {
      const json = roh.replace(/<\|"\|>([\s\S]*?)<\|"\|>/gu, (_, x: string) => JSON.stringify(x)).replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/gu, '$1"$2":');
      return JSON.parse(json.slice(0, json.lastIndexOf("}") + 1)) as Record<string, unknown>;
    } catch { return null; }
  } });
  if (werkzeuge.length) {
    const namen = werkzeuge.map((w) => esc(w.function.name)).join("|");
    const k = new RegExp(`\\b(${namen})[ \\t]*\\(`, "u").exec(text);
    if (k) treffer.push({ an: k.index, name: k[1], lesen: (w) => {
      const rest = text.slice(k.index + k[0].length), zu = rest.lastIndexOf(")");
      return argumente(zu >= 0 ? rest.slice(0, zu) : rest, w);
    } });
    const d = new RegExp(`(^|\\n)[ \\t]*[\`*"„]*(${namen})[\`*"“]*(?:[ \\t]*:|[ \\t]+)([^\\n]*)`, "u").exec(text);
    if (d) treffer.push({ an: d.index + d[1].length, name: d[2], lesen: (w) => argumente(d[3], w) });
  }
  const t = treffer.sort((a, b) => a.an - b.an)[0];
  if (!t) return null;
  const vorher = text.slice(0, t.an).trim(), w = werkzeuge.find((x) => x.function.name === t.name);
  const args = w ? t.lesen(w) : null;
  return { vorher, aufruf: args ? { function: { name: t.name, arguments: args } } : null };
}

/** Die Werkzeuge mit den richtigen Namen (des Menschen und des Assistenten), wie jeder andere feste Text, der zum Modell geht. */
const mitNamen = (w: Werkzeug[]): Werkzeug[] => JSON.parse(mitName(JSON.stringify(w)));

/** Eine Runde im Gespräch. `beiText` bekommt beim Schreiben alles, was schon dasteht. Zurück kommt der Text und die Werkzeuge,
 * die das Modell aufrufen will. */
export async function gespraechRunde(nachrichten: Nachricht[], werkzeuge: Werkzeug[], sekunden: number, laenge: number,
  beiText: (text: string) => void = () => {}, temperatur = 0.3): Promise<{ text: string; aufrufe: Aufruf[] }> {
  const ab = new AbortController();
  const uhr = setTimeout(() => ab.abort(new DOMException("Der Denker war zu langsam.", "TimeoutError")), sekunden * 1000);
  try {
    // Der vorgewärmte Anfang: die Systemnachrichten am Anfang (Vorgabe, Angaben), siehe gespraechAnwaermen
    await vorgewaermt(nachrichten.filter((n) => n.role === "system").map((n) => n.content).join("\n\n"));
    const num_ctx = await kontext();
    const r = await chat({
      model: MODELL, ...OHNE_DENKEN, stream: true, keep_alive: halten(), options: { temperature: temperatur, num_ctx, num_predict: laenge },
      messages: nachrichten.map((n, i) => ({ ...n, content: i || n.role !== "system" ? mitName(n.content) : inSprache(mitName(n.content)) })), ...(werkzeuge.length ? { tools: mitNamen(werkzeuge) } : {}),
    }, ab.signal);
    if (!r.ok || !r.body) throw new Error(`Denker: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const lesen = new TextDecoder();
    let text = "", rest = "", genug = false;
    const aufrufe: Aufruf[] = [];
    const zeile = (z: string) => {
      if (genug) return;
      if (!z.trim()) return;
      const s = JSON.parse(z) as Stueck & { message?: { content?: string; tool_calls?: Aufruf[] } };
      if (s.error) throw new Error(`Denker: ${s.error.slice(0, 200)}`);
      if (s.message?.tool_calls?.length) aufrufe.push(...s.message.tool_calls);
      if (s.message?.content) {
        text += s.message.content;
        // In einer Schleife: abbrechen und nur behalten, was davor als ganzer Satz fertig war
        const bis = schleife(text);
        if (bis >= 0) { genug = true; text = text.slice(0, bis).replace(/[^.!?…]*$/u, "").trim(); log(`Denker: Wiederholung abgebrochen nach ${text.length} Zeichen`); return; }
        const v = verirrterAufruf(text, werkzeuge);
        beiText(v ? v.vorher : text);
      }
      if (s.done) messen(s);
    };
    for await (const stueck of r.body as unknown as AsyncIterable<Uint8Array>) {
      rest += lesen.decode(stueck, { stream: true });
      for (let ende = rest.indexOf("\n"); ende >= 0 && !genug; ende = rest.indexOf("\n")) { zeile(rest.slice(0, ende)); rest = rest.slice(ende + 1); }
      if (genug) { ab.abort(); break; }
    }
    if (!genug) zeile(rest);
    const v = verirrterAufruf(text, werkzeuge);
    if (v) {
      log(`Denker: Werkzeugaufruf im Text${v.aufruf ? ` (${v.aufruf.function.name}), ausgeführt` : ", nicht lesbar, weggelassen"}`);
      text = v.vorher;
      if (v.aufruf && !aufrufe.length) aufrufe.push(v.aufruf);
    }
    return { text, aufrufe };
  } finally { clearTimeout(uhr); }
}

/** Kann das Modell vor der Antwort nachdenken, und wird das hier gebraucht? Gemma 4 tut es nur mit einem Zeichen ganz vorn in der Vorgabe und
 * ohne den Schalter `think`. Andere Modelle und Dienste antworten wie bisher gleich. */
export const kannNachdenken = (modell = MODELL): boolean => !dienst() && ohneDenken(modell, env("DENKER_DENKEN")) && /gemma-?4/i.test(modell);
/** Das Modell denken lassen, aber nur so viele Zeichen lang. Ohne Grenze prüfte es dieselbe Zeile zwanzig Minuten lang und antwortete nie, das
 * Ergebnis stand da nach zwei Minuten schon fest. Zurück kommen die Gedanken, die Antwort verlangt danach eine zweite Anfrage. */
export async function nachdenken(system: string, eingabe: string, zeichen: number, sekunden: number, temperatur = 0): Promise<string> {
  const ab = new AbortController(), uhr = setTimeout(() => ab.abort(new DOMException("Der Denker war zu langsam.", "TimeoutError")), sekunden * 1000);
  let gedacht = "", antwort = "";
  try {
    const r = await chat({ model: MODELL, stream: true, keep_alive: halten(), options: { temperature: temperatur, num_ctx: await kontext(), num_predict: Math.ceil(zeichen / 2) },
      messages: [{ role: "system", content: `<|think|>${mitName(system)}` }, { role: "user", content: mitName(eingabe) }] }, ab.signal);
    if (!r.ok || !r.body) throw new Error(`Denker: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    const lesen = new TextDecoder();
    let rest = "";
    for await (const stueck of r.body as unknown as AsyncIterable<Uint8Array>) {
      rest += lesen.decode(stueck, { stream: true });
      for (let ende = rest.indexOf("\n"); ende >= 0; ende = rest.indexOf("\n")) {
        const s = rest.slice(0, ende).trim() ? JSON.parse(rest.slice(0, ende)) as Stueck & { message?: { content?: string; thinking?: string } } : null;
        rest = rest.slice(ende + 1);
        if (s?.error) throw new Error(`Denker: ${s.error.slice(0, 200)}`);
        gedacht += s?.message?.thinking ?? ""; antwort += s?.message?.content ?? "";
      }
      if (gedacht.length >= zeichen) { ab.abort(); break; }
    }
  } catch (e) { if (gedacht.length < zeichen / 2) throw e; /* Unter Dauerlast schreibt es halb so schnell: dann mit dem, was da ist */ } finally { clearTimeout(uhr); }
  return (gedacht || antwort).slice(0, zeichen).trim();
}

/** Wie `anwaermen`, für das Gespräch mit Werkzeugen: Vorgabe, Werkzeuge und Angaben schon lesen lassen. Die Angaben kommen als zweite
 * Systemnachricht hinter die Werkzeuge: Die Vorlage des Modells setzt die Werkzeuge hinter die erste. Standen die Angaben dort,
 * las das Modell bei jeder Änderung einer Aufgabe auch alle Werkzeuge neu (7.200 Wortteile, 21 Sekunden).
 *
 * Die Nachricht „…“ am Ende hat keinen Inhalt, aber einen Zweck: Der KI-Dienst merkt sich seinen Stand immer genau vor der letzten Nachricht
 * des Menschen. Ohne sie lag der letzte gemerkte Stand ein paar Wortteile hinter der Stelle, an der die echte Frage abzweigt. Hatte er
 * dazwischen etwas anderes gelesen (eine Mail einsortiert), passte er nicht mehr, und die Frage las gut 2.000 Wortteile neu: 6,4 statt 0,9
 * Sekunden bis zum ersten Wort. */
export async function gespraechAnwaermen(system: string, werkzeuge: Werkzeug[], angaben = ""): Promise<void> {
  if (dienst()) return;   // Dort gibt es nichts zu laden, und jedes Lesen kostet
  const schluessel = angaben ? `${system}\n\n${angaben}` : system;
  if (zuletzt.system === schluessel && zuletzt.eingabe === "" && Date.now() - zuletzt.um < 60_000) return;
  zuletzt = { system: schluessel, eingabe: "", um: Date.now() };
  const fertig = (async () => {
    try {
      const num_ctx = await kontext();
      const r = await fetch(`${kiAdresse("OLLAMA_DENKER")}/api/chat`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: MODELL, ...OHNE_DENKEN, stream: false, keep_alive: halten(), options: { temperature: 0.3, num_ctx, num_predict: 1 },
          messages: [{ role: "system", content: inSprache(mitName(system)) }, ...(angaben ? [{ role: "system", content: mitName(angaben) }] : []), { role: "user", content: "…" }],
          ...(werkzeuge.length ? { tools: mitNamen(werkzeuge) } : {}) }),
        signal: AbortSignal.timeout(60_000),
      });
      await r.arrayBuffer();
    } catch { zuletzt.um = 0; }
  })();
  // Nur die Vorgabe: Hat sich an den Angaben inzwischen etwas geändert, lohnt das Warten trotzdem. Vorgabe und Werkzeuge sind dann gelesen
  // (zwei Drittel), sonst läse die Frage alles daneben noch einmal, und beide teilten sich die Rechenkraft (20 Sekunden bis zum ersten Wort)
  const eintrag = { system, fertig };
  waermt = eintrag;
  await fertig;
  if (waermt === eintrag) waermt = null;
}

/** Das Modell schon laden und den festen Anfang der Eingabe lesen lassen, bevor die Frage da ist: Das Sprachgerät meldet das
 * Weckwort, und bis der Satz gesprochen und verstanden ist, hat das Modell den Anfang im Zwischenspeicher. Das spart bei jeder
 * Antwort Sekunden. Es schreibt nichts. Hat das Modell genau diesen Anfang in der letzten Minute schon gelesen, entfällt es. */
export async function anwaermen(system: string, anfang = "ANGABEN", immer = false): Promise<void> {
  if (dienst()) return;
  if (!immer && zuletzt.system === system && zuletzt.eingabe.startsWith(anfang) && Date.now() - zuletzt.um < 60_000) return;
  zuletzt = { system, eingabe: anfang, um: Date.now() };
  const eintrag = { system, fertig: lesenLassen(system, anfang) };
  waermt = eintrag;
  await eintrag.fertig;
  if (waermt === eintrag) waermt = null;
}

// Ein Vorwärmen, das gerade liest. Kommt die Frage, bevor es fertig ist, wartet sie darauf, statt denselben Anfang daneben noch
// einmal zu lesen: Der KI-Rechner hat zwei Plätze, und zwei Leser teilen sich seine Rechenkraft. Einmal las die Frage nach der Uhrzeit
// 6.624 Wortteile in 29 Sekunden, während das Vorwärmen vom Weckwort dasselbe las (allein: 16 Sekunden), und Kim wartete
// 36 Sekunden. Wartet die Frage, liest sie danach nur noch ihren eigenen Rest.
let waermt: { system: string; fertig: Promise<void> } | null = null;
/** Vor einer Frage: Liest gerade ein Vorwärmen mit derselben Vorgabe, erst darauf warten. Höchstens 40 Sekunden: Allein liest der KI-Rechner
 * den ganzen Anfang in etwa 18. Hängt das Vorwärmen länger in der Schlange, stellt sich die Frage einfach mit an. */
export async function vorgewaermt(system: string, hoechstens = 40_000): Promise<void> {
  // Auch, wenn hinten noch etwas dazukommt (der Gesprächskern hängt die Lage an): Der vorgewärmte Anfang gilt trotzdem
  if (!waermt || !system.startsWith(waermt.system)) return;
  let uhr: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([waermt.fertig, new Promise<void>((r) => { uhr = setTimeout(r, hoechstens); })]);
  clearTimeout(uhr);
}

async function lesenLassen(system: string, anfang: string): Promise<void> {
  try {
    const num_ctx = await kontext();
    const r = await fetch(`${kiAdresse("OLLAMA_DENKER")}/api/chat`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: MODELL, ...OHNE_DENKEN, stream: false, keep_alive: halten(),
        options: { temperature: 0.1, num_ctx, num_predict: 1 },
        messages: [{ role: "system", content: inSprache(mitName(system)) }, { role: "user", content: mitName(anfang) }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    await r.arrayBuffer();
  } catch { zuletzt.um = 0; }
}

// Ein Gespräch geht vor. Das Modell hat nur einen Platz: Sortiert Alfred gerade Post ein, während Kim etwas fragt, wartet die
// Antwort hinter jedem Eintrag, und das Modell muss den Anfang seiner Eingabe danach neu lesen (7 Sekunden je Antwort).
let gespraechBis = 0;
/** Jemand spricht oder schreibt gerade mit Alfred: So lange halten die Hintergrundläufe still. */
export function gespraechLaeuft(sekunden = 30): void { gespraechBis = Math.max(gespraechBis, Date.now() + sekunden * 1000); }
/** Spricht gerade jemand mit Alfred (in diesem Programm)? */
export const gespraechAktiv = (): boolean => Date.now() < gespraechBis;
/** Ein Lauf von Hand ist ein eigenes Programm und weiß nicht, ob im Worker gerade jemand spricht: Er sieht im Gesprächsverlauf nach, ob in
 * den letzten 45 Sekunden etwas gesagt wurde (sonst läuft eine Probe, während Kim mit Alfred spricht). */
async function geradeGesprochen(): Promise<boolean> {
  try { return Number((await db.query("SELECT extract(epoch FROM now() - max(zeit)) AS s FROM gespraech")).rows[0]?.s ?? 1e9) < 45; }
  catch { return false; }
}
/** Vor jedem Schritt eines Hintergrundlaufs: warten, bis gerade niemand mit Alfred spricht. Höchstens `minuten`, dann geht es weiter. */
export async function vortritt(minuten = 10): Promise<void> {
  const ende = Date.now() + minuten * 60_000;
  while (Date.now() < ende && (gespraechAktiv() || await geradeGesprochen())) await new Promise((r) => setTimeout(r, 1000));
}

/** So lange darf eine Frage aus dem Hintergrund anstehen, bevor das Modell anfängt (der KI-Rechner schrieb eine Viertelstunde lang
 * lange Antworten für andere Programme, und jede Zeile der Haushaltsaufteilung gab nach 60 Sekunden auf). Eilig ist da nichts. */
const HINTERGRUND_WARTEN = 600;

/** Für Hintergrundläufe: wie `denken`, aber als Strom. Fängt währenddessen jemand an, mit Alfred zu sprechen, bricht die Anfrage
 * sofort ab (auch auf dem KI-Rechner und auch, solange sie noch ansteht), damit die Antwort nicht hinter ihr wartet. Nach dem Gespräch kommt
 * derselbe Schritt noch einmal. Nach `versuche` Unterbrechungen gibt der Schritt auf. `sekunden` gilt fürs Schreiben: Ist der KI-Rechner
 * gerade für andere belegt, wartet die Frage bis zu zehn Minuten, bis sie dran ist. */
export async function denkenImHintergrund<T>(system: string, eingabe: string, schema: object, sekunden = 120, laenge = 400, versuche = 5, temperatur = 0.1): Promise<T> {
  for (let i = 0; i < versuche; i++) {
    await vortritt();
    let unterbrochen = false;
    const vorGespraech = () => { if (gespraechAktiv()) { unterbrochen = true; return true; } return false; };
    try {
      const text = await denkenStrom<string>(system, eingabe, schema, sekunden, laenge, vorGespraech, (t) => t, temperatur, HINTERGRUND_WARTEN, vorGespraech);
      if (!unterbrochen) return JSON.parse(text) as T;
    } catch (e) { if (!unterbrochen) throw e; }
    log("Hintergrund: Ein Gespräch geht vor, der Schritt kommt danach noch einmal");
  }
  throw new Error("zu oft von Gesprächen unterbrochen");
}

/** Wie lange das Modell nach einer Anfrage geladen bleibt (DENKER_HALTEN): eine Dauer wie "10m", oder -1 für immer. Bei Ollama
 * gilt die Haltezeit der letzten Anfrage. Teilen sich mehrere Programme das Modell und der Rechner schläft nicht, gehört hier -1
 * hin: Sonst entlädt Alfred es den anderen, und die nächste Antwort wartet auf das Laden (gemessen: 16 Sekunden). */
export function haltezeit(wert: string): string | number {
  const w = wert.trim();
  return /^-?\d+$/.test(w) ? Number(w) : w || "10m";
}
export const halten = () => haltezeit(env("DENKER_HALTEN", "10m"));
const bleibtGeladen = () => { if (dienst()) return true; const h = halten(); return typeof h === "number" && h < 0; };

/** Modell nach einem Lauf entladen, damit der Rechner wieder schlafen kann. Soll es immer geladen bleiben (DENKER_HALTEN=-1), nicht. */
export async function entladen() {
  if (bleibtGeladen()) return;
  try {
    await fetch(`${kiAdresse("OLLAMA_DENKER")}/api/generate`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: MODELL, keep_alive: 0 }), signal: AbortSignal.timeout(20_000),
    });
  } catch { /* schläft schon oder ist belegt */ }
}
