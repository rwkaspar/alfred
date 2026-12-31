// Musik am Sprachgerät. Der Anfang ohne Konto ist Internetradio: Alfred sucht einen Sender im freien Verzeichnis
// radio-browser.info, die Brücke holt den Strom und reicht ihn ans Gerät weiter (satellit/ton.py). Hinaus gehen nur der Sendername oder die
// Musikrichtung, wie bei der Suche im Netz. Das Gerät spielt nur FLAC und Opus. Die Brücke wandelt MP3 und AAC unterwegs in FLAC (sonst
// sagt Alfred „ich spiele“, und es bleibt still). Kommt ein Sender trotzdem nicht an, meldet die Brücke das, und
// Alfred sagt es.

import { englisch, env, log, merkerLesen, merkerSetzen, spr } from "./grundlagen.ts";
import { klingtDarin, klingtWie } from "./klang.ts";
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
 * Unter 64 kbit/s klingt Musik dünn, solche Sender kommen nur, wenn es keine anderen gibt. Ebenso Sender, die sich mit Zeichen vor dem
 * Namen oder allen Musikrichtungen darin nach vorn mogeln („### Top 100, Pop, Rock, Jazz“). */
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
  const mogelt = (s: Sender) => /^[^\p{L}\p{N}]/u.test(s.name) || s.name.length > 45;
  return gut.sort((a, b) => Number(duenn(a)) - Number(duenn(b)) || Number(mogelt(a)) - Number(mogelt(b)) || b.passt - a.passt || b.beliebt - a.beliebt);
}

async function fragen(q: Record<string, string>): Promise<Roh[]> {
  const was = new URLSearchParams({ ...q, hidebroken: "true", order: "clickcount", reverse: "true" });
  for (const s of SERVER) {
    try {
      const r = await fetch(`${s}/json/stations/search?${was}`, { headers: { "user-agent": "Alfred/1.0" }, signal: AbortSignal.timeout(8000) });
      if (r.ok) return await r.json() as Roh[];
    } catch (e) { log("Radio-Verzeichnis:", (e as Error).message); }
  }
  throw new Error(spr`Das Radio-Verzeichnis antwortet nicht.`);
}

/** Die beliebtesten Sender in Kims Sprache, einen Tag lang gemerkt: für Namen, die das Gehör verstümmelt hat, und damit auf „Pop“ ein Sender
 * kommt, den man hier kennt. */
let bekannt: { liste: Roh[]; um: number } | null = null;
async function bekannte(): Promise<Roh[]> {
  if (bekannt && Date.now() - bekannt.um < 24 * 3_600_000) return bekannt.liste;
  try { bekannt = { liste: await fragen({ language: englisch() ? "english" : "german", limit: "700" }), um: Date.now() }; } catch { return bekannt?.liste ?? []; }
  return bekannt.liste;
}

/** Steht der Name als ganzes Wort im Sendernamen? Das Verzeichnis sucht auch mitten im Wort, auf „X“ kam so „Fox News“. Leerzeichen sind
 * egal („SWR 3“ und „SWR3“). */
export function heisst(sender: string, name: string): boolean {
  const teile = name.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  return !!teile && new RegExp(`(^|[^\\p{L}\\p{N}])${teile.join("[^\\p{L}\\p{N}]*")}($|[^\\p{L}\\p{N}])`, "u").test(sender.toLowerCase());
}
/** Der Name zum Aussprechen: ohne das, was Sender dahinter hängen („ORF Hitradio Ö3 | HQ“), und ohne die Zeichen davor, mit denen sich
 * manche im Verzeichnis nach oben mogeln („+++ Hits“). */
export const kurzname = (s: { name: string }): string => s.name.replace(/^[^\p{L}\p{N}]+/u, "").split(/[|(@]/)[0].replace(/[\s,;:–-]+$/, "") || s.name;

/** So ruft man ihn: „Bayern 1 Oberbayern“ sagt niemand. */
const gerufen = (s: { name: string }): string => kurzname(s).split(/\s+/).slice(0, 2).join(" ");

/** Einen Sender nach seinem Namen finden: erst wörtlich, dann nach dem Klang. */
async function nachName(name: string, auchKlang: boolean): Promise<Sender | null> {
  const eng = name.replace(/\s+/g, "");
  for (const n of new Set([name, eng])) {
    const t = senderAus((await fragen({ name: n, limit: "50" })).filter((x) => heisst(String(x.name ?? ""), name)));
    if (t.length) return t[0];
  }
  return auchKlang ? klingtWie(name, senderAus(await bekannte()), kurzname) : null;
}

/** Einen Sender zur Musikrichtung finden: erst unter denen, die man hier kennt, dann überall. „dance pop“ führt kaum einer, „pop“ viele. */
async function nachStil(stil: string): Promise<Sender | null> {
  const woerter = stil.toLowerCase().trim().split(/\s+/).filter(Boolean);
  for (const w of new Set([woerter.join(" "), ...woerter.reverse()])) {
    if (!w) continue;
    const hier = senderAus(await bekannte(), w).filter((s) => s.passt > 0);
    if (hier.length) return hier[0];
    const t = senderAus(await fragen({ tag: w, limit: "50" }), w);
    if (t.length) return t[0];
    // Steht die Richtung nur im Namen eines Senders
    const n = senderAus((await fragen({ name: w, limit: "50" })).filter((x) => heisst(String(x.name ?? ""), w)));
    if (n.length) return n[0];
  }
  return null;
}

// Mitten im Satz wird nur unter so vielen gesucht: Mit allen schlug der Vergleich bei jedem zweiten Satz falsch an
const BEKANNTESTE = 100;
/** Welchen Sender Kim mitten im Gespräch gemeint haben könnte, wenn sein Satz fast so klingt („Eier und drei“ für „Bayern 3“). Das Modell
 * bekommt es als Hinweis dazugelegt und entscheidet selbst, ob es um Musik geht (kern.ts). Fehlt die Liste noch, wartet Kim nicht lange darauf. */
export async function senderHinweis(satz: string): Promise<string> {
  if (satz.length > 40) return "";
  const liste = await Promise.race([bekannte(), new Promise<Roh[]>((r) => setTimeout(() => r([]), 1500))]);
  const sender = senderAus(liste), s = klingtWie(satz, sender, kurzname) ?? klingtDarin(satz, sender.slice(0, BEKANNTESTE), gerufen);
  return s ? kurzname(s) : "";
}

/** `satz`: was Kim gesagt hat. Schreibt das Modell den Namen auch falsch, sucht Alfred den Sender im Satz selbst. */
export type MusikWas = { art: string; name: string; stil: string; satz?: string };

/** Das Werkzeug „musik_aus“. */
export function musikAus(): string {
  if (!lage().musik) return spr`Es läuft gerade keine Musik.`;
  musikWunsch({ aus: true });
  return spr`Die Musik ist aus.`;
}

/** Das Werkzeug „musik“ (kern.ts). Gibt Alfreds Antwort zurück. */
export async function musikTun({ art, name, stil, satz = "" }: MusikWas): Promise<string> {
  if (!lage().da) return spr`Das Sprachgerät ist gerade nicht verbunden, da kann ich nichts abspielen.`;
  name = name.trim().slice(0, 60); stil = stil.trim().slice(0, 40);
  let s: Pick<Sender, "name" | "url"> | null = null, statt = false;
  try {
    // „Radio an“, ohne mehr zu sagen: was zuletzt lief, sonst der Sender, den hier die meisten hören
    if (!name && !stil) s = (await merkerLesen<{ name: string; url: string }>("musik_zuletzt").catch(() => null)) ?? senderAus(await bekannte())[0] ?? null;
    if (name && art !== "musikrichtung") s = await nachName(name, art !== "kuenstler");
    if (!s && name && art === "sender" && satz) s = klingtDarin(satz, senderAus(await bekannte()), gerufen);
    // Ein einzelnes Lied gibt das Radio nicht her. Dann wenigstens etwas in der Richtung, und Alfred sagt ehrlich, dass es das nicht ist
    if (!s && stil && (art !== "sender" || !name)) { s = await nachStil(stil); statt = art === "kuenstler" && !!name; }
  } catch { return spr`Das Radio-Verzeichnis erreiche ich gerade nicht.`; }
  if (!s && art === "kuenstler") return spr`Einzelne Lieder kann ich noch nicht spielen, nur Radio. Nenn mir einen Sender oder eine Musikrichtung.`;
  if (!s) return name || stil ? spr`Einen Sender für ${name || stil} finde ich nicht. Nenn mir einen anderen.` : spr`Was möchtest du hören? Nenn mir einen Sender oder eine Musikrichtung.`;
  log(`Musik: ${s.name}`);
  musikWunsch({ url: s.url, name: kurzname(s) });
  void merkerSetzen("musik_zuletzt", { name: kurzname(s), url: s.url }).catch(() => {});
  return statt ? spr`Einzelne Lieder von ${name} kann ich noch nicht spielen, nur Radio. Ich mache dir solange ${kurzname(s)} an.` : spr`Gern, ich spiele ${kurzname(s)}.`;
}

/** Was Alfred sagt, wenn ein Sender nicht ankam. Er hatte „ich spiele …“ gesagt, also sagt er auch, dass es nicht geklappt hat. */
export const fehlerSatz = (name: string) => spr`${name} kommt leider nicht an. Soll ich einen anderen Sender suchen?`;

beiMusikFehler(async (name) => {
  log(`Musik: ${name} kam am Gerät nicht an.`);
  const satz = fehlerSatz(name);
  try { ansageLegen(satz, sprache.wav(await sprache.sprechen(fuersOhr(satz))).toString("base64")); } catch (e) { log("Musik:", (e as Error).message); }
});
