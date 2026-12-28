// Hören und Sprechen. Beides bleibt im Haus: Die Spracherkennung (Whisper) und die Stimme (Piper) sind fertige Dienste
// neben Alfred (compose.yaml, Profil "sprache"). Alfred redet mit ihnen über das Wyoming-Protokoll (TCP, ohne Tür nach außen).
// Fehlen die Dienste, bleibt Alfred stumm und taub. Alles andere läuft weiter.
import { connect } from "node:net";
import { englisch, env, log, merkerLesen, merkerSetzen, mitName, spr } from "./grundlagen.ts";
import { Hinweis } from "./einrichten.ts";
import { geist } from "./sprechweise.ts";

const OHR = () => env("OHR_ADRESSE", "ohr:10300");
const STIMME = () => env("STIMME_ADRESSE", "stimme:10200");
/** Die Sprache zum Hören und Sprechen: Alfreds Sprache, außer jemand hat SPRACHE_SPRACHE gesetzt. */
const SPRACHE = () => env("SPRACHE_SPRACHE") || (englisch() ? "en" : "de");
const passt = (stimme: string) => stimme.toLowerCase().startsWith(SPRACHE().toLowerCase());
/** Womit Alfred spricht, solange niemand eine Stimme gewählt hat. */
const VORGABE_STIMME = () => (passt(env("STIMME")) ? env("STIMME") : englisch() ? "en_GB-alan-medium" : "de_DE-thorsten-high");

type Ereignis = { type: string; data: Record<string, unknown>; payload: Buffer };

/** Ein Wyoming-Ereignis: eine Zeile JSON, danach die Angaben als JSON und der Ton als Bytes. */
function paket(type: string, data: Record<string, unknown> = {}, payload?: Buffer): Buffer {
  const angaben = Object.keys(data).length ? Buffer.from(JSON.stringify(data)) : null;
  const kopf = JSON.stringify({
    type, version: "1.5.4",
    ...(angaben ? { data_length: angaben.length } : {}),
    ...(payload?.length ? { payload_length: payload.length } : {}),
  }) + "\n";
  return Buffer.concat([Buffer.from(kopf), angaben ?? Buffer.alloc(0), payload ?? Buffer.alloc(0)]);
}

/** Liest so viele ganze Ereignisse wie möglich vom Anfang des Puffers. Gibt sie und den Rest zurück. */
export function ereignisseLesen(puffer: Buffer): { ereignisse: Ereignis[]; rest: Buffer } {
  const ereignisse: Ereignis[] = [];
  for (;;) {
    const zeile = puffer.indexOf(0x0a);
    if (zeile < 0) break;
    const kopf = JSON.parse(puffer.subarray(0, zeile).toString("utf8")) as { type: string; data?: Record<string, unknown>; data_length?: number; payload_length?: number };
    const dl = kopf.data_length ?? 0, pl = kopf.payload_length ?? 0;
    if (puffer.length < zeile + 1 + dl + pl) break;
    const data = { ...(kopf.data ?? {}), ...(dl ? JSON.parse(puffer.subarray(zeile + 1, zeile + 1 + dl).toString("utf8")) : {}) };
    ereignisse.push({ type: kopf.type, data, payload: Buffer.from(puffer.subarray(zeile + 1 + dl, zeile + 1 + dl + pl)) });
    puffer = puffer.subarray(zeile + 1 + dl + pl);
  }
  return { ereignisse, rest: puffer };
}

/** Ein Gespräch mit einem Dienst: Ereignisse hinschicken und lesen, bis `fertig` Ja sagt. */
function wyoming(ziel: string, pakete: Buffer[], fertig: (e: Ereignis) => boolean, sekunden: number): Promise<Ereignis[]> {
  const m = /^(?:tcp:\/\/)?([^:/\s]+):(\d+)$/.exec(ziel.trim());
  if (!m) return Promise.reject(new Error(`Adresse „${ziel}“ ist keine wie rechner:port`));
  return new Promise((ja, nein) => {
    const alle: Ereignis[] = [];
    let puffer: Buffer = Buffer.alloc(0);
    let aus = false;
    const leitung = connect({ host: m[1], port: Number(m[2]) });
    const ende = (fehler?: Error) => {
      if (aus) return;
      aus = true;
      clearTimeout(uhr);
      leitung.destroy();
      if (fehler) nein(fehler); else ja(alle);
    };
    const uhr = setTimeout(() => ende(new Error(`keine Antwort von ${ziel} nach ${sekunden} s`)), sekunden * 1000);
    leitung.on("connect", () => { for (const p of pakete) leitung.write(p); });
    leitung.on("data", (teil: Buffer) => {
      try {
        const gelesen = ereignisseLesen(Buffer.concat([puffer, teil]));
        puffer = gelesen.rest;
        for (const e of gelesen.ereignisse) {
          alle.push(e);
          if (e.type === "error") return ende(new Error(String(e.data.text ?? "Fehler im Dienst")));
          if (fertig(e)) return ende();
        }
      } catch (e) { ende(e as Error); }
    });
    leitung.on("error", (e) => ende(new Error(`${ziel} ist nicht erreichbar (${(e as NodeJS.ErrnoException).code ?? e.message})`)));
    leitung.on("close", () => ende(new Error(`${ziel} hat aufgelegt`)));
  });
}

// ── Ton ─────────────────────────────────────────────────────────────────────

export type Ton = { pcm: Buffer; rate: number; kanaele: number };   // 16 Bit, little endian

/** Ton als WAV-Datei. */
export function wav(t: Ton): Buffer {
  const kopf = Buffer.alloc(44);
  kopf.write("RIFF", 0); kopf.writeUInt32LE(36 + t.pcm.length, 4); kopf.write("WAVE", 8);
  kopf.write("fmt ", 12); kopf.writeUInt32LE(16, 16); kopf.writeUInt16LE(1, 20); kopf.writeUInt16LE(t.kanaele, 22);
  kopf.writeUInt32LE(t.rate, 24); kopf.writeUInt32LE(t.rate * t.kanaele * 2, 28); kopf.writeUInt16LE(t.kanaele * 2, 32); kopf.writeUInt16LE(16, 34);
  kopf.write("data", 36); kopf.writeUInt32LE(t.pcm.length, 40);
  return Buffer.concat([kopf, t.pcm]);
}

/** Eine WAV-Datei lesen (nur 16 Bit PCM, wie sie die Chat-Seite schickt). */
export function wavLesen(datei: Buffer): Ton {
  if (datei.length < 44 || datei.toString("latin1", 0, 4) !== "RIFF" || datei.toString("latin1", 8, 12) !== "WAVE") throw new Hinweis(spr`Das ist keine Tonaufnahme, die ich lesen kann.`);
  let rate = 0, kanaele = 0, bits = 0, art = 0, pcm: Buffer | null = null;
  for (let ort = 12; ort + 8 <= datei.length;) {
    const name = datei.toString("latin1", ort, ort + 4), laenge = datei.readUInt32LE(ort + 4);
    const inhalt = datei.subarray(ort + 8, Math.min(datei.length, ort + 8 + laenge));
    if (name === "fmt " && inhalt.length >= 16) { art = inhalt.readUInt16LE(0); kanaele = inhalt.readUInt16LE(2); rate = inhalt.readUInt32LE(4); bits = inhalt.readUInt16LE(14); }
    if (name === "data") pcm = inhalt;
    ort += 8 + laenge + (laenge % 2);
  }
  if (!pcm || art !== 1 || bits !== 16 || !rate || kanaele < 1 || kanaele > 2) throw new Hinweis(spr`Das ist keine Tonaufnahme, die ich lesen kann.`);
  return { pcm: pcm.subarray(0, pcm.length - (pcm.length % (kanaele * 2))), rate, kanaele };
}

/** Ton auf das bringen, was die Erkennung braucht: ein Kanal, 16 000 Werte je Sekunde.
 * Beim Herunterrechnen wird über die zusammenfallenden Werte gemittelt. Für Sprache reicht das. */
export function auf16k(werte: Float32Array, rate: number): Buffer {
  const faktor = rate / 16000;
  const n = Math.floor(werte.length / faktor);
  const aus = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const von = Math.floor(i * faktor), bis = Math.max(von + 1, Math.min(werte.length, Math.floor((i + 1) * faktor)));
    let summe = 0;
    for (let j = von; j < bis; j++) summe += werte[j];
    aus.writeInt16LE(Math.round(Math.max(-1, Math.min(1, summe / (bis - von))) * 32767), i * 2);
  }
  return aus;
}

/** 16-Bit-Ton (ein oder zwei Kanäle) als Zahlen zwischen -1 und 1, auf einen Kanal gemischt. */
export function alsWerte(t: Ton): Float32Array {
  const n = Math.floor(t.pcm.length / (2 * t.kanaele));
  const werte = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let summe = 0;
    for (let k = 0; k < t.kanaele; k++) summe += t.pcm.readInt16LE((i * t.kanaele + k) * 2);
    werte[i] = summe / t.kanaele / 32768;
  }
  return werte;
}

/** Eine Sprachnachricht im Format Ogg/Opus (so schickt sie Telegram) in Ton für die Erkennung wandeln. */
export async function oggOpus(datei: Buffer): Promise<Buffer> {
  const { OggOpusDecoder } = await import("ogg-opus-decoder");
  const leser = new OggOpusDecoder();
  await leser.ready;
  try {
    const { channelData, sampleRate } = await leser.decodeFile(new Uint8Array(datei));
    if (!channelData.length || !channelData[0].length) throw new Hinweis(spr`In der Sprachnachricht ist kein Ton.`);
    let mono = channelData[0];
    if (channelData.length > 1) {
      mono = new Float32Array(channelData[0].length);
      for (let i = 0; i < mono.length; i++) mono[i] = (channelData[0][i] + channelData[1][i]) / 2;
    }
    return auf16k(mono, sampleRate);
  } finally { leser.free(); }
}

// ── Hören und Sprechen ──────────────────────────────────────────────────────

const HOECHSTENS = 120;   // Sekunden Ton am Stück

/** Ton (16 Bit, ein Kanal, 16 kHz) in Text. Leerer Text heißt: nichts verstanden. */
export async function hoeren(pcm: Buffer): Promise<string> {
  const sekunden = pcm.length / 32000;
  if (sekunden < 0.3) return "";
  if (sekunden > HOECHSTENS) throw new Hinweis(spr`Das ist zu lang. Ich höre höchstens ${HOECHSTENS / 60} Minuten am Stück zu.`);
  const format = { rate: 16000, width: 2, channels: 1 };
  const pakete = [paket("transcribe", { language: SPRACHE() }), paket("audio-start", format)];
  for (let i = 0; i < pcm.length; i += 16000) pakete.push(paket("audio-chunk", format, pcm.subarray(i, i + 16000)));
  pakete.push(paket("audio-stop"));
  const alle = await wyoming(OHR(), pakete, (e) => e.type === "transcript", 60 + sekunden * 4)
    .catch((e) => { log("Spracherkennung:", (e as Error).message); throw new Hinweis(spr`Die Spracherkennung antwortet gerade nicht.`); });
  const text = String(alle.at(-1)?.data.text ?? "").replace(/\s+/g, " ").trim();
  return geist(text) ? "" : text;
}

let stimmeMerk: { um: number; name: string } | null = null;
/** Welche Stimme Alfred spricht: die auf der Einrichtungsseite gewählte, sonst die aus der Konfiguration (STIMME), sonst die Vorgabe. Eine
 * gewählte in einer anderen Sprache gilt nicht mehr, wenn die Sprache gewechselt hat. */
async function stimmeName(): Promise<string> {
  if (!stimmeMerk || Date.now() - stimmeMerk.um > 60_000) {
    const gewaehlt = await merkerLesen<string>("stimme").catch(() => null);
    stimmeMerk = { um: Date.now(), name: gewaehlt && passt(gewaehlt) ? gewaehlt : VORGABE_STIMME() };
  }
  return stimmeMerk.name;
}

/** Text in Ton, mit Alfreds Stimme (oder zum Anhören mit einer anderen). */
export async function sprechen(text: string, stimme?: string): Promise<Ton> {
  const satz = mitName(text.trim());
  if (!satz) throw new Hinweis(spr`Da ist nichts zu sagen.`);
  const name = stimme || (await stimmeName());
  const alle = await wyoming(STIMME(), [paket("synthesize", { text: satz.slice(0, 1500), ...(name ? { voice: { name } } : {}) })], (e) => e.type === "audio-stop", 90)
    .catch((e) => { log("Stimme:", (e as Error).message); throw new Hinweis(spr`Die Stimme antwortet gerade nicht.`); });
  const start = alle.find((e) => e.type === "audio-start");
  const pcm = Buffer.concat(alle.filter((e) => e.type === "audio-chunk").map((e) => e.payload));
  if (!start || !pcm.length || Number(start.data.width) !== 2) throw new Error(spr`Die Stimme hat keinen brauchbaren Ton geliefert.`);
  return { pcm, rate: Number(start.data.rate), kanaele: Number(start.data.channels) };
}

type Auskunft = { asr?: { models?: { name: string; installed?: boolean }[] }[]; tts?: { voices?: { name: string; installed?: boolean; languages?: string[] }[] }[] };
let lageMerk: { um: number; wert: { hoeren: boolean; sprechen: boolean; modell: string; stimme: string; stimmen: string[] } } | null = null;

/** Sind Erkennung und Stimme da, und welche? Wird eine Minute gemerkt, damit die Einrichtungsseite die Dienste nicht dauernd fragt. */
export async function lage(frisch = false) {
  if (!frisch && lageMerk && Date.now() - lageMerk.um < 60_000) return lageMerk.wert;
  const fragen = async (ziel: string): Promise<Auskunft | null> => {
    try { return (await wyoming(ziel, [paket("describe")], (e) => e.type === "info", 4)).at(-1)!.data as Auskunft; }
    catch { return null; }
  };
  const [ohr, stimme] = await Promise.all([fragen(OHR()), fragen(STIMME())]);
  const modelle = (ohr?.asr ?? []).flatMap((a) => a.models ?? []);
  const stimmen = (stimme?.tts ?? []).flatMap((t) => t.voices ?? []);
  // Zur Wahl stehen die Stimmen in Alfreds Sprache
  const passend = stimmen.filter((x) => (x.languages ?? []).some((s) => s.toLowerCase().startsWith(SPRACHE().toLowerCase()))).map((x) => x.name).sort();
  const wert = {
    hoeren: !!ohr, sprechen: !!stimme,
    modell: (modelle.find((x) => x.installed) ?? modelle[0])?.name ?? "",
    stimme: stimme ? (await stimmeName()) || passend[0] || "" : "",
    stimmen: passend,
  };
  lageMerk = { um: Date.now(), wert };
  return wert;
}

/** Eine andere Stimme wählen (eine aus der Liste des Dienstes). Sie gilt sofort, ohne Neustart. */
export async function stimmeSetzen(roh: unknown) {
  const name = String(roh ?? "").trim();
  const l = await lage(true);
  if (!l.sprechen) throw new Hinweis(spr`Die Stimme antwortet gerade nicht.`);
  if (!l.stimmen.includes(name)) throw new Hinweis(spr`Diese Stimme kennt Alfred nicht.`);
  await merkerSetzen("stimme", name);
  stimmeMerk = null;
  lageMerk = null;
  return lage(true);
}
