// Musik am Sprachgerät. Der Anfang ohne Konto ist Internetradio: Alfred sucht einen Sender im freien Verzeichnis
// radio-browser.info, die Brücke holt den Strom und reicht ihn ans Gerät weiter (satellit/ton.py). Hinaus gehen nur der Sendername oder die
// Musikrichtung, wie bei der Suche im Netz. Das Gerät spielt nur FLAC und Opus. Die Brücke wandelt MP3 und AAC unterwegs in FLAC (sonst
// sagt Alfred „ich spiele“, und es bleibt still). Kommt ein Sender trotzdem nicht an, meldet die Brücke das, und
// Alfred sagt es.

import { env, log, spr } from "./grundlagen.ts";
import { ansageLegen, beiMusikFehler, lage, musikWunsch } from "./satellit.ts";
import * as sprache from "./sprache.ts";
import { fuersOhr } from "./sprechweise.ts";

export type Sender = { name: string; url: string; land: string; bitrate: number; beliebt: number; passt: number };
type Roh = { name?: string; url?: string; url_resolved?: string; codec?: string; bitrate?: number; votes?: number; clickcount?: number; lastcheckok?: number; countrycode?: string; tags?: string; hls?: number };
/** Was die Brücke wandeln kann. Ohne HLS: Das ist eine Liste kleiner Dateien, kein durchgehender Strom. */
const ARTEN = new Set(["MP3", "AAC", "AAC+"]);

/** Die Server des Verzeichnisses. Fällt einer aus, nimmt Alfred den nächsten. */
const SERVER = env("RADIO_VERZEICHNIS", "https://de1.api.radio-browser.info,https://de2.api.radio-browser.info,https://fi1.api.radio-browser.info")
  .split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);

/** Brauchbare Sender aus der Antwort des Verzeichnisses, die besten zuerst: läuft, MP3 oder AAC, Adresse mit http. Dann, wie gut er zur
 * Musikrichtung passt: Steht sie im Namen, ist es ein Sender genau dafür; unter wenigen Stichwörtern ein Sender, der vor allem das
 * spielt (sonst kommt auf „Jazz“ ein Sender, bei dem „jazz“ eines von acht Stichwörtern ist). Dann der beliebteste.
 * Unter 64 kbit/s klingt Musik dünn, solche Sender kommen nur, wenn es keine anderen gibt. */
export function senderAus(roh: Roh[], stil = ""): Sender[] {
  const w = stil.toLowerCase().trim();
  const passt = (x: Roh) => {
    if (!w) return 0;
    const tags = String(x.tags ?? "").toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
    return (String(x.name ?? "").toLowerCase().includes(w) ? 2 : 0) + (tags.length <= 4 && tags.some((t) => t.includes(w)) ? 1 : 0);
  };
  const adresse = (x: Roh) => String(x.url_resolved || x.url || "");
  const gut = roh.filter((x) => x.lastcheckok === 1 && ARTEN.has(String(x.codec ?? "").toUpperCase()) && x.hls !== 1 && /^https?:\/\//.test(adresse(x))
    && !/\.(m3u8?|pls)(\?|$)/i.test(adresse(x)) && String(x.name ?? "").trim())
    .map((x) => ({ name: String(x.name).trim().replace(/\s+/g, " ").slice(0, 80), url: String(x.url_resolved || x.url), land: String(x.countrycode ?? ""), bitrate: Number(x.bitrate) || 0,
      beliebt: Number(x.clickcount) || Number(x.votes) || 0, passt: passt(x) }));
  const duenn = (s: Sender) => s.bitrate > 0 && s.bitrate < 64;
  return gut.sort((a, b) => Number(duenn(a)) - Number(duenn(b)) || b.passt - a.passt || b.beliebt - a.beliebt);
}

async function suche(feld: "name" | "tag", wert: string): Promise<Sender[]> {
  const q = new URLSearchParams({ [feld]: wert, hidebroken: "true", order: "clickcount", reverse: "true", limit: "50" });
  for (const s of SERVER) {
    try {
      const r = await fetch(`${s}/json/stations/search?${q}`, { headers: { "user-agent": "Alfred/1.0" }, signal: AbortSignal.timeout(8000) });
      if (r.ok) return senderAus(await r.json() as Roh[], feld === "tag" ? wert : "");
    } catch (e) { log("Radio-Verzeichnis:", (e as Error).message); }
  }
  throw new Error(spr`Das Radio-Verzeichnis antwortet nicht.`);
}

/** Einen Sender finden: zuerst nach dem Namen, den Kim nennt, dann nach der Musikrichtung. */
export async function senderFinden(name: string, stil: string): Promise<Sender | null> {
  if (name) { const n = await suche("name", name); if (n.length) return n[0]; }
  if (stil) { const t = await suche("tag", stil.toLowerCase()); if (t.length) return t[0]; }
  // Nennt Kim eine Richtung als Namen („Spiel Jazz“), steht sie oft im Namen eines Senders
  if (!name && stil) { const n = await suche("name", stil); if (n.length) return n[0]; }
  return null;
}

/** Das Werkzeug „musik“ (kern.ts). Gibt Alfreds Antwort zurück. */
export async function musikTun(tun: string, name: string, stil: string): Promise<string> {
  const l = lage();
  if (!l.da) return spr`Das Sprachgerät ist gerade nicht verbunden, da kann ich nichts abspielen.`;
  if (tun === "stoppen") {
    if (!l.musik) return spr`Es läuft gerade keine Musik.`;
    musikWunsch({ aus: true });
    return spr`Die Musik ist aus.`;
  }
  if (!name && !stil) return spr`Was möchtest du hören? Nenn mir einen Sender oder eine Musikrichtung.`;
  let s: Sender | null;
  try { s = await senderFinden(name.slice(0, 60), stil.slice(0, 40)); } catch { return spr`Das Radio-Verzeichnis erreiche ich gerade nicht.`; }
  if (!s) return spr`Einen Sender für ${name || stil} finde ich nicht. Nenn mir einen anderen.`;
  log(`Musik: ${s.name} (${s.land || "?"}, ${s.bitrate || "?"} kbit/s)`);
  musikWunsch({ url: s.url, name: s.name });
  return spr`Gern, ich spiele ${s.name}.`;
}

/** Was Alfred sagt, wenn ein Sender nicht ankam. Er hatte „ich spiele …“ gesagt, also sagt er auch, dass es nicht geklappt hat. */
export const fehlerSatz = (name: string) => spr`${name} kommt leider nicht an. Soll ich einen anderen Sender suchen?`;

beiMusikFehler(async (name) => {
  log(`Musik: ${name} kam am Gerät nicht an.`);
  const satz = fehlerSatz(name);
  try { ansageLegen(satz, sprache.wav(await sprache.sprechen(fuersOhr(satz))).toString("base64")); } catch (e) { log("Musik:", (e as Error).message); }
});
