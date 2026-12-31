// Gemeinsames: Zugänge, Datenbank, Protokoll, Sprache, Zeit, Vektoren, Merker, Läufe.
import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import pg from "pg";

// date-Spalten als Text "JJJJ-MM-TT" lassen, sonst verschiebt die Zeitzone den Tag
pg.types.setTypeParser(1082, (v: string) => v);

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
export const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(0, 19), ...a);

// ── Zugänge ─────────────────────────────────────────────────────────────────
// Sie stehen in ~/.config/alfred/env (im Container /konfig/env). Die Datei wird neu gelesen, sobald sie sich ändert.
// So kann die Einrichtungsseite Zugänge eintragen, ohne dass der Worker neu gestartet werden muss.

export const ENV_DATEI = process.env.ALFRED_ENV || "/konfig/env";
const ZEILE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
let datei = { geprueft: 0, mtime: -1, werte: {} as Record<string, string> };

function envDatei(): Record<string, string> {
  if (Date.now() - datei.geprueft < 1000) return datei.werte;
  datei.geprueft = Date.now();
  try {
    const mtime = statSync(ENV_DATEI).mtimeMs;
    if (mtime !== datei.mtime) {
      const werte: Record<string, string> = {};
      for (const z of readFileSync(ENV_DATEI, "utf8").split("\n")) {
        const m = z.match(ZEILE);
        if (m) werte[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, "$2");
      }
      datei = { ...datei, mtime, werte };
    }
  } catch { /* keine Datei: dann gilt, was der Container beim Start bekommen hat */ }
  return datei.werte;
}

/** Ein Zugang oder eine Einstellung. Was in der Datei steht, gilt vor dem, was der Container beim Start bekam. */
export function env(name: string, standard = ""): string {
  const d = envDatei();
  return (name in d ? d[name] : process.env[name]) || standard;
}

/** Wo die KI rechnet (OLLAMA_DENKER denkt, OLLAMA_VEKTOR rechnet Vektoren). Das Paket hat dafür keinen Standard, weil es nicht
 * wissen kann, wo der Rechner mit der KI steht. Fehlt der Eintrag, sagt der Fehler das, statt an einer leeren Adresse zu scheitern. */
export function kiAdresse(name: "OLLAMA_DENKER" | "OLLAMA_VEKTOR"): string {
  const a = env(name).trim().replace(/\/+$/, "");
  if (!a) throw new Error(`Keine KI eingetragen: ${name} fehlt in ~/.config/alfred/env`);
  return a;
}

/** Was sich in der Zugangs-Datei speichern lässt: alles außer dem einfachen Anführungszeichen und Steuerzeichen. */
export const speicherbar = (wert: string) => !/['\x00-\x1f\x7f]/.test(wert);
/** Werte mit Leerzeichen oder Sonderzeichen (#, $, " …) stehen in einfachen Anführungszeichen. So liest sie auch docker compose wörtlich. */
const alsZeile = (name: string, wert: string) => `${name}=${/^[A-Za-z0-9_.,:@%+\/=-]*$/.test(wert) ? wert : `'${wert}'`}`;

/** Werte in die Zugangs-Datei schreiben. Kommentare und Reihenfolge bleiben, die Datei bleibt nur für den Besitzer lesbar. */
export function envSetzen(neu: Record<string, string>) {
  for (const [name, wert] of Object.entries(neu)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !speicherbar(wert)) throw new Error(`Wert für ${name} lässt sich nicht speichern`);
  }
  let zeilen: string[] = [];
  try { zeilen = readFileSync(ENV_DATEI, "utf8").split("\n"); } catch { /* neue Datei */ }
  const offen = new Map(Object.entries(neu));
  zeilen = zeilen.map((z) => {
    const m = z.match(ZEILE);
    if (!m || !offen.has(m[1])) return z;
    const wert = offen.get(m[1])!;
    offen.delete(m[1]);
    return alsZeile(m[1], wert);
  });
  if (offen.size) {
    while (zeilen.length && zeilen.at(-1) === "") zeilen.pop();
    for (const [name, wert] of offen) zeilen.push(alsZeile(name, wert));
    zeilen.push("");
  }
  const vorlaeufig = `${ENV_DATEI}.neu`;
  writeFileSync(vorlaeufig, zeilen.join("\n"), { mode: 0o600 });
  chmodSync(vorlaeufig, 0o600);
  renameSync(vorlaeufig, ENV_DATEI);
  // sofort neu lesen, auch wenn der Zeitstempel der Datei auf die Millisekunde gleich geblieben ist
  datei.geprueft = 0;
  datei.mtime = -1;
}

// ── Zeit ────────────────────────────────────────────────────────────────────

/** Die Zeitzone des Menschen (ALFRED_ZEITZONE, etwa „Europe/London“). Gilt ab dem Start, die Einrichtung startet Alfred dafür neu. Sie steht
 * auch wörtlich in Datenbankabfragen, deshalb nur, was Intl als Zone kennt und aussieht wie eine. */
export function zeitzoneGueltig(zone: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{1,50}$/.test(zone)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; }
}
export const TZ = zeitzoneGueltig(env("ALFRED_ZEITZONE").trim()) ? env("ALFRED_ZEITZONE").trim() : "Europe/Berlin";
const tagFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ });
const zeitFormat = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// ── In welcher Sprache Alfred redet ─────────────────────────────────────────
// Geschrieben ist Alfred auf Deutsch, auch seine Anweisungen an das Modell. Für einen englischen Menschen (ALFRED_SPRACHE=en, en-GB, en-US)
// bekommt das Modell einen Zusatz und antwortet auf Englisch (denker.ts). Alfreds feste Sätze stehen im Code mit spr`…` davor: Das Tag sucht
// die englische Fassung in sprachen/en.json. Ein Test prüft, dass keine fehlt (sprachen.test.ts).
export const englisch = (): boolean => /^en\b/i.test(env("ALFRED_SPRACHE").trim());
/** Für Datum und Uhrzeit: „en-US“ schreibt „December 6“ und „5:00 PM“, „en-GB“ „6 December“ und „17:00“. */
export const gebiet = (): string => (!englisch() ? "de-DE" : /^en[-_]us$/i.test(env("ALFRED_SPRACHE").trim()) ? "en-US" : "en-GB");
const ENGLISCH: Record<string, string> = (() => {
  try { return JSON.parse(readFileSync(new URL("../sprachen/en.json", import.meta.url), "utf8")); } catch { return {}; }
})();
/** Unter welchem Schlüssel ein Satz im Wörterbuch steht: der deutsche Text, an den Einsetzstellen {0}, {1} … */
export const satzSchluessel = (teile: readonly string[]): string => teile.map((t, i) => (i < teile.length - 1 ? `${t}{${i}}` : t)).join("");
/** Ein fester Satz von Alfred, in der Sprache des Menschen. Auf Deutsch dasselbe wie fest`…`. */
export function spr(teile: TemplateStringsArray, ...werte: unknown[]): string {
  const en = englisch() ? ENGLISCH[satzSchluessel(teile)] : undefined;
  if (en === undefined) return fest(teile, ...werte);
  return en.split(/\{(\d)\}/).map((t, i) => (i % 2 ? String(werte[Number(t)]) : markiert(t))).join("");
}
/** Was das Modell und die Menschen auf Englisch zu einem Tag sagen, in den Wörtern, mit denen Alfred rechnet. */
const TAG_WORT: Record<string, string> = { today: "heute", tonight: "heute", tomorrow: "morgen", "day after tomorrow": "übermorgen", "the day after tomorrow": "übermorgen", monday: "Montag",
  tuesday: "Dienstag", wednesday: "Mittwoch", thursday: "Donnerstag", friday: "Freitag", saturday: "Samstag", sunday: "Sonntag",
  mo: "Montag", di: "Dienstag", mi: "Mittwoch", do: "Donnerstag", fr: "Freitag", sa: "Samstag", so: "Sonntag" };
export const tagWort = (roh: unknown): string => { const w = String(roh ?? "").trim(); return TAG_WORT[w.toLowerCase().replace(/^on /, "")] ?? w; };
const WOCHENTAGE_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], WOCHENTAGE_DE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
/** Welche Wochentage ein Text nennt (0 = Sonntag), ausgeschrieben, „Sa“ oder „Sat“ nur groß und vor einem Datum oder einer Uhrzeit: „so 10 Leute“
 * und „do 3 things“ sind keine Tage. */
export const wochentageIn = (text: string): number[] => [0, 1, 2, 3, 4, 5, 6].filter((n) => new RegExp(`(?<!\\p{L})(${WOCHENTAGE_DE[n]}|${WOCHENTAGE_EN[n]})`, "iu").test(text)
  || new RegExp(`(?<!\\p{L})(${WOCHENTAGE_DE[n].slice(0, 2)}|${WOCHENTAGE_EN[n].slice(0, 3)})\\.?,? (?=\\d{4}-|\\d{1,2}([.:/]\\s?\\d| ?(Uhr|h|am|pm|AM|PM)(?!\\p{L})))`, "u").test(text));
export const wochentagDeutsch = (n: number): string => WOCHENTAGE_DE[n];
/** Ein Datum, das das Modell zu einem Wochentag ausgerechnet hat, liegt um den Jahreswechsel gern genau einen Tag daneben („Sa 2027-01-03“): Es
 * nimmt die Wochentage des alten Jahres, auch wenn der richtige Kalender davor steht. Schreibt das Modell den Wochentag selbst dazu, gilt der
 * Wochentag. Steht er nur im Text des Menschen, entscheidet `gilt`, ob er zu dieser Sache gehört (tagpruefung.ts fragt danach).
 * Ohne Widerspruch bleibt alles, wie es ist. */
export function tagStimmig(roh: string, satz: string, gilt: (tag: number) => boolean = () => false): string {
  return roh.replace(/(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/g, (alles, j: string | undefined, m: string, t: string, t2: string, m2: string, j2: string, stelle: number) => {
    const iso = j ? `${j}-${m}-${t}` : `${j2}-${m2.padStart(2, "0")}-${t2.padStart(2, "0")}`, d = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return alles;
    // Steht die Zahl des Tages im Satz („bis zum 5.“), hat der Mensch das Datum selbst genannt
    if (new RegExp(`(?<!\\d)0?${d.getUTCDate()}(?!\\d)`).test(satz)) return alles;
    const tag = d.getUTCDay(), imSatz = wochentageIn(satz), dabei = wochentageIn(roh.slice(Math.max(0, stelle - 20), stelle + 10));
    if (imSatz.includes(tag) || dabei.includes(tag)) return alles;
    const genannt = dabei.length ? dabei : imSatz;
    const nah = [-1, 1].map((n) => plusTage(iso, n)).filter((x) => genannt.includes(new Date(`${x}T12:00:00Z`).getUTCDay()));
    if (nah.length !== 1) return alles;
    if (!dabei.length && !gilt(new Date(`${nah[0]}T12:00:00Z`).getUTCDay())) return alles;
    return j ? nah[0] : nah[0].split("-").reverse().join(".");
  });
}
/** Der Name eines Wochentags (0 = Sonntag) in der Sprache des Menschen. */
export const wochentagName = (n: number): string => (englisch() ? WOCHENTAGE_EN : WOCHENTAGE_DE)[((n % 7) + 7) % 7];
/** Eine Uhrzeit zum Lesen und Vorlesen: „7:15 Uhr“, auf Englisch „7:15“ oder „7:15 AM“. `kurz` lässt im Deutschen volle Stunden ohne Minuten. */
export function uhrText(zeit: string, kurz = false): string {
  const [h, m] = zeit.split(":").map(Number);
  if (!englisch()) return `${h}${kurz && !m ? "" : `:${String(m).padStart(2, "0")}`} Uhr`;
  if (gebiet() === "en-US") return `${h % 12 || 12}${kurz && !m ? "" : `:${String(m).padStart(2, "0")}`} ${h < 12 ? "AM" : "PM"}`;
  return `${h}:${String(m).padStart(2, "0")}`;
}

// ── Wie der Assistent heißt ───────────────────────────────────────────────
// Der Name ist frei wählbar (Einrichtung). In Alfreds Texten steht „Alfred“; eingesetzt wird der gewählte Name dort,
// wo Text hinausgeht: zum Modell, nach Telegram, in die Stimme, auf die Seiten. Das Weckwort am Sprachgerät bleibt, wie die Software
// des Geräts es kennt.
export const NAME_MUSTER = /^\p{L}[\p{L} .'’-]{0,23}$/u;
export function assistentName(): string {
  const n = env("ALFRED_NAME").trim();
  return NAME_MUSTER.test(n) ? n : "Alfred";
}
/** Wie die Figur auf Brett und Chat aussieht: Herr (mit Bart und Fliege) oder Dame (Dutt, Lippen, Halstuch).
 * Eine eigene Wahl bei der Einrichtung, nicht aus Name oder Stimme geraten. */
export const FIGUREN = ["herr", "dame"] as const;
export type Figur = typeof FIGUREN[number];
export function assistentFigur(): Figur {
  const f = env("ALFRED_FIGUR").trim().toLowerCase();
  return (FIGUREN as readonly string[]).includes(f) ? f as Figur : "herr";
}
// ── Er oder sie ───────────────────────────────────────────────────────────── Mit der Dame sagen die Seiten „sie“, und das Modell ist eine
// britische Hausdame mit derselben Art. Wo Alfreds Texte den Assistenten meinen, steht das Wort in doppelten geschweiften Klammern: {{er}},
// {{Seine}}, {{ein britischer Butler}}. mitName() setzt beim Hinausgehen die Form zur Figur ein (zum Modell, nach Telegram, in die Stimme,
// auf die Seiten). Markiert ist nur, was den Assistenten meint, nie ein „er“ für den Raspberry, einen Schlüssel oder einen Ort.
const ALS_DAME: Record<string, string> = {
  er: "sie", ihn: "sie", ihm: "ihr", sein: "ihr", seine: "ihre", seinen: "ihren", seinem: "ihrem", seiner: "ihrer", seines: "ihres",
  Butler: "Hausdame", "ein Butler": "eine Hausdame", "ein britischer Butler": "eine britische Hausdame",
  "your assistant": "your assistant",
  "ein freundlicher Assistent": "eine freundliche Assistentin", "dein Assistent": "deine Assistentin",
  // Dieselben Wörter in den englischen Sätzen
  he: "she", him: "her", his: "her", himself: "herself", butler: "housekeeper", "a British butler": "a British housekeeper",
};
export const FIGUR_WORT = /\{\{([^{}]{1,40})\}\}/g;
/** Die Form eines markierten Worts für die Figur, oder null, wenn das Wort keins von Alfreds ist. „{{Er}}“ wird „Sie“. */
export function figurWort(wort: string, figur: Figur): string | null {
  if (wort in ALS_DAME) return figur === "dame" ? ALS_DAME[wort] : wort;
  const klein = wort.charAt(0).toLowerCase() + wort.slice(1);
  if (klein === wort || !(klein in ALS_DAME)) return null;
  const neu = figur === "dame" ? ALS_DAME[klein] : klein;
  return neu.charAt(0).toUpperCase() + neu.slice(1);
}
export function mitFigur(text: string, figur = assistentFigur()): string {
  return text.includes("{{") ? text.replace(FIGUR_WORT, (ganz, wort: string) => figurWort(wort, figur) ?? ganz) : text;
}
/** Der Genitiv eines Namens: „Hugos“, „Iris’“. */
const genitiv = (name: string) => (/[sßxz]$/i.test(name) ? `${name}’` : `${name}s`);

// ── Wie der Mensch heißt, für den Alfred arbeitet ───────────────────────── In Alfreds festen Texten, in den Kommentaren und in den Tests
// heißt der Mensch, dem Alfred hilft, „Kim“. In den Texten ist das ein Platzhalter, mit fest`…` markiert: Das Tag setzt um den Namen
// unsichtbare Zeichen (Wortverbinder, U+2060), und mitName() setzt beim Hinausgehen den Namen aus der Einrichtung ein. So trifft es nur
// Alfreds eigene Texte, nie einen Kim in einer Mail oder einem Dokument. Einen Standard gibt es nicht, sonst sagte ein frischer Alfred zu
// jedem „Guten Morgen, Kim“. Ist nichts bestätigt, gilt der Name aus dem Vorschlag der Vorstellung (etwa der Absendername in Gmail), sonst
// „Nutzer“, und Alfred redet niemanden mit Namen an (nameBekannt).
const MARKE = "\u2060";
const MARKIERT = /\u2060(Kim|KIM)(s|S)?\u2060/g;
const OHNE_NAMEN = "Nutzer";
let vorgeschlagen = "";
/** Den Namen aus dem Vorschlag der Vorstellung nehmen, solange keiner bestätigt ist. */
export function nameVorschlagen(name: string) { vorgeschlagen = String(name ?? "").trim(); }
/** Der Name aus der Vorstellung (bestätigt in ALFRED_NUTZER, sonst vorgeschlagen), sonst „Nutzer“. */
export function nutzerName(): string {
  for (const n of [env("ALFRED_NUTZER").trim(), vorgeschlagen]) if (NAME_MUSTER.test(n)) return n;
  return OHNE_NAMEN;
}
/** Weiß Alfred, wie sein Mensch heißt? Sonst spricht er ihn nicht mit Namen an. */
export const nameBekannt = () => nutzerName() !== OHNE_NAMEN;
/** Den Platzhalter in einem festen Text markieren, für Texte ohne fest`…` (die Beschreibungen der Werkzeuge in kern.ts). */
export const markiert = (text: string) => text.replace(/\b(Kim|KIM)(s|S)?\b/g, `${MARKE}$1$2${MARKE}`);
/** Für Alfreds feste Texte: markiert „Kim“ und „Kims“, nicht aber, was in ${…} eingesetzt wird (Mails, Aufgaben, Namen). */
export function fest(teile: TemplateStringsArray, ...werte: unknown[]): string {
  let text = "";
  teile.forEach((teil, i) => {
    text += markiert(teil);
    if (i < werte.length) text += String(werte[i]);
  });
  return text;
}
/** Setzt den Namen des Menschen dort ein, wo Alfreds feste Texte ihn markiert haben. */
export function mitNutzer(text: string, name = nutzerName()): string {
  if (!text.includes(MARKE)) return text;
  return text.replace(MARKIERT, (_, wort: string, s: string | undefined) => {
    const n = s ? genitiv(name) : name;
    return wort === "KIM" ? n.toUpperCase() : n;
  }).replaceAll(MARKE, "");
}

/** Setzt beim Hinausgehen die Namen ein: den des Menschen (mitNutzer) und den gewählten des Assistenten, wo „Alfred“ steht. */
export function mitName(text: string, name = assistentName(), nutzer = nutzerName(), figur = assistentFigur()): string {
  text = mitFigur(mitNutzer(text, nutzer), figur);
  if (name === "Alfred" || !/Alfred|ALFRED/.test(text)) return text;
  const gen = genitiv(name);
  return text.replace(/\bAlfreds\b/g, gen).replace(/\bAlfred\b/g, name)
    .replace(/\bALFREDS\b/g, gen.toUpperCase()).replace(/\bALFRED\b/g, name.toUpperCase());
}

/** Tag in der Zeitzone des Menschen als "JJJJ-MM-TT". */
export const heute = (d = new Date()) => tagFormat.format(d);
/** Uhrzeit dort als "HH:MM". */
export const uhrzeit = (d = new Date()) => zeitFormat.format(d);

export function plusTage(tag: string, n: number): string {
  const d = new Date(tag + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Tage von a bis b (b später = positiv). */
export const tageZwischen = (a: string, b: string) =>
  Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86_400_000);

/** Zeitpunkt für Tag und Uhrzeit in der Zeitzone des Menschen (Sommer- und Winterzeit). Rund um die Umstellung kommen zwei Abstände zur
 * Weltzeit in Frage: Es gilt der, mit dem die Uhr dort wirklich so steht, bei zweien die Winterzeit. */
export function ortszeit(tag: string, zeit = "00:00"): Date {
  const welt = Date.parse(`${tag}T${zeit}:00Z`);
  const abstand = (ms: number) => { const d = new Date(ms); return Date.parse(`${heute(d)}T${uhrzeit(d)}:00Z`) - ms; };
  const moeglich = [...new Set([abstand(welt - 86_400_000), abstand(welt + 86_400_000)])].sort((a, b) => a - b).map((x) => new Date(welt - x));
  return moeglich.find((d) => heute(d) === tag && uhrzeit(d) === zeit) ?? moeglich[0];
}

/** "Di 15.12.", auf Englisch "Tue 15 Dec" */
export function datumKurz(tag: string): string {
  const d = new Date(tag + "T12:00:00Z");
  if (englisch()) return new Intl.DateTimeFormat(gebiet(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d).replace(",", "");
  const wt = new Intl.DateTimeFormat("de-DE", { weekday: "short", timeZone: "UTC" }).format(d).replace(".", "");
  return `${wt} ${d.getUTCDate()}.${d.getUTCMonth() + 1}.`;
}

const WT_KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const wochentag = (d: string) => new Date(d + "T12:00:00Z").getUTCDay();

/** Die nächsten Wochen als Kalender, eine Zeile je Woche. Aus ihm nennt das Modell den Tag selbst. Früher schrieb es Ausdrücke wie
 * „nächste Woche“, und der Code kannte eine Liste davon. Eine Liste von Ausdrücken wäre nie vollständig. Mit dem Kalender vor Augen
 * versteht das Modell auch „nach Weihnachten“ oder „Anfang Januar“. */
export function kalenderBlock(tag: string, wochen = 4): string {
  const montag = plusTage(tag, -((wochentag(tag) + 6) % 7));
  const name = ["diese Woche", "nächste Woche", "übernächste Woche"];
  const zeilen: string[] = [];
  for (let w = 0; w < wochen; w++) {
    const tage: string[] = [];
    for (let i = 0; i < 7; i++) {
      const d = plusTage(montag, w * 7 + i);
      // Der Tag in einer, zwei, drei Wochen steht dabei: In der Probe zählte das Modell bei „um zwei Wochen“ falsch
      const n = tageZwischen(tag, d);
      if (n > 0) tage.push(`${WT_KURZ[wochentag(d)]} ${d}${n === 1 ? " (morgen)" : n % 7 === 0 ? ` (in ${n === 7 ? "einer Woche" : `${n / 7} Wochen`})` : ""}`);
    }
    if (tage.length) zeilen.push(`${name[w] ?? `Woche ab ${datumKurz(plusTage(montag, w * 7))}`}: ${tage.join(", ")}`);
  }
  return `KALENDER (heute ist ${WT_KURZ[wochentag(tag)]} ${tag}):\n${zeilen.join("\n")}`;
}

/** "Sonntag, 6. Dezember", auf Englisch "Sunday 6 December" oder "Sunday, December 6" */
export const datumLang = (tag: string) =>
  new Intl.DateTimeFormat(gebiet(), { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(tag + "T12:00:00Z"));

// ── Vektoren (bge-m3) ───────────────────────────────────────

/** Abstand zweier Vektoren (1 − Kosinus): 0 heißt gleich. */
export function abstand(a: number[], b: number[]): number {
  let s = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2; }
  return x && y ? 1 - s / Math.sqrt(x * y) : 1;
}

/** Ohne Ollama rechnet sie der kleine Dienst aus dem Paket (vektoren/ in compose.yaml), mit demselben Modell. */
const HIER = () => env("VEKTOR_HIER", "http://vektoren:8080").replace(/\/+$/, "");
/** Wie weit der kleine Dienst ist: "weg", "unloaded" (wartet), "loading" (holt oder lädt das Modell), "loaded" oder "sleeping". */
export async function vektorenStand(): Promise<string> {
  try {
    const l = (await (await fetch(`${HIER()}/v1/models`, { signal: AbortSignal.timeout(2000) })).json()) as { data?: { status?: { value?: string } }[] };
    return l.data?.[0]?.status?.value ?? "loaded";
  } catch { return "weg"; }
}
let hierBereit = false;
/** Beim ersten Mal holt der Dienst sein Modell (gut 600 MB). Darauf wartet keine Frage: Bis es da ist, sucht Alfred ohne Vektoren, und was
 * hereinkommt, holt er nach (vektorenNachholen). In kleinen Stücken, damit eine Frage nicht hinter einem langen Brief wartet. */
async function vektorenHier(texte: string[]): Promise<number[][]> {
  if (!hierBereit && (await vektorenStand()) === "loading") throw new Error("Vektoren: Das Modell wird noch geladen");
  const aus: number[][] = [];
  for (let i = 0; i < texte.length; i += 4) {
    const r = await fetch(`${HIER()}/v1/embeddings`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "bge-m3", input: texte.slice(i, i + 4).map((t) => t.slice(0, 4000)) }),
      signal: AbortSignal.timeout(hierBereit ? 120_000 : 20_000),
    });
    if (!r.ok) throw new Error("Vektoren: HTTP " + r.status);
    aus.push(...((await r.json()) as { data: { embedding: number[] }[] }).data.map((d) => d.embedding));
    hierBereit = true;
  }
  return aus;
}

export async function vektoren(texte: string[]): Promise<number[][]> {
  if (!env("OLLAMA_VEKTOR").trim() && env("DENKER_ART").trim()) return vektorenHier(texte);
  const aus: number[][] = [];
  for (let i = 0; i < texte.length; i += 16) {
    const r = await fetch(`${kiAdresse("OLLAMA_VEKTOR")}/api/embed`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: env("VEKTOR_MODELL", "bge-m3"), input: texte.slice(i, i + 16), keep_alive: "30m" }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!r.ok) throw new Error("Vektoren: HTTP " + r.status);
    aus.push(...((await r.json()) as { embeddings: number[][] }).embeddings);
  }
  return aus;
}
export const vektorText = (v: number[]) => `[${v.join(",")}]`;

// ── Merker ──────────────────────────────────────────────────────────────────

export async function merkerLesen<T>(schluessel: string): Promise<T | null> {
  return (await db.query("SELECT wert FROM zustand WHERE schluessel = $1", [schluessel])).rows[0]?.wert ?? null;
}
export async function merkerSetzen(schluessel: string, wert: unknown) {
  await db.query(
    `INSERT INTO zustand (schluessel, wert) VALUES ($1, $2)
     ON CONFLICT (schluessel) DO UPDATE SET wert = $2, geaendert = now()`, [schluessel, JSON.stringify(wert)]);
}

// ── Läufe ───────────────────────────────────────────────────────────────────

/** Führt einen Lauf aus und schreibt ihn ins Protokoll. Fehler brechen den Worker nicht ab. */
export async function lauf<T extends object>(art: string, tun: () => Promise<T>): Promise<T | null> {
  const id = (await db.query("INSERT INTO lauf (art) VALUES ($1) RETURNING id", [art])).rows[0].id;
  try {
    const zahlen = await tun();
    await db.query("UPDATE lauf SET ende = now(), ok = true, zahlen = $2 WHERE id = $1", [id, JSON.stringify(zahlen)]);
    log(`${art}:`, JSON.stringify(zahlen));
    return zahlen;
  } catch (e) {
    const fehler = (e as Error).message;
    await db.query("UPDATE lauf SET ende = now(), ok = false, fehler = $2 WHERE id = $1", [id, fehler]);
    log(`${art} fehlgeschlagen:`, fehler);
    return null;
  }
}

/** Gab es seit dem Zeitpunkt einen gelungenen Lauf dieser Art? */
export async function gelaufenSeit(art: string, seit: Date): Promise<boolean> {
  return (await db.query("SELECT 1 FROM lauf WHERE art = $1 AND ok AND beginn >= $2 LIMIT 1", [art, seit])).rowCount! > 0;
}
/** Wurde in den letzten Minuten ein Lauf dieser Art begonnen (auch ein misslungener)? */
export async function versuchtInMinuten(art: string, minuten: number): Promise<boolean> {
  return (await db.query("SELECT 1 FROM lauf WHERE art = $1 AND beginn >= now() - make_interval(mins => $2) LIMIT 1", [art, minuten])).rowCount! > 0;
}
