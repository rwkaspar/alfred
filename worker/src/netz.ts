// Alfred sieht im Internet nach: Suche und Wetter.
// Hinaus geht nur, was gesucht wird: die Suchwörter an Alfreds eigene Suchmaschine (SearXNG, Dienst "suche"), die sie an
// mehrere Suchmaschinen weiterreicht, und beim Wetter der Ort an Open-Meteo. Nie etwas aus Kims Unterlagen oder Gedächtnis.
// Abschaltbar: ALFRED_INTERNET=aus (so ist es ohne Eintrag).
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { env, log, merkerLesen, merkerSetzen, spr, wochentagName, gebiet, englisch, datumKurz, uhrText } from "./grundlagen.ts";

export const imNetzErlaubt = () => /^(an|ja|1)$/i.test(env("ALFRED_INTERNET", "aus").trim());
const SUCHE = () => env("SUCHE_ADRESSE", "suche:8080");

export type Treffer = { nr: number; titel: string; url: string; quelle: string; datum: string; text: string };

/** Wie viel von einer Seite das Modell zu lesen bekommt. Jedes Zeichen kostet Lesezeit (rund 4 Zeichen je Wortteil). */
const SEITE_ZEICHEN = 1000, AUSZUG_ZEICHEN = 250;

/** Kims eigener Name geht nie mit einer Suche hinaus. Die Vorgabe verbietet Namen, aber darauf ist kein Verlass: Als Kims Name zählt, was
 * im Anfang der Mailadresse steht („erika.beispiel@…“): Ein Suchwort, das darin vorkommt,
 * fällt weg. */
export function ohneEigenenNamen(suche: string, adresse = env("MAIL_USER", "")): string {
  const lokal = adresse.split("@")[0].toLowerCase().replace(/[^a-zäöüß]/g, "");
  if (lokal.length < 4) return suche.trim();
  return suche.split(/\s+/).filter((w) => { const k = w.toLowerCase().replace(/[^a-zäöüß]/g, ""); return !(k.length >= 4 && lokal.includes(k)); }).join(" ").trim();
}

/** Die Suchmaschinen antworten nicht (gesperrt wegen zu vieler Anfragen, zu langsam). */
export class SucheStumm extends Error { constructor(wer: string) { super(`Suche antwortet nicht: ${wer.slice(0, 200)}`); } }

/** Die Suchwörter an Alfreds Suchmaschine. Die besten Treffer, höchstens zwei von derselben Seite. Von den ersten beiden holt
 * Alfred die Seite selbst und nimmt die Stelle, die am besten zur Frage passt: Die kurzen Auszüge der Suchmaschinen sagen bei
 * Nachrichten oft nur "Aktuelle Nachrichten aus Deutschland". */
export async function imNetzSuchen(roh: string, anzahl = 5, seiten = 2): Promise<Treffer[]> {
  const suche = ohneEigenenNamen(roh);
  if (suche !== roh.trim()) log("Netzsuche: eigenen Namen weggelassen");
  if (!suche) return [];
  const r = await fetch(`http://${SUCHE()}/search?format=json&language=${gebiet()}&safesearch=1&q=${encodeURIComponent(suche.slice(0, 200))}`,
    { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`Suche: HTTP ${r.status}`);
  const j = await r.json() as { results?: { title?: string; url?: string; content?: string; publishedDate?: string | null }[]; unresponsive_engines?: string[][] };
  // Kein Treffer, weil die Suchmaschinen gerade nicht antworten, ist etwas anderes als „dazu gibt es nichts“
  if (!j.results?.length && j.unresponsive_engines?.length) throw new SucheStumm(j.unresponsive_engines.map((e) => e.join(" ")).join(", "));
  const proSeite = new Map<string, number>(), aus: Treffer[] = [];
  for (const x of j.results ?? []) {
    if (aus.length >= anzahl || !x.url) continue;
    let quelle: string;
    try { quelle = new URL(x.url).hostname.replace(/^www\./, ""); } catch { continue; }
    if ((proSeite.get(quelle) ?? 0) >= 2) continue;
    proSeite.set(quelle, (proSeite.get(quelle) ?? 0) + 1);
    aus.push({ nr: aus.length + 1, titel: glatt(x.title ?? "").slice(0, 150), url: x.url, quelle, datum: String(x.publishedDate ?? "").slice(0, 10),
      text: glatt(x.content ?? "").slice(0, AUSZUG_ZEICHEN) });
  }
  await Promise.all(aus.slice(0, seiten).map(async (t) => {
    try {
      const stelle = passendeStelle(seitenText(await seiteHolen(t.url, 3000)), suche);
      if (stelle.length > t.text.length) t.text = stelle;
    } catch (e) { log(`Seite von ${t.quelle} nicht geholt:`, (e as Error).message); }
  }));
  return aus;
}

/** Die Treffer als flache Liste für das Modell. */
export function netzBlock(treffer: Treffer[]): string {
  return "IM NETZ GEFUNDEN:\n" + (treffer.length
    ? treffer.map((t) => `[${t.nr}] ${t.titel} (${t.quelle}${t.datum ? `, ${t.datum}` : ""})\n${t.text}`).join("\n\n")
    : "nichts");
}

// --- Seiten holen und lesen ---

const PRIVAT = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^0\./,
  /^::1$/, /^::$/, /^f[cd]/i, /^fe[89ab]/i, /^::ffff:/i];
/** Eine Adresse im eigenen Netz (Heimnetz, Tailnet, der Rechner selbst)? Dorthin holt Alfred nie eine Seite, auch wenn ein Treffer
 * oder eine Umleitung dorthin zeigt. */
export const privat = (adresse: string): boolean => PRIVAT.some((m) => m.test(adresse));

async function seiteHolen(url: string, ms: number): Promise<string> {
  const bis = AbortSignal.timeout(ms);
  let ziel = new URL(url);
  for (let sprung = 0; sprung < 3; sprung++) {
    if (ziel.protocol !== "https:" || isIP(ziel.hostname.replace(/^\[|\]$/g, "")) || /(^|\.)(localhost|local|lan|home|internal|fritz\.box)$/i.test(ziel.hostname)) {
      throw new Error("Adresse nicht erlaubt");
    }
    const adressen = await lookup(ziel.hostname, { all: true });
    if (!adressen.length || adressen.some((a) => privat(a.address))) throw new Error("Adresse nicht erlaubt");
    const r = await fetch(ziel, { redirect: "manual", signal: bis, headers: { "user-agent": "Mozilla/5.0 (compatible; Alfred)", "accept-language": englisch() ? `${gebiet()},en;q=0.9` : "de-DE,de;q=0.9,en;q=0.5" } });
    const weiter = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && weiter) { void r.body?.cancel().catch(() => {}); ziel = new URL(weiter, ziel); continue; }
    const art = r.headers.get("content-type") ?? "";
    if (!r.ok || !/text\/html|application\/xhtml/i.test(art)) { void r.body?.cancel().catch(() => {}); throw new Error(`HTTP ${r.status} ${art.split(";")[0]}`); }
    const leser = r.body!.getReader(), teile: Uint8Array[] = [];
    let n = 0;
    while (n < 1_500_000) { const { done, value } = await leser.read(); if (done) break; teile.push(value); n += value.length; }
    void leser.cancel().catch(() => {});
    const roh = Buffer.concat(teile);
    const satz = art.match(/charset=["']?([\w-]+)/i)?.[1] ?? roh.toString("latin1", 0, 2000).match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
    try { return new TextDecoder(satz).decode(roh); } catch { return new TextDecoder("utf-8").decode(roh); }
  }
  throw new Error("zu viele Umleitungen");
}

/** Eine Seite aus den Treffern zum gründlichen Lesen (vorhaben.ts): ganz, wenn sie in die Grenze passt, sonst die Absätze, die am besten passen. */
export const seiteLesen = async (url: string, suche: string, grenze: number): Promise<string> => passendeAbsaetze(seitenText(await seiteHolen(url, 8000)), suche, grenze);

/** Die Absätze, die am besten zur Suche passen, in ihrer Reihenfolge, „…“ steht für Ausgelassenes. Ein Wort zählt umso mehr, je seltener es auf
 * der Seite ist: Auf der Seite zum Reisepass steht „Reisepass“ überall, „Gebühren“ nur dort, wo die Gebühren stehen. Am Stück gelesen
 * (passendeStelle) kam er bis dorthin oft nicht. */
export function passendeAbsaetze(text: string, suche: string, grenze: number): string {
  if (text.length <= grenze) return text;
  const absaetze: string[] = [];
  for (const z of text.split("\n")) { const l = absaetze.length - 1; if (l >= 0 && absaetze[l].length + z.length < 500) absaetze[l] += "\n" + z; else absaetze.push(z.slice(0, 1500)); }
  const klein = absaetze.map((a) => a.toLowerCase()), worte = [...new Set(suche.toLowerCase().match(/[a-zäöüß0-9]{4,}/g) ?? [])];
  const wert = klein.map(() => 0);
  for (const w of worte) { const wo = klein.flatMap((a, i) => (a.includes(w) ? [i] : [])); for (const i of wo) wert[i] += 1 / wo.length; }
  const nimm = new Set<number>();
  let n = 0;
  // Zu jedem guten Absatz auch der nächste: Unter der Überschrift steht erst, worum es geht
  for (const i of wert.map((_, i) => i).sort((a, b) => wert[b] - wert[a] || a - b)) for (const k of [i, i + 1]) {
    if (k < absaetze.length && !nimm.has(k) && n + absaetze[k].length + 3 <= grenze) { nimm.add(k); n += absaetze[k].length + 3; }
  }
  return [...nimm].sort((a, b) => a - b).map((i, nr, alle) => (nr && alle[nr - 1] !== i - 1 ? "…\n" : "") + absaetze[i]).join("\n");
}

const BENANNT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä",
  Ouml: "Ö", Uuml: "Ü", szlig: "ß", euro: "€", ndash: "–", mdash: "—", hellip: "…", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  laquo: "«", raquo: "»", deg: "°", eacute: "é", egrave: "è", agrave: "à", copy: "©", shy: "" };
const zeichen = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (ganz, e: string) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " "; }
  return BENANNT[e] ?? ganz;
});
const glatt = (s: string) => zeichen(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** Der lesbare Text einer Seite, Zeile für Zeile: ohne Menüs, Kopf, Fuß, Skripte. Hat die Seite einen Hauptteil (main), nur der. */
export function seitenText(html: string): string {
  let t = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const haupt = t.match(/<main\b[\s\S]*<\/main\s*>/i)?.[0];
  if (haupt && haupt.length > 800) t = haupt;
  t = t.replace(/<(nav|header|footer|aside|form|button|select|dialog)\b[\s\S]*?<\/\1\s*>/gi, " ")
    // Eine Tabellenzeile bleibt eine Zeile, sonst steht der Betrag ohne das da, wofür er gilt. Große Zellen sind Seitenaufbau, keine Tabelle
    .replace(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_, _art: string, zelle: string) => (zelle.length < 400 ? ` ${zelle.replace(/<[^>]+>/g, " ")} | ` : `\n${zelle}\n`))
    .replace(/<\/?(br|p|div|li|ul|ol|h[1-6]|tr|td|th|section|article|blockquote|dd|dt|time|figcaption)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const gesehen = new Set<string>();
  return zeichen(t).split("\n").map((z) => z.replace(/\s+/g, " ").replace(/^[\s|]+|[\s|]+$/g, "").trim())
    // Kurzes sind meist Menüpunkte. Mit einer Zahl darin aber oft das, was man sucht („37,50 Euro“)
    .filter((z) => (z.length >= 20 || (z.length >= 4 && /\d/.test(z))) && !gesehen.has(z) && gesehen.add(z)).join("\n");
}

/** Aus dem Text einer Seite die Stelle, die am besten zur Suche passt: ab der Zeile mit den meisten Suchwörtern, so viele Zeilen,
 * wie in die Grenze passen. Passt keine, der Anfang (bei Nachrichtenseiten die Schlagzeilen). */
export function passendeStelle(text: string, suche: string, grenze = SEITE_ZEICHEN): string {
  const worte = [...new Set(suche.toLowerCase().match(/[a-zäöüß0-9]{4,}/g) ?? [])];
  const zeilen = text.split("\n");
  let beste = 0, punkte = 0;
  zeilen.forEach((z, i) => { const klein = z.toLowerCase(), p = worte.filter((w) => klein.includes(w)).length; if (p > punkte) { punkte = p; beste = i; } });
  let aus = "";
  for (let i = Math.max(0, beste - 1); i < zeilen.length && aus.length < grenze; i++) aus += zeilen[i] + "\n";
  return aus.slice(0, grenze).trim();
}

// --- Wetter (Open-Meteo, ohne Schlüssel; die Daten stehen unter CC BY 4.0, deshalb steht die Quelle unter der Antwort) ---

export type Ort = { name: string; gegend: string; land: string; breite: number; laenge: number; kreis?: string };
export type Wetterdaten = {
  current?: { temperature_2m?: number; weather_code?: number; wind_speed_10m?: number; precipitation?: number };
  daily?: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_sum: number[];
    precipitation_probability_max: (number | null)[]; wind_speed_10m_max: number[]; sunrise: string[]; sunset: string[] };
};

export async function ortFinden(name: string): Promise<Ort | null> {
  return (await orteSuchen(name, 1))[0] ?? null;
}

/** Orte dieses Namens, die bekanntesten zuerst. Hinaus geht nur der Name. */
export async function orteSuchen(name: string, anzahl = 5): Promise<Ort[]> {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name.slice(0, 80))}&count=${anzahl}&language=${englisch() ? "en" : "de"}&format=json`,
    { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(`Ortssuche: HTTP ${r.status}`);
  const treffer = ((await r.json()) as { results?: { name: string; admin1?: string; admin2?: string; country?: string; latitude: number; longitude: number }[] }).results ?? [];
  return treffer.map((x) => ({ name: x.name, gegend: x.admin1 ?? "", kreis: x.admin2 ?? "", land: x.country ?? "", breite: x.latitude, laenge: x.longitude }));
}

// ── Wohnort ── Eingestellt am Brett unter Einstellungen. Gespeichert wird der gewählte Treffer mit seiner Lage: Bei Orten mit gleichem
// Namen bleibt es dann der richtige. Ohne Eintrag gilt ALFRED_ORT aus der Zugangs-Datei (so war es vorher).

/** Ein Ort, wie ihn die Seite schickt: nur Name, Gegend, Land und Lage, alles geprüft. */
export function ortPruefen(roh: unknown): Ort | null {
  if (!roh || typeof roh !== "object") return null;
  const o = roh as Record<string, unknown>;
  const text = (w: unknown) => String(w ?? "").replace(/[\x00-\x1f<>]/g, "").trim().slice(0, 80);
  const breite = Number(o.breite), laenge = Number(o.laenge);
  if (!text(o.name) || !Number.isFinite(breite) || !Number.isFinite(laenge) || Math.abs(breite) > 90 || Math.abs(laenge) > 180) return null;
  return { name: text(o.name), gegend: text(o.gegend), kreis: text(o.kreis), land: text(o.land), breite, laenge };
}

export async function wohnort(): Promise<Ort | null> {
  const gespeichert = ortPruefen(await merkerLesen<Ort>("wohnort").catch(() => null));
  if (gespeichert) return gespeichert;
  const name = env("ALFRED_ORT", "").trim();
  return name && imNetzErlaubt() ? ortFinden(name).catch(() => null) : null;
}

/** Den Wohnort setzen (null: keinen). */
export async function wohnortSetzen(roh: unknown): Promise<Ort | null> {
  const ort = roh === null ? null : ortPruefen(roh);
  if (roh !== null && !ort) throw new Error("Ort unbrauchbar");
  await merkerSetzen("wohnort", ort);
  log(ort ? "Wohnort fürs Wetter neu gesetzt." : "Wohnort fürs Wetter entfernt.");
  return ort;
}

export async function wetterHolen(ort: Ort): Promise<Wetterdaten> {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${ort.breite}&longitude=${ort.laenge}&timezone=auto&forecast_days=7`
    + "&current=temperature_2m,weather_code,wind_speed_10m,precipitation"
    + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset",
    { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error(`Wetter: HTTP ${r.status}`);
  return r.json() as Promise<Wetterdaten>;
}

/** Die Wetterschlüssel der WMO in Alltagsworten. */
export function wetterWort(code: number | undefined): string {
  const w: Record<number, string> = { 0: spr`klar`, 1: spr`überwiegend klar`, 2: spr`teils bewölkt`, 3: spr`bedeckt`, 45: spr`Nebel`, 48: spr`Nebel mit Reif`,
    51: spr`leichter Nieselregen`, 53: spr`Nieselregen`, 55: spr`starker Nieselregen`, 56: spr`gefrierender Nieselregen, glatt`, 57: spr`gefrierender Nieselregen, glatt`,
    61: spr`leichter Regen`, 63: spr`Regen`, 65: spr`starker Regen`, 66: spr`gefrierender Regen, glatt`, 67: spr`gefrierender Regen, glatt`,
    71: spr`leichter Schneefall`, 73: spr`Schneefall`, 75: spr`starker Schneefall`, 77: spr`Schneegriesel`, 80: spr`leichte Regenschauer`, 81: spr`Regenschauer`,
    82: spr`heftige Regenschauer`, 85: spr`leichte Schneeschauer`, 86: spr`Schneeschauer`, 95: spr`Gewitter`, 96: spr`Gewitter mit Hagel`, 99: spr`Gewitter mit Hagel` };
  return code === undefined ? spr`unbekannt` : w[code] ?? spr`unbekannt`;
}

/** Maße, wie man sie dort sagt: in den USA Grad Fahrenheit, Meilen und Zoll, in Großbritannien Meilen. Gerechnet wird überall in Celsius. */
const grad = (c: number | undefined | null) => (c === undefined || c === null ? "?" : String(Math.round(gebiet() === "en-US" ? c * 1.8 + 32 : c)));
const tempo = (k: number | undefined | null) => (k === undefined || k === null ? "?" : englisch() ? `${Math.round(k * 0.6214)} mph` : `${Math.round(k)} km/h`);
const nassText = (mm: number) => (gebiet() === "en-US" ? `${Math.max(0.01, Math.round(mm / 0.254) / 100)} in` : `${String(Math.round(mm * 10) / 10).replace(".", englisch() ? "." : ",")} mm`);

const sonne = (t: string) => (gebiet() === "en-US" ? uhrText(t.slice(11)) : t.slice(11));
/** Die Vorhersage als flache Liste, eine Zeile je Tag. `heute` ist Kims Tag (JJJJ-MM-TT). */
export function wetterBlock(ort: Ort, w: Wetterdaten, heute: string): string {
  const zeilen = [spr`WETTER IN ${ort.name}${ort.gegend && ort.gegend !== ort.name ? `, ${ort.gegend}` : ""}${ort.land ? ` (${ort.land})` : ""}:`];
  const c = w.current;
  if (c) zeilen.push(spr`Jetzt: ${grad(c.temperature_2m)} Grad, ${wetterWort(c.weather_code)}, Wind ${tempo(c.wind_speed_10m)}`);
  const d = w.daily;
  for (let i = 0; d && i < d.time.length; i++) {
    const tag = d.time[i], wt = wochentagName(new Date(`${tag}T12:00:00Z`).getUTCDay()), datum = englisch() ? datumKurz(tag).replace(/^\w+ /, "") : `${Number(tag.slice(8))}.${Number(tag.slice(5, 7))}.`;
    const name = tag === heute ? spr`Heute, ${wt}` : i > 0 && d.time[i - 1] === heute ? spr`Morgen, ${wt}` : wt;
    const wahrsch = d.precipitation_probability_max[i];
    const nass = d.precipitation_sum[i] >= 0.2 ? spr`${nassText(d.precipitation_sum[i])} Niederschlag${wahrsch !== null && wahrsch !== undefined ? spr` (Wahrscheinlichkeit ${wahrsch} %)` : ""}`
      : spr`trocken`;
    zeilen.push(spr`${`${name} ${datum}`}: ${grad(d.temperature_2m_min[i])} bis ${grad(d.temperature_2m_max[i])} Grad, ${wetterWort(d.weather_code[i])}, ${nass}, `
      + spr`Wind bis ${tempo(d.wind_speed_10m_max[i])}, Sonne ${sonne(d.sunrise[i])} bis ${sonne(d.sunset[i])} Uhr`);
  }
  return zeilen.join("\n");
}
