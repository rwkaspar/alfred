// Timer und Wecker: „Sag mir in zwölf Minuten Bescheid“, „Weck mich morgen um Viertel nach sieben“.
// Alfred merkt sich, wann es klingeln soll. Klingeln tut das Sprachgerät: Die Brücke (Dienst satellit) holt sich die Zeiten,
// zeigt laufende Timer am Licht des Geräts und gibt ihm zur Zeit Bescheid. Es klingelt dann, bis jemand „Stopp“ sagt (oder
// 15 Minuten lang), danach sagt Alfred, wofür es war. Ist das Gerät zur Zeit nicht verbunden, schreibt Alfred über Telegram.
// Das Modell sagt nur, was gemeint ist (Dauer, Uhrzeit, Tag, wofür). Die Zeit rechnet Alfred selbst aus.
import { TZ, ortszeit, datumLang, db, heute, log, plusTage, tageZwischen, uhrzeit, spr, englisch, gebiet, uhrText, tagWort, wochentagName } from "./grundlagen.ts";
import { anstossen } from "./satellit.ts";

export type Art = "timer" | "wecker";
/** Was das Modell aus Kims Satz liest (Rückfrage weckerFrage in auskunft.ts). `nummern` zählt in der Liste GESTELLT, ab 1. */
export type Wunsch = { tun?: string; alle?: boolean; art?: string; nummern?: string; sekunden?: number; tag?: string; uhrzeit?: string; wofuer?: string };
export type Wecker = { id: number; art: Art; um: Date; dauer: number | null; wofuer: string };

export const TAGE = ["heute", "morgen", "übermorgen", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const WOCHENTAG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const HOECHSTENS = 10;                 // so viele dürfen zugleich gestellt sein
export const NACHT_ENDE = "04:00";     // bis dahin ist „morgen“ noch der kommende Morgen
export const VERPASST_NACH = 3 * 60;   // Sekunden: Hat das Gerät bis dahin nicht geklingelt, schreibt Alfred (die Brücke klingelt höchstens 90 s zu spät)

const EINHEIT_EN: Record<string, string> = { Sekunde: "second", Minute: "minute", Stunde: "hour" };
const menge = (n: number, eins: string, viele: string, ein: string) =>
  englisch() ? (n === 1 ? `one ${EINHEIT_EN[eins]}` : `${n} ${EINHEIT_EN[eins]}s`) : n === 1 ? `${ein} ${eins}` : `${n} ${viele}`;

/** Eine Dauer in Worten: "12 Minuten", "eine Stunde und 5 Minuten", "40 Sekunden". `dativ` für "in einer Minute". */
export function dauerText(sekunden: number, dativ = false): string {
  const ein = dativ ? "einer" : "eine";
  const s = Math.max(1, Math.round(sekunden));
  if (s < 60) return menge(s, "Sekunde", "Sekunden", ein);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return [h ? menge(h, "Stunde", "Stunden", ein) : "", m ? menge(m, "Minute", "Minuten", ein) : "", r && !h ? menge(r, "Sekunde", "Sekunden", ein) : ""]
    .filter(Boolean).join(spr` und `);
}

/** "7:15 Uhr", "15 Uhr" lässt die Stimme dann richtig klingen (fuersOhr macht daraus "7 Uhr 15"). */
const uhr = (d: Date) => uhrText(uhrzeit(d));

/** "heute um 18:30 Uhr", "morgen um 7:15 Uhr", "am Samstag um 8:00 Uhr". */
export function wannText(um: Date, jetzt = new Date()): string {
  const n = tageZwischen(heute(jetzt), heute(um));
  // Ab einer Woche ist der Wochentag allein nicht mehr eindeutig: „am Mittwoch, den 6. Januar“
  const datum = n < 7 ? "" : spr`, den ${new Intl.DateTimeFormat(gebiet(), { day: "numeric", month: "long", timeZone: TZ }).format(um)}`;
  const tag = n === 0 ? spr`heute` : n === 1 ? spr`morgen` : n === 2 ? spr`übermorgen` : spr`am ${wochentagName(new Date(heute(um) + "T12:00:00Z").getUTCDay())}${datum}`;
  return spr`${tag} um ${uhr(um)}`;
}

/** Der Tag ("JJJJ-MM-TT") zu dem, was Kim sagt ("morgen", "Samstag"). Ohne Tag: das nächste Mal, dass es `zeit` ist.
 * Ein Wochentag, der heute ist, meint heute, wenn die Zeit noch kommt, sonst nächste Woche. Unbekanntes: null.
 * Nach Mitternacht meint „morgen“ den Morgen nach dem Schlafen, also heute („Weck mich morgen um sieben“). */
export function zielTag(roh: unknown, zeit: string, jetzt = new Date()): string | null {
  const tag = heute(jetzt), w = tagWort(roh).toLowerCase().replace(/^uebermorgen$/, "übermorgen");
  if (!w) return ortszeit(tag, zeit) > jetzt ? tag : plusTage(tag, 1);
  if (w === "heute") return tag;
  if (w === "morgen") return uhrzeit(jetzt) < NACHT_ENDE && ortszeit(tag, zeit) > jetzt ? tag : plusTage(tag, 1);
  if (w === "übermorgen") return plusTage(tag, 2);
  // Ein bestimmter Tag als JJJJ-MM-TT (Gesprächskern): „am Abend vor dem 20. Februar“ ist kein Wochentag
  // Der Wochentag davor oder das deutsche Datum („Di 05.01.2027“) stören nicht: So schreibt das Modell es gern
  const iso = /^(?:\p{L}+\.?,? )?(\d{4})-(\d{2})-(\d{2})$/u.exec(w.replace(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/, (_, t: string, m: string, j: string) => `${j}-${m.padStart(2, "0")}-${t.padStart(2, "0")}`));
  if (iso) {
    const d = `${iso[1]}-${iso[2]}-${iso[3]}`;
    const t = new Date(`${d}T12:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && d >= tag ? d : null;
  }
  const wt = WOCHENTAG.findIndex((x) => x.toLowerCase() === w);
  if (wt < 0) return null;
  let n = (wt - new Date(tag + "T12:00:00Z").getUTCDay() + 7) % 7;
  if (n === 0 && ortszeit(tag, zeit) <= jetzt) n = 7;
  return plusTage(tag, n);
}

/** Wann es klingeln soll. Zurück kommt der Zeitpunkt oder ein Satz, warum es so nicht geht. */
export function zeitpunkt(w: Wunsch, jetzt = new Date()): Date | string {
  if (w.art !== "wecker") {
    const s = Math.round(Number(w.sekunden));
    if (!Number.isFinite(s) || s <= 0) return spr`Wie lange soll der Timer laufen?`;
    if (s > 86_400) return spr`Länger als einen Tag läuft bei mir kein Timer. Sag mir lieber, an welchem Tag und um wie viel Uhr.`;
    return new Date(jetzt.getTime() + s * 1000);
  }
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(w.uhrzeit ?? "").trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return spr`Um wie viel Uhr soll ich klingeln?`;
  const zeit = `${m[1].padStart(2, "0")}:${m[2]}`;
  const ziel = zielTag(w.tag, zeit, jetzt);
  if (!ziel) return spr`An welchem Tag soll ich klingeln?`;
  const um = ortszeit(ziel, zeit);
  return um > jetzt ? um : spr`Heute um ${uhr(um)} ist schon vorbei.`;
}

/** Das „wofür“ so, wie Alfred es sagt: kurz, ohne Zeichen, die im Chat etwas bedeuten. Schreibt das Modell eine Erklärung dazu
 * („den Aufbruch/das Aufwachen? *Hinweis: …“), gilt nur der Anfang, und wird es zu lang, lieber gar nichts. */
export function stichwort(roh: unknown): string {
  const t = String(roh ?? "").split(/[/*?(\[\r\n]/)[0].replace(/<[^>]*>?/g, " ").replace(/&/g, "und").replace(/^(für|for)\s+/i, "").replace(/[.!,;:]+$/, "").replace(/\s+/g, " ").trim();
  // Verlangt ist ein Hauptwort mit Artikel („die Nudeln“). „dich“ oder „dich wecken“ ist keins: Dann lieber ohne
  if (!/^(der|die|das|den|dem|des|ein|eine|einen|einem|einer|mein\w*|dein\w*|sein\w*|ihr\w*|unser\w*|the|an?|my|your|his|her|our|their)\s/i.test(t)) return "";
  // „den Wecker“ ist kein Anlass, sondern das Klingeln selbst (das Modell hat es einmal so hingeschrieben)
  if (/\b(wecker|timer|bescheid|klingel\w*|weck\w*|alarm|wake\w*|ring\w*)\b/i.test(t)) return "";
  return t.length > 50 || t.split(" ").length > 6 ? "" : t;
}

const fuer = (x: { wofuer: string }) => (x.wofuer ? spr` für ${x.wofuer}` : "");

/** So nennt Alfred einen gestellten: "der Timer für die Nudeln bis 18:42 Uhr", "der Wecker morgen um 7:15 Uhr". */
export function nennen(x: Wecker, jetzt = new Date()): string {
  return x.art === "timer" ? spr`der Timer${fuer(x)} bis ${uhr(x.um)}` : spr`der Wecker${fuer(x)} ${wannText(x.um, jetzt)}`;
}

/** Für das Modell: "Timer für die Nudeln: läuft noch 7 Minuten, bis 18:42 Uhr", "Wecker morgen um 7:15 Uhr". */
export function beschreiben(x: Wecker, jetzt = new Date()): string {
  if (x.art === "wecker") {
    const s = (x.um.getTime() - jetzt.getTime()) / 1000;
    return `Wecker${fuer(x)}: klingelt ${wannText(x.um, jetzt)} (${datumLang(heute(x.um))}, also in ${dauerText(s >= 3600 ? Math.round(s / 3600) * 3600 : Math.ceil(s / 60) * 60, true)})`;
  }
  const s = Math.max(1, (x.um.getTime() - jetzt.getTime()) / 1000);
  return `Timer${fuer(x)}: läuft noch ${dauerText(s >= 60 ? Math.ceil(s / 60) * 60 : s)}, bis ${uhr(x.um)}`;
}

/** Die Bestätigung: "Gern. Ich klingle in 12 Minuten, um 18:42 Uhr, für die Nudeln." */
export function gestelltSatz(x: Wecker, jetzt = new Date()): string {
  if (x.art === "wecker") return spr`Gern. Ich klingle ${wannText(x.um, jetzt)}${x.wofuer ? spr`, für ${x.wofuer}` : ""}.`;
  const s = (x.um.getTime() - jetzt.getTime()) / 1000;
  return spr`Gern. Ich klingle in ${dauerText(s, true)}${s >= 120 ? spr`, um ${uhr(x.um)}` : ""}${x.wofuer ? spr`, für ${x.wofuer}` : ""}.`;
}

/** Was läuft: "Der Timer für die Nudeln läuft noch 7 Minuten, bis 18:42 Uhr." */
export function laeuftSatz(liste: Wecker[], art: string | undefined, jetzt = new Date()): string {
  const passend = liste.filter((x) => x.art === art);
  const zeigen = (passend.length ? passend : liste).slice(0, 4);
  if (!zeigen.length) return spr`Es läuft gerade kein Timer, und kein Wecker ist gestellt.`;
  const satz = (x: Wecker) => {
    if (x.art === "wecker") return spr`Der Wecker${fuer(x)} klingelt ${wannText(x.um, jetzt)}.`;
    const s = (x.um.getTime() - jetzt.getTime()) / 1000;
    return spr`Der Timer${fuer(x)} läuft noch ${dauerText(s >= 60 ? Math.ceil(s / 60) * 60 : s)}${s >= 120 ? spr`, bis ${uhr(x.um)}` : ""}.`;
  };
  const davor = art && !passend.length ? spr`Es läuft kein ${art === "timer" ? spr`Timer` : spr`Wecker`}. ` : "";
  return davor + zeigen.map(satz).join(" ");
}

/** Welche Kim meint: die Nummern, die das Modell aus der Liste GESTELLT nennt, sonst alle der genannten Art.
 * `genannt` sagt, ob das Modell sich festgelegt hat: Dann gilt auch mehr als einer, sonst fragt Alfred nach. */
export function gemeinte(liste: Wecker[], w: Wunsch, jetzt = new Date()): { welche: Wecker[]; genannt: boolean } {
  const nummern = [...new Set((String(w.nummern ?? "").match(/\d+/g) ?? []).map(Number))].filter((n) => n >= 1 && n <= liste.length);
  // Mehrere Nummern gelten nur, wenn Kim ausdrücklich mehrere oder alle meint. Einmal hat das Modell auf „Lösch den Timer“
  // alle drei genannt. Sonst fragt Alfred nach, welcher
  if (nummern.length === 1 || (nummern.length > 1 && w.alle)) return { welche: nummern.map((n) => liste[n - 1]), genannt: true };
  // Ein Timer ist kein Wecker: Ist keiner der genannten Art gestellt, ist auch keiner gemeint
  let welche = w.art === "timer" || w.art === "wecker" ? liste.filter((x) => x.art === w.art) : liste;
  if (nummern.length) welche = nummern.map((n) => liste[n - 1]);
  // Ohne Nummern, aber mit Tag oder Uhrzeit („Den Wecker am Samstag brauche ich nicht mehr“): nur, was dazu passt
  const zeit = /^(\d{1,2})[:.](\d{2})$/.exec(String(w.uhrzeit ?? "").trim());
  if (zeit) welche = welche.filter((x) => uhrzeit(x.um) === `${zeit[1].padStart(2, "0")}:${zeit[2]}`);
  if (w.tag) welche = welche.filter((x) => heute(x.um) === zielTag(w.tag, uhrzeit(x.um), jetzt));
  return { welche, genannt: false };
}

/** Nach dem Klingeln: "Die Zeit für die Nudeln ist um." / "Guten Morgen. Es ist 7:16 Uhr, Zeit für den Zug." */
export function klingelSatz(x: Pick<Wecker, "art" | "wofuer">, jetzt = new Date()): string {
  if (x.art === "timer") return x.wofuer ? spr`Die Zeit für ${x.wofuer} ist um.` : spr`Die Zeit ist um.`;
  return spr`${uhrzeit(jetzt) < "11:00" ? spr`Guten Morgen. ` : ""}Es ist ${uhr(jetzt)}${x.wofuer ? spr`, Zeit für ${x.wofuer}` : ""}.`;
}

// ── Datenbank ─────────────────────────────────────────────────────────────

const ZEILE = "SELECT id, art, um, dauer, wofuer FROM wecker";

export async function offene(): Promise<Wecker[]> {
  return (await db.query(`${ZEILE} WHERE erledigt IS NULL ORDER BY um`)).rows;
}

/** Ein Wunsch an Timer oder Wecker: stellen, abbrechen oder nachfragen. Zurück kommt, was Alfred sagt.
 * `geraet`: Ist das Sprachgerät gerade verbunden? `telegram`: Kann Alfred schreiben, wenn es zur Zeit nicht da ist? */
export async function weckerWunsch(w: Wunsch, kanal: string, geraet: boolean, telegram: boolean, jetzt = new Date()): Promise<string> {
  // Dieselbe Liste in derselben Reihenfolge wie GESTELLT in der Rückfrage: Die Nummern zählen darin
  const liste = (await offene()).slice(0, 9);
  if (w.tun === "nachfragen") {
    const g = gemeinte(liste, w, jetzt);
    return laeuftSatz(g.genannt ? g.welche : liste, w.art, jetzt);
  }
  if (w.tun === "loeschen") {
    if (!liste.length) return spr`Es läuft gerade kein Timer, und kein Wecker ist gestellt.`;
    const { welche: weg, genannt } = gemeinte(liste, w, jetzt);
    if (!weg.length) return spr`Das finde ich nicht unter dem, was gestellt ist. ${laeuftSatz(liste, undefined, jetzt)}`;
    if (weg.length > 1 && !genannt) {
      const n = weg.length === 2 ? "zwei" : String(weg.length);
      return spr`Gestellt sind ${n}: ${weg.slice(0, 4).map((x) => nennen(x, jetzt)).join(", ").replace(/, ([^,]*)$/, spr` und $1`)}. Welchen soll ich ausschalten?`;
    }
    await db.query("UPDATE wecker SET erledigt = now(), wie = 'abgesagt' WHERE id = ANY($1) AND erledigt IS NULL", [weg.map((x) => x.id)]);
    log(`Wecker: ${weg.length} abgesagt`);
    anstossen();
    return weg.length === 1 ? spr`Gut, ${nennen(weg[0], jetzt)} ist aus.` : spr`Gut, ${weg.length === 2 ? spr`beide sind` : spr`alle ${weg.length} sind`} aus.`;
  }
  const um = zeitpunkt(w, jetzt);
  if (typeof um === "string") return um;
  if (liste.length >= HOECHSTENS) return spr`Es sind schon ${HOECHSTENS} gestellt. Sag mir erst, welcher wegkann.`;
  const art: Art = w.art === "wecker" ? "wecker" : "timer";
  const wofuer = stichwort(w.wofuer);
  const dauer = art === "timer" ? Math.round((um.getTime() - jetzt.getTime()) / 1000) : null;
  const neu: Wecker = (await db.query("INSERT INTO wecker (art, um, dauer, wofuer, kanal) VALUES ($1, $2, $3, $4, $5) RETURNING id, art, um, dauer, wofuer",
    [art, um, dauer, wofuer, kanal])).rows[0];
  log(`Wecker: ${art} gestellt, ${Math.round((um.getTime() - jetzt.getTime()) / 1000)} s bis zum Klingeln`);
  anstossen();
  const satz = gestelltSatz(neu, jetzt);
  if (geraet) return satz;
  return spr`${satz} Das Sprachgerät ist gerade nicht verbunden. ${telegram ? spr`Ist es das dann immer noch, schreibe ich dir.` : spr`Klingeln kann ich nur dort.`}`;
}

/** Ein Timer über volle Stunden kann eine verhörte Uhrzeit sein: Aus „auf elf Uhr“ wird beim Hören „auf Elf Ruhe“ und daraus ein Timer über
 * 11 Stunden. Dann fragt Alfred das Modell eng nach (DAUER_FRAGE in auskunft.ts). */
export const vielleichtUhrzeit = (w: Wunsch): boolean =>
  w.tun === "stellen" && w.art === "timer" && Number.isInteger(w.sekunden) && w.sekunden! >= 3600 && w.sekunden! % 3600 === 0 && w.sekunden! <= 24 * 3600;

/** Die nächste volle Stunde, die zu einer genannten Zahl passt: „elf“ ist um 10:00 heute 11:00, „fünf“ ist um 14:00 heute 17:00
 * und um 22:00 morgen früh 05:00. Als HH:MM, den Tag rechnet zeitpunkt(). */
export function naechsteUhrzeit(stunde: number, jetzt: string): string {
  const [h, m] = jetzt.split(":").map(Number);
  const nun = h * 60 + m;
  const moeglich = [stunde % 24, ...(stunde < 12 ? [stunde + 12] : [])];
  const warten = (s: number) => ((s * 60 - nun) % 1440 + 1440) % 1440 || 1440;
  const beste = moeglich.reduce((a, b) => (warten(b) < warten(a) ? b : a));
  return `${String(beste).padStart(2, "0")}:00`;
}

/** Für die Brücke: was in den nächsten 26 Stunden klingeln soll. Ohne „wofür“: Das sagt Alfred erst nach dem Klingeln. */
export async function fuerBruecke(): Promise<{ id: number; art: Art; um: number; gesamt: number }[]> {
  return (await db.query(`SELECT id, art, extract(epoch FROM um)::float8 AS um, coalesce(dauer, 0) AS gesamt FROM wecker
    WHERE erledigt IS NULL AND um < now() + interval '26 hours' ORDER BY um LIMIT 20`)).rows;
}

/** Die Brücke meldet, was am Gerät geklingelt hat. */
export async function geklungen(roh: unknown): Promise<void> {
  const ids = (Array.isArray(roh) ? roh : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20);
  if (ids.length) await db.query("UPDATE wecker SET erledigt = now(), wie = 'geklingelt' WHERE id = ANY($1) AND erledigt IS NULL", [ids]);
}

/** Der Satz nach dem Klingeln, für die Brücke. */
export async function klingelText(roh: unknown): Promise<string | null> {
  const id = Number(roh);
  if (!Number.isInteger(id) || id <= 0) return null;
  const x = (await db.query(`${ZEILE} WHERE id = $1 AND erledigt > now() - interval '30 minutes'`, [id])).rows[0] as Wecker | undefined;
  return x ? klingelSatz(x) : null;
}

/** Was nicht geklungen hat (das Gerät war weg), gilt nach ein paar Minuten als verpasst. Zurück kommen die Sätze dazu. */
export async function verpasste(): Promise<string[]> {
  const rows: Wecker[] = (await db.query(`UPDATE wecker SET erledigt = now(), wie = 'verpasst'
    WHERE erledigt IS NULL AND um < now() - make_interval(secs => $1) RETURNING id, art, um, dauer, wofuer`, [VERPASST_NACH])).rows;
  return rows.map((x) => `${x.art === "timer" ? spr`Die Zeit${fuer(x)} ist um, der Timer lief bis ${uhr(x.um)}.` : spr`Dein Wecker für ${uhr(x.um)}${x.wofuer ? `, Zeit für ${x.wofuer}` : ""}.`} `
    + spr`Das Sprachgerät war nicht verbunden, deshalb schreibe ich es dir hier.`);
}
