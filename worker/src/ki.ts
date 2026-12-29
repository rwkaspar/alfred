// Die KI bei der Einrichtung: Wo rechnet sie, und welches Modell nimmt Alfred? Alfred fragt den Rechner, zeigt, was dort liegt, holt auf
// Wunsch das empfohlene Modell und
// probiert es aus, bevor er es speichert. Vektoren (bge-m3) rechnet derselbe Rechner, wenn nichts anderes eingetragen ist.
// Wer keinen Rechner dafür hat, trägt stattdessen einen KI-Dienst ein (unten, dienst.ts). Dann verlässt das Haus, was Alfred liest. Das ist die
// Entscheidung des Menschen: Die Seite sagt es vorher, und ohne sein Ja speichert Alfred den Dienst nicht.
import { readFileSync } from "node:fs";
import { englisch, env, envSetzen, heute, log, merkerLesen, merkerSetzen, plusTage, speicherbar, spr, vektorenStand } from "./grundlagen.ts";
import { halten, kontextFuer, ohneDenken } from "./denker.ts";
import { antwortLesen, dienst, dienstChat, dienstModelle, letzteStoerung, verbrauchAbholen, zuHause, type Art, type Dienst } from "./dienst.ts";

/** Gemessen: Kleine Modelle erfanden Listeninhalte oder wichen aus, dieses war in allen Fällen richtig. Es hat 26 Milliarden
 * Werte, rechnet aber je Wort nur mit 4 davon, deshalb läuft es auch ohne große Grafikkarte flott. */
export const EMPFOHLEN = { name: "gemma4:26b", gb: 17, speicher: 24 };
const VEKTOR = "bge-m3";

export class KiFehler extends Error {}

/** „192.168.1.20“ oder „rechner:11434“ wird eine ganze Adresse. Wirft, wenn es keine ist. */
export function adresseLesen(roh: unknown): string {
  const t = String(roh ?? "").trim();
  if (!t) throw new KiFehler(spr`Trag die Adresse des Rechners ein, auf dem Ollama läuft.`);
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(t) ? t : `http://${t}`); } catch { throw new KiFehler(spr`Das ist keine Adresse. So sieht eine aus: 192.168.1.20:11434`); }
  if (u.username || u.password || !u.hostname) throw new KiFehler(spr`Das ist keine Adresse. So sieht eine aus: 192.168.1.20:11434`);
  if (!u.port && u.protocol === "http:") u.port = "11434";
  return `${u.protocol}//${u.host}`;
}

type Modell = { name: string; groesse: number };
/** Welche Modelle sich zum Denken eignen, das empfohlene zuerst, dann die großen. Vektor-Modelle und sehr kleine stehen nicht zur Wahl:
 * Mit ihnen verspricht Alfred Dinge, die er nicht getan hat. */
export function zurWahl(da: Modell[]): { name: string; gb: number; empfohlen: boolean; klein: boolean }[] {
  return da.filter((m) => !/embed|bge-|minilm|rerank/i.test(m.name) && m.groesse > 2e9)
    .map((m) => ({ name: m.name, gb: Math.round(m.groesse / 1e9), empfohlen: m.name === EMPFOHLEN.name, klein: m.groesse < 12e9 }))
    .sort((a, b) => Number(b.empfohlen) - Number(a.empfohlen) || Number(a.klein) - Number(b.klein) || b.gb - a.gb);
}

async function modelle(adresse: string, ms = 5000): Promise<Modell[]> {
  let r: Response;
  try { r = await fetch(`${adresse}/api/tags`, { signal: AbortSignal.timeout(ms) }); }
  catch { throw new KiFehler(spr`Unter ${adresse} antwortet niemand. Läuft Ollama dort, und hört es auch auf andere Rechner (OLLAMA_HOST=0.0.0.0)?`); }
  const l = r.ok ? ((await r.json().catch(() => null)) as { models?: { name: string; size?: number }[] } | null) : null;
  if (!l?.models) throw new KiFehler(spr`Unter ${adresse} antwortet etwas, aber kein Ollama.`);
  return l.models.map((m) => ({ name: m.name, groesse: m.size ?? 0 }));
}

// Was gerade geladen wird: Die Seite zeigt den Fortschritt
let holt: { modell: string; prozent: number; fehler: string } | null = null;
let gesehen = { um: 0, da: false, adresse: "" };

export async function lage() {
  const d = dienst();
  if (d) {
    const s = letzteStoerung();
    return { da: true, erreichbar: !s, adresse: dienstName(d), modell: d.modell, holt, empfohlen: EMPFOHLEN,
      dienst: { zuHause: zuHause(d.adresse), problem: s ? dienstFehler(s.status, s.text) : "", vektoren: env("OLLAMA_VEKTOR").trim() ? "loaded" : await vektorenStand() } };
  }
  const adresse = env("OLLAMA_DENKER").trim().replace(/\/+$/, "");
  if (adresse && (gesehen.adresse !== adresse || Date.now() - gesehen.um > 60_000)) {
    gesehen = { um: Date.now(), adresse, da: await modelle(adresse, 3000).then(() => true, () => false) };
  }
  return { da: !!adresse, erreichbar: !!adresse && gesehen.da, adresse: adresse.replace(/^https?:\/\//, ""), modell: adresse ? env("DENKER_MODELL", EMPFOHLEN.name) : "", holt, empfohlen: EMPFOHLEN, dienst: null };
}

/** Den Rechner fragen, was dort liegt. Ohne Angabe sieht Alfred auf dem eigenen Rechner nach. */
export async function pruefen(roh: unknown) {
  const adresse = adresseLesen(String(roh ?? "").trim() || "host.docker.internal:11434");
  const da = await modelle(adresse);
  return { adresse, wahl: zurWahl(da), vektoren: da.some((m) => m.name.startsWith(VEKTOR)), empfohlen: EMPFOHLEN };
}

/** Ein Modell auf den Rechner holen. Läuft im Hintergrund weiter, `lage` zeigt, wie weit es ist. */
export async function holen(rohAdresse: unknown, modell: string = EMPFOHLEN.name) {
  if (holt && !holt.fehler && holt.prozent < 100) throw new KiFehler(spr`Es wird schon ein Modell geladen.`);
  const adresse = adresseLesen(rohAdresse);
  await modelle(adresse);
  const stand = (holt = { modell, prozent: 0, fehler: "" });
  void (async () => {
    try {
      const r = await fetch(`${adresse}/api/pull`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: modell, stream: true }) });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const lesen = new TextDecoder();
      let rest = "", fertig = false;
      const teile = new Map<string, [number, number]>();
      for await (const s of r.body as unknown as AsyncIterable<Uint8Array>) {
        rest += lesen.decode(s, { stream: true });
        for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
          const z = JSON.parse(rest.slice(0, i) || "{}") as { error?: string; status?: string; digest?: string; total?: number; completed?: number };
          rest = rest.slice(i + 1);
          if (z.error) throw new Error(/newer version/i.test(z.error) ? spr`Ollama ist dort zu alt für dieses Modell` : z.error.split("\n")[0].slice(0, 160));
          if (z.digest && z.total) teile.set(z.digest, [z.completed ?? 0, z.total]);
          const [a, b] = [...teile.values()].reduce(([x, y], [c, t]) => [x + c, y + t], [0, 0]);
          if (b) stand.prozent = Math.min(99, Math.floor((a / b) * 100));
          if (z.status === "success") fertig = true;
        }
      }
      if (!fertig) throw new Error(spr`die Verbindung brach ab`);
      stand.prozent = 100;
    } catch (e) { stand.fehler = (e as Error).message; log(`KI, Modell ${modell} holen:`, stand.fehler); }
  })();
}

/** Das gewählte Modell ausprobieren und speichern. Danach startet Alfred neu, damit alle Teile dasselbe Modell nehmen. */
export async function setzen(b: { adresse?: unknown; modell?: unknown }, neustart: () => void = () => setTimeout(() => process.exit(0), 1500)) {
  const adresse = adresseLesen(b.adresse), modell = String(b.modell ?? "").trim();
  const da = await modelle(adresse);
  if (!da.some((m) => m.name === modell)) throw new KiFehler(spr`Dieses Modell liegt dort nicht.`);
  // Gestreamt, mit Frist: Nur so hört Ollama wirklich auf, wenn hier niemand mehr wartet. Einmal hing ein zu großes Modell an dieser einen
  // Frage und verdrängte sieben Minuten lang das, mit dem alle anderen arbeiteten. Der Kontext ist der, mit dem Alfred danach fragt
  let antwort = "";
  try {
    const ps = (await fetch(`${adresse}/api/ps`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null)) as { models?: { name: string; context_length?: number }[] } | null;
    const geladen = Number(ps?.models?.find((m) => m.name === modell)?.context_length) || 0;
    const r = await fetch(`${adresse}/api/chat`, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(180_000),
      body: JSON.stringify({ model: modell, stream: true, ...(ohneDenken(modell) ? { think: false } : {}), keep_alive: halten(),
        options: { num_ctx: kontextFuer(Number(env("DENKER_CTX", "32768")), geladen), num_predict: 20, temperature: 0 },
        messages: [{ role: "user", content: "Welcher Tag kommt nach Montag? Antworte nur mit dem Wort." }] }),
    });
    for (const z of (await r.text()).split("\n").filter(Boolean)) antwort += (JSON.parse(z) as { message?: { content?: string } }).message?.content ?? "";
  } catch { throw new KiFehler(spr`Das Modell hat drei Minuten lang nicht geantwortet. Der Rechner ist dafür wohl zu klein.`); }
  if (!/dienstag/i.test(antwort)) throw new KiFehler(spr`Das Modell antwortet, aber nicht brauchbar. Nimm lieber das empfohlene.`);
  if (!da.some((m) => m.name.startsWith(VEKTOR))) await holen(adresse, VEKTOR);
  // Ein Dienst, der vorher eingetragen war, gilt nicht mehr, und sein Schlüssel hat hier nichts mehr zu suchen
  if (dienst()) envSetzen({ DENKER_ART: "", DENKER_ADRESSE: "", DENKER_SCHLUESSEL: "" });
  envSetzen({ OLLAMA_DENKER: adresse, DENKER_MODELL: modell, ...(env("OLLAMA_VEKTOR") && env("OLLAMA_DENKER") !== env("OLLAMA_VEKTOR") ? {} : { OLLAMA_VEKTOR: adresse }) });
  // Erst neu starten, wenn die Vektoren da sind, sonst bräche das Laden ab
  const warten = async () => { while (holt && !holt.fehler && holt.prozent < 100) await new Promise((r) => setTimeout(r, 1000)); neustart(); };
  void warten();
  return { modell };
}

// ── Ein KI-Dienst über seine Schnittstelle ──────────────────────────────────

type KiDienst = { id: string; name: string; art: Art; adresse: string; schluessel_seite?: string; daten_seite?: string; daten?: string };
let liste: KiDienst[] | null = null;
/** Die Dienste zur Auswahl, aus seite/kidienste.json. Ein neuer ist ein Eintrag dort, kein Code. Jeder andere geht über seine Adresse. */
export const dienste = (): KiDienst[] =>
  (liste ??= (JSON.parse(readFileSync(new URL(`../seite/kidienste${englisch() ? ".en" : ""}.json`, import.meta.url), "utf8")) as { dienste: KiDienst[] }).dienste);
const dienstName = (d: { adresse: string }) => dienste().find((x) => x.adresse === d.adresse)?.name ?? new URL(d.adresse).host;

/** Was der Dienst mit seiner Ablehnung sagen will, in einem Satz für die Seite. */
export function dienstFehler(status: number, text = ""): string {
  if (status === 401 || status === 403) return spr`Der Dienst nimmt den Schlüssel nicht an.`;
  if (status === 402 || /insufficient_quota|billing|credit|spend/i.test(text)) return spr`Beim Dienst ist kein Guthaben mehr da, oder deine Ausgabengrenze ist erreicht.`;
  if (status === 404) return spr`Dieses Modell gibt es dort nicht.`;
  if (status === 429 || status === 529 || status === 503) return spr`Der Dienst ist gerade überlastet, oder du hast sein Limit erreicht.`;
  if (!status) return spr`Der Dienst antwortet nicht.`;
  let grund = "";
  try { const j = JSON.parse(text); grund = String((Array.isArray(j) ? j[0] : j)?.error?.message ?? j?.message ?? ""); } catch { /* dann ohne */ }
  return spr`Der Dienst lehnt die Anfrage ab (HTTP ${status}).` + (grund ? ` ${grund.slice(0, 160)}` : "");
}

/** Eine Adresse, wie Leute sie schreiben, als Grundadresse der Schnittstelle. Ins Internet geht es nur verschlüsselt. */
export function dienstAdresse(roh: unknown): string {
  const t = String(roh ?? "").trim().replace(/\/(chat\/completions|messages|models)\/?$/, "").replace(/\/+$/, "");
  let u: URL | null = null;
  try { u = new URL(/^https?:\/\//i.test(t) ? t : `${zuHause(`http://${t}`) ? "http" : "https"}://${t}`); } catch { /* unten */ }
  if (!t || !u?.hostname || u.username || u.password) throw new KiFehler(spr`Das ist keine Adresse. So sieht eine aus: https://api.beispiel.de/v1`);
  if (u.protocol === "http:" && !zuHause(u.href)) throw new KiFehler(spr`Ins Internet schickt Alfred deine Daten nur verschlüsselt. Die Adresse muss mit https anfangen.`);
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
}

/** Aus der Wahl auf der Seite der Dienst. Ohne Schlüssel gilt der gespeicherte, wenn es derselbe Dienst ist. */
function gewaehlt(b: Record<string, unknown>): Omit<Dienst, "modell"> {
  const fest = dienste().find((x) => x.id === String(b.dienst ?? "") && x.adresse);
  const adresse = fest?.adresse ?? dienstAdresse(b.adresse), art: Art = fest?.art ?? (/anthropic/i.test(adresse) ? "anthropic" : "openai");
  const alt = dienst(), schluessel = String(b.schluessel ?? "").trim() || (alt?.adresse === adresse ? alt.schluessel : "");
  if (!speicherbar(schluessel) || /\s/.test(schluessel)) throw new KiFehler(spr`Das sieht nicht wie ein Schlüssel aus. Kopier ihn noch einmal, ohne Leerzeichen.`);
  if (!schluessel && !zuHause(adresse)) throw new KiFehler(spr`Trag den Schlüssel ein, den du beim Dienst angelegt hast.`);
  return { art, adresse, schluessel };
}

/** Den Dienst fragen, welche Modelle er hat. Kennt er keine Liste, schreibt der Mensch den Namen selbst hin. */
export async function dienstPruefen(b: Record<string, unknown>) {
  const d = gewaehlt(b);
  // Eigene Server heißen oft nur „rechner:1234“, die Schnittstelle liegt dort unter /v1
  const versuche = d.art === "openai" && !dienste().some((x) => x.adresse === d.adresse) && !/\/v\d/.test(d.adresse) ? [`${d.adresse}/v1`, d.adresse] : [d.adresse];
  let letzter: { status?: number } = {};
  for (const adresse of versuche) {
    try { return { ...ohneSchluessel({ ...d, adresse }), modelle: await dienstModelle({ ...d, adresse }) }; }
    catch (e) { letzter = e as { status?: number }; }
    if (letzter.status === 401 || letzter.status === 403) throw new KiFehler(dienstFehler(letzter.status));
  }
  if (letzter.status === undefined) throw new KiFehler(spr`Unter ${versuche.at(-1)!} antwortet niemand.`);
  return { ...ohneSchluessel({ ...d, adresse: versuche[0] }), modelle: [] as string[] };
}
const ohneSchluessel = (d: Omit<Dienst, "modell">) => ({ adresse: d.adresse, name: dienstName(d), zuHause: zuHause(d.adresse) });

// Die Probe vor dem Speichern: Kann das Modell, was Alfred den ganzen Tag braucht? Antworten, eine Form ausfüllen und ein Werkzeug rufen. Die
// Sätze sind erfunden, hier geht noch nichts von dem Menschen hinaus
const FORM = { type: "object", properties: { art: { type: "string", enum: ["Termin", "Aufgabe"] }, tag: { type: "string", description: "der Wochentag" } }, required: ["art", "tag"] };
const WECKER = { type: "function" as const, function: { name: "wecker_stellen", description: "Stellt einen Wecker.", parameters: { type: "object" as const, properties: { uhrzeit: { type: "string", description: "HH:MM" } }, required: ["uhrzeit"] } } };
async function probe(d: Dienst): Promise<number> {
  const beginn = Date.now();
  const frage = async (system: string, satz: string, mehr: object) => {
    let r: Response;
    try { r = await dienstChat({ messages: [{ role: "system", content: system }, { role: "user", content: satz }], options: { temperature: 0, num_predict: 200 }, ...mehr }, AbortSignal.timeout(60_000), d); }
    catch (e) { log("KI-Dienst, Probe:", (e as Error).message); throw new KiFehler((e as Error).name === "TimeoutError" ? spr`Das Modell hat eine Minute lang nicht geantwortet.` : dienstFehler(0)); }
    if (!r.ok) throw new KiFehler(dienstFehler(r.status, await r.text()));
    return ((await r.json()) as { message: { content: string; tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[] } }).message;
  };
  const tag = await frage("Antworte auf Deutsch.", "Welcher Tag kommt nach Montag? Antworte nur mit dem Wort.", {});
  if (!/dienstag/i.test(tag.content)) throw new KiFehler(spr`Das Modell antwortet, aber nicht brauchbar. Nimm ein größeres.`);
  const form = await frage("Ordne den Satz ein. Antworte als JSON in einer Zeile.", "Am Freitag um 10 Uhr zum Zahnarzt.", { format: FORM });
  let f: { art?: string; tag?: string } = {};
  try { f = JSON.parse(antwortLesen(form.content, FORM)); } catch { /* unten */ }
  if (f.art !== "Termin" || !/freitag/i.test(f.tag ?? "")) throw new KiFehler(spr`Das Modell hält sich nicht an die Form, die Alfred braucht. Nimm ein anderes.`);
  const ruf = (await frage("Du stellst Wecker mit dem Werkzeug.", "Weck mich um 7 Uhr.", { tools: [WECKER] })).tool_calls?.[0]?.function;
  if (ruf?.name !== "wecker_stellen" || !/7/.test(String(ruf.arguments.uhrzeit ?? ""))) throw new KiFehler(spr`Das Modell kann keine Werkzeuge benutzen. Ohne das kann Alfred nichts für dich tun. Nimm ein anderes.`);
  return (Date.now() - beginn) / 3000;
}

/** Das Modell beim Dienst ausprobieren und speichern. Steht der Dienst nicht im eigenen Netz, nur mit dem Ja des Menschen. */
export async function dienstSetzen(b: Record<string, unknown>, neustart: () => void = () => setTimeout(() => process.exit(0), 1500)) {
  const d = { ...gewaehlt(b), modell: String(b.modell ?? "").trim() };
  if (!d.modell || !speicherbar(d.modell)) throw new KiFehler(spr`Wähl ein Modell aus.`);
  if (!zuHause(d.adresse) && b.einverstanden !== true) throw new KiFehler(spr`Setz erst den Haken: Es sind deine Daten, die dann zu diesem Dienst gehen.`);
  const sekunden = await probe(d);
  // Das bisherige Ollama rechnete vielleicht auch die Vektoren. Das übernimmt der kleine Dienst aus dem Paket, sonst hinge Alfred weiter an ihm
  envSetzen({ DENKER_ART: d.art, DENKER_ADRESSE: d.adresse, DENKER_SCHLUESSEL: d.schluessel, DENKER_MODELL: d.modell,
    ...(env("OLLAMA_VEKTOR") && env("OLLAMA_VEKTOR") === env("OLLAMA_DENKER") ? { OLLAMA_VEKTOR: "" } : {}) });
  neustart();
  return { modell: d.modell, name: dienstName(d), sekunden: Math.round(sekunden * 10) / 10 };
}

// ── Was der Dienst zu tun hatte ─────────────────────────────────────────────
type Menge = { gelesen: number; geschrieben: number; fragen: number };
/** Den Verbrauch des Tages festhalten (jede Runde, haupt.ts). Aufgehoben wird eine Woche. */
export async function verbrauchMerken(): Promise<Record<string, Menge>> {
  const neu = verbrauchAbholen(), tag = heute(), alt = (await merkerLesen<Record<string, Menge>>("ki_verbrauch")) ?? {};
  if (!neu.fragen) return alt;
  const a = alt[tag] ?? { gelesen: 0, geschrieben: 0, fragen: 0 };
  const alle = { ...alt, [tag]: { gelesen: a.gelesen + neu.gelesen, geschrieben: a.geschrieben + neu.geschrieben, fragen: a.fragen + neu.fragen } };
  const woche = Object.fromEntries(Object.entries(alle).filter(([t]) => t > plusTage(tag, -7)));
  await merkerSetzen("ki_verbrauch", woche);
  return woche;
}
/** Für die Einrichtungsseite: heute, oder null ohne Dienst. */
export async function verbrauchHeute(): Promise<Menge | null> {
  return dienst() ? ((await verbrauchMerken())[heute()] ?? { gelesen: 0, geschrieben: 0, fragen: 0 }) : null;
}
