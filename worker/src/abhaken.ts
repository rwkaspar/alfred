// Abhaken per Zuruf. Früher legte Alfred bei „Hak das ab“ zwei neue Aufgaben an: Abhaken konnte er nur am Brett, in Telegram und in Google
// Tasks. Wie bei Timer und Wecker sagt das Modell nur, was gemeint ist (welche Nummer aus der Liste und was damit geschehen soll). Abhaken,
// verschieben und das Nachschieben auf dem Brett erledigt der Code.
import { TZ, datumKurz, datumLang, db, heute, kalenderBlock, merkerLesen, plusTage, tageZwischen, fest, spr, englisch, tagWort, wochentagName } from "./grundlagen.ts";
// Der Kalender lag früher hier. Jetzt liest ihn auch das Einsortieren (auswerten.ts)
export { kalenderBlock };
import { aufgabeAendern, faelligText, hakenZurueck, offene, vorziehen, wiederHeute, type Ding, type Was } from "./tagesplan.ts";
import { sortiert } from "./rangfolge.ts";
import { brett, dringendNachVorn } from "./fokus.ts";
import { naechsteVon } from "./wiederholung.ts";
import { TAGE } from "./wecker.ts";

export type Kandidat = { id: number; titel: string; faellig: string | null; am_tag?: boolean; vorziehbar?: boolean; wiederholung?: string; wo: "brett" | "offen" | "verschoben" | "erledigt"; bis?: string; um?: string;
  /** 3 hoch, 2 mittel, 1 niedrig, und die geschätzte Dauer: Damit kann das Modell abwägen, was auf heute muss. */
  wichtigkeit?: number; dauer_min?: number };
export type Abhak = { gemeint?: string; nummer?: number | string; tun: string; wann?: string; weitere?: string; wiederholung?: string;
  /** Für welche: nur die genannten, alle wichtigen oder alle aus der Liste (Auf „alle wichtigen“ nannte das Modell alle). */
  auswahl?: string };
type Zeile = Pick<Ding, "id" | "titel" | "faellig"> & { am_tag?: boolean | null; vorziehbar?: boolean | null; wiederholung?: string | null; wichtigkeit?: number | null; dauer_min?: number | null; um?: string | null };

/** So viele offene Aufgaben stehen zur Wahl (dazu die zum Thema und was heute abgehakt wurde). Mehr liest das Modell nur langsamer. */
const LISTE = 15;

/** Was Kim per Zuruf ändern kann: vorn die drei vom Brett in ihrer Reihenfolge, dann die übrigen offenen nach der Rangfolge,
 * die zum Thema seines Satzes, verschobene (in den letzten 24 Stunden oder zum Thema) und was in den letzten 24 Stunden abgehakt
 * wurde (für „Nimm den Haken zurück“). Verschobene fehlten früher: Auf „nicht auf morgen, sondern auf nächste Woche“ gleich
 * nach dem Verschieben stand die gemeinte Aufgabe nicht mehr zur Wahl, und das Modell nahm die Nummer einer anderen. */
export async function kandidaten(tag = heute(), zumThema: number[] = []): Promise<Kandidat[]> {
  const vorn = (await merkerLesen<{ dinge: number[] }>("fokus"))?.dinge ?? [];
  const alle = sortiert(await offene(), tag) as Ding[];
  const verschoben = (await db.query(
    `SELECT id, titel, faellig, am_tag, vorziehbar, wiederholung, wichtigkeit, dauer_min, verschoben_auf AS bis FROM aufgabe WHERE stand = 'offen' AND verschoben_auf > $1::date
       AND (geaendert > now() - interval '1 day' OR id = ANY($2::int[])) ORDER BY geaendert DESC LIMIT 5`, [tag, zumThema])).rows as (Zeile & { bis: string })[];
  const erledigt = (await db.query(
    `SELECT id, titel, faellig, am_tag, vorziehbar, wiederholung, to_char(erledigt_am AT TIME ZONE '${TZ}', 'HH24:MI') AS um FROM aufgabe
     WHERE stand = 'erledigt' AND erledigt_am > now() - interval '1 day' ORDER BY erledigt_am DESC LIMIT 5`)).rows as (Ding & { um: string })[];
  return auswahl(vorn, alle, erledigt, zumThema, verschoben);
}

/** Alle offenen Aufgaben, die nicht zur Wahl stehen, etwa was erst nächste Woche dran ist. Das Modell kennt ihre Namen aus den Mails und aus
 * dem Gespräch. Einmal nannte es den richtigen Namen, und Alfred fragte trotzdem „Welche Aufgabe meinst du?“ */
const uebrige = async (liste: Kandidat[]): Promise<Kandidat[]> =>
  (await offene()).filter((d) => !liste.some((x) => x.id === d.id)).flatMap((d) => auswahl([], [d], []));

/** Die Auswahl als reine Rechnung (geprüft in abhaken.test.ts). */
export function auswahl(vorn: number[], alle: Zeile[], erledigt: (Zeile & { um?: string })[], zumThema: number[] = [], verschoben: (Zeile & { bis: string })[] = []): Kandidat[] {
  const k = (d: Zeile, wo: Kandidat["wo"]): Kandidat => ({ id: d.id, titel: d.titel, faellig: d.faellig ?? null, ...(d.am_tag ? { am_tag: true, ...(d.vorziehbar ? { vorziehbar: true } : {}) } : {}),
    ...(d.wiederholung ? { wiederholung: d.wiederholung } : {}), ...(d.wichtigkeit ? { wichtigkeit: d.wichtigkeit } : {}), ...(d.dauer_min ? { dauer_min: d.dauer_min } : {}),
    // Die Uhrzeit der Aufgabe; bei einer erledigten ist es die Uhrzeit des Hakens. Ohne sie wüsste Alfred im Gespräch nicht, wann ein Telefonat ist
    ...(d.um ? { um: d.um } : {}), wo });
  const brettDinge = vorn.map((id) => alle.find((d) => d.id === id)).filter((d): d is Zeile => !!d).map((d) => k(d, "brett"));
  const rest = alle.filter((d) => !vorn.includes(d.id));
  const oben = rest.slice(0, Math.max(LISTE - brettDinge.length, 0));
  const thema = rest.filter((d) => zumThema.includes(d.id) && !oben.includes(d));
  const liste = [...brettDinge, ...oben.map((d) => k(d, "offen")), ...thema.map((d) => k(d, "offen"))];
  for (const v of verschoben) if (!liste.some((x) => x.id === v.id)) liste.push({ ...k(v, "verschoben"), bis: v.bis });
  return [...liste, ...erledigt.filter((d) => !liste.some((x) => x.id === d.id)).map((d) => ({ ...k(d, "erledigt"), ...(d.um ? { um: d.um } : {}) }))];
}

/** Die Liste für das Modell, flach und nummeriert. */
/** Was wann fällig ist, nach Wochen sortiert. In der Liste stand es bei jeder Aufgabe, auf „Hab ich diese Woche noch was mit Frist?“ nahm das
 * Modell trotzdem die erste, obwohl sie erst nächste Woche fällig war (0 von 6, mit dieser Übersicht richtig). */
export function wochenBlock(liste: Kandidat[], tag: string): string {
  const bisSonntag = (7 - new Date(`${tag}T12:00:00Z`).getUTCDay()) % 7;
  const mit = liste.filter((x) => x.wo !== "erledigt").map((x) => ({ x, am: x.faellig ?? (x.wo === "verschoben" ? x.bis : null) })).flatMap(({ x, am }) => (am ? [{ x, n: tageZwischen(tag, am), wann: x.faellig ? faelligText(x.faellig, tag, x) : `verschoben auf ${datumKurz(am)}` }] : [])).sort((a, b) => a.n - b.n);
  const zeile = (name: string, von: number, bis: number) => `${name}: ${mit.filter((m) => m.n >= von && m.n <= bis).map((m) => `${m.x.titel} (${m.wann})`).join("; ") || "nichts"}`;
  // Was für heute geplant ist, steht mit dabei: „überfällig oder heute: nichts“ allein las das Modell als „Du hast heute nichts auf dem Plan“
  const plan = liste.filter((x) => x.wo === "brett").map((x) => x.titel);
  return mit.length || plan.length ? `WAS DAVON WANN DRAN IST (schon sortiert):\n${[`für heute geplant (vorn auf dem Brett): ${plan.join("; ") || "nichts"}`, zeile("Frist heute oder schon vorbei", -1e6, 0), ...(bisSonntag ? [zeile("diese Woche noch", 1, bisSonntag)] : []), zeile("nächste Woche", bisSonntag + 1, bisSonntag + 7), zeile("später", bisSonntag + 8, 1e6)].join("\n")}` : "";
}

export function kandidatenBlock(liste: Kandidat[], tag: string): string {
  let platz = 0;
  // Welche Namen ineinander stecken, legt der Code hin: Stehen „Fenster putzen“ und „Fenster putzen (oben)“ in der Liste, verschiebt das
  // Modell sonst nur einen, in der Probe auch mit dem Feld "weitere". Ob es dieselbe Sache ist, entscheidet weiter das Modell
  // Wann etwas abgehakt wurde, und was zuletzt: Nur so findet Alfred bei „Nimm den letzten Haken zurück“ die richtige, wenn an einem Tag
  // mehrere abgehakt wurden
  const zuletztId = liste.find((x) => x.wo === "erledigt")?.id;
  const gleich = (i: number) => liste.map((y, j) => j !== i && steckt(liste[i].titel, y.titel) ? j + 1 : 0).filter(Boolean);
  return "AUFGABEN, DIE ALFRED ÄNDERN KANN:\n" + (liste.length ? liste.map((x, i) => `${i + 1}. ${x.titel}`
    + (gleich(i).length ? ` · ähnlicher Name wie ${gleich(i).join(", ")}` : "")
    + (x.wo === "brett" ? ` · steht vorn auf dem Brett an Stelle ${++platz}` : "")
    + (x.wo === "verschoben" && x.bis ? ` · verschoben auf ${datumKurz(x.bis)}` : "")
    + (x.wo === "erledigt" ? ` · heute${x.um ? ` um ${x.um}` : ""} abgehakt${x.id === zuletztId ? ", als Letztes" : ""}` : x.faellig ? ` · ${faelligText(x.faellig, tag, x)}` : "")
    // Wie wichtig und wie lang: Ohne das konnte Alfred „alle wichtigen auf heute“ nicht auswählen und legte eine neue Aufgabe an
    + (x.wo !== "erledigt" && x.wichtigkeit ? ` · ${WICHTIG[x.wichtigkeit] ?? "kann warten"}` : "")
    + (x.wo !== "erledigt" && x.dauer_min ? ` · etwa ${dauerText(x.dauer_min)}` : "")).join("\n") : "keine");
}

// „kann warten“ statt „weniger wichtig“: Auf „alle wichtigen“ nahm das Modell auch die „weniger wichtigen“, das Wort steckt darin
const WICHTIG: Record<number, string> = { 3: "sehr wichtig", 2: "wichtig", 1: "kann warten" };

const ZAHL_EN = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const ZAHL = ["", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf"];
/** "20 Minuten", "eine Stunde", "zweieinhalb Stunden" zum Vorlesen: gerundet auf halbe Stunden ab einer Stunde. */
export function dauerText(min: number): string {
  if (min < 55) return spr`${Math.max(5, Math.round(min / 5) * 5)} Minuten`;
  const h = Math.round(min / 30) / 2, ganz = Math.floor(h), halb = h !== ganz;
  if (ganz === 1 && !halb) return spr`eine Stunde`;
  if (ganz === 1) return spr`anderthalb Stunden`;
  if (ganz > 12) return spr`${Math.round(min / 60)} Stunden`;
  if (englisch()) return `${ZAHL_EN[ganz]}${halb ? " and a half" : ""} hours`;
  return `${ZAHL[ganz] ?? ganz}${halb ? "einhalb" : ""} Stunden`;
}

/** Bis wann eine Aufgabe wartet: der Tag, den das Modell unter "wann" nennt. Nennt Kim nur einen Wochentag, schreibt es diesen hin, und das
 * Datum rechnet der Code aus (wie beim Wecker). Einmal las es aus dem Kalender für „Samstag“ in drei von acht Durchläufen den Sonntag
 * ab. Den Wochentag zur Probe neben das Datum schreiben zu lassen, machte es schlimmer (6 statt 8 von 10). Alles andere bleibt ein
 * Datum aus dem Kalender. Kein gültiger Tag nach heute: null, dann fragt Alfred nach. Mit `heuteGeht` auch heute: dann zieht er sie vor. */
export function tagAus(roh: unknown, tag: string, heuteGeht = false): string | null {
  const i = TAGE.findIndex((t) => t.toLowerCase() === tagWort(roh).toLowerCase());
  if (i === 0) return heuteGeht ? tag : null;
  if (i === 1 || i === 2) return plusTage(tag, i);
  // Ein Wochentag ist immer der nächste, der kommt. Heißt heute so, ist es heute in einer Woche: Für heute sagt man „heute“
  if (i > 2) for (let n = 1; n <= 7; n++) if ((new Date(plusTage(tag, n) + "T12:00:00Z").getUTCDay() + 6) % 7 === i - 3) return plusTage(tag, n);
  // Manchmal schreibt es das Datum deutsch („Dienstag, 05.01.2027“)
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(String(roh ?? "").replace(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/, (_, t: string, mo: string, j: string) => `${j}-${mo.padStart(2, "0")}-${t.padStart(2, "0")}`));
  if (!m) return null;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  const t = new Date(d + "T12:00:00Z");
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && (d > tag || (heuteGeht && d === tag)) ? d : null;
}

/** "morgen", "übermorgen", "am Montag", "am Montag, 21. Dezember". */
export function wiederText(bis: string, tag: string): string {
  const n = tageZwischen(tag, bis);
  if (n === 1) return spr`morgen`;
  if (n === 2) return spr`übermorgen`;
  return n < 7 ? spr`am ${wochentagName(new Date(bis + "T12:00:00Z").getUTCDay())}` : spr`am ${datumLang(bis)}`;
}

// "gemeint" steht im Alphabet vor "nummer": Erst schreibt das Modell, welche Aufgabe Kim nennt, dann sucht es die Nummer dazu
export const ABHAK_FRAGE = fest`RÜCKFRAGE: Diesmal schreibst du nur die Felder "gemeint", "nummer", "tun", "wann", "weitere" und "wiederholung". Kim will eine seiner Aufgaben abhaken, verschieben oder streichen. Entscheide nach dem Sinn seines letzten Satzes.
"gemeint": die Aufgabe genau mit ihrem Namen aus AUFGABEN, DIE ALFRED ÄNDERN KANN. Steht sie dort nicht, so wie Kim sie nennt, in höchstens fünf Wörtern.
"nummer": die Nummer dieser Aufgabe aus AUFGABEN, DIE ALFRED ÄNDERN KANN. Was Kim sagt, hat das Gehör aufgeschrieben und dabei manches verhört ("Werbung" statt "Bewerbung", "Halte" statt "Hake"): Nimm die Aufgabe, die er am ehesten meint. Sagt er "die erste", "die oberste" oder "Nummer zwei", zählt die Stelle vorn auf dem Brett. Bezieht er sich auf GESPRÄCH BISHER ("die", "das eben"), nimm die Aufgabe von dort. Passt keine oder passen mehrere gleich gut, schreib 0: Dann fragt Alfred nach.
"tun": "erledigt", wenn sie abgehakt werden soll (gemacht, fertig, kann weg, weil getan, auch "so als hätte ich sie gemacht"). "verschieben", wenn sie auf einen anderen Tag soll (morgen, nächste Woche, ein bestimmter Tag, auch vorziehen auf heute), auch eine schon verschobene auf einen anderen Tag. "weg", wenn sie gestrichen werden soll, ohne dass er sie gemacht hat (unwichtig geworden, hat sich erübrigt). "ausfallen", wenn eine Aufgabe, die sich wiederholt, nur dieses eine Mal ausfällt oder diesmal nicht nötig ist: Die nächste kommt trotzdem. "zurueck", wenn ein Haken zurückgenommen werden soll, weil die Aufgabe doch nicht erledigt ist, oder eine verschobene Aufgabe doch heute wieder dran sein soll. "keins", wenn es gar nicht darum geht, eine Aufgabe zu ändern, sondern um etwas Neues zum Festhalten oder um etwas, das du dir gemerkt hast.
"wann": nur bei "verschieben" der Tag, an dem sie dran sein soll, als JJJJ-MM-TT aus dem KALENDER (liegt er weiter weg, im selben Format), heute zum Vorziehen. Nennt Kim keinen Tag, morgen. Sonst "".
"weitere": die Namen weiterer Aufgaben aus AUFGABEN, DIE ALFRED ÄNDERN KANN, für die Kims Satz genauso gilt: dieselbe Sache, die noch einmal in der Liste steht (oft mit ähnlichem Namen, auch mit anderem Datum), oder andere, die er im selben Satz nennt. Mehrere getrennt durch " | ". Sonst "".
"wiederholung": Bei Aufgaben, die in AUFGABEN, DIE ALFRED ÄNDERN KANN mit "jede Woche", "jeden Monat" und so weiter stehen, kommt nach dieser die nächste. "endet" nur, wenn Kim sagt, dass sie künftig ganz wegfällt (er macht das nicht mehr, braucht es nicht mehr, jemand anderes übernimmt es). Sonst "bleibt", auch wenn er sie erledigt hat oder sie nur diesmal ausfällt. Bei Aufgaben ohne Wiederholung "keine".`;
export const ABHAK_SCHEMA = {
  type: "object",
  // "wann" steht nach "tun": Erst entscheidet das Modell, was geschehen soll, dann bis wann. Früher gab es "wann" nicht, das
  // Verschieben ging nur auf morgen, und aus „Verschiebe das auf nächste Woche“ wurde morgen
  // "weitere": Ein Satz kann mehrere Aufgaben meinen, etwa dieselbe Sache aus der Aufgabenliste und aus der Haushaltsaufteilung
  // "wiederholung" (wiederholte Aufgaben): Geht die Reihe weiter? Steht im Alphabet hinter "tun", weil es davon abhängt.
  // Zuerst hieß es "wiederholen" mit "ja"/"nein": In der Probe las das Modell bei „Die Tonne ist draußen“ „nein“ als „nicht noch
  // einmal tun“ und hätte die Reihe beendet. Mit eigenen Wörtern ist klar, was gemeint ist. "ausfallen" bei "tun" gibt es aus demselben
  // Grund: Gab es nur "weg", hielt das Modell „Oma ist diese Woche im Urlaub, das Anrufen fällt aus“ zweimal für das Ende der Reihe
  properties: { gemeint: { type: "string" }, nummer: { type: "integer" }, tun: { type: "string", enum: ["erledigt", "verschieben", "weg", "ausfallen", "zurueck", "keins"] }, wann: { type: "string" }, weitere: { type: "string" },
    wiederholung: { type: "string", enum: ["bleibt", "endet", "keine"] } },
  // "nummer" ist Pflicht und eine Zahl: Durfte das Modell das Feld weglassen, ließ es in der Probe auch bei „Den Zahnarzt
  // habe ich angerufen“ die Nummer weg. Als Text schrieb es dort "," oder nichts, nannte in "gemeint" aber den richtigen Namen
  required: ["gemeint", "nummer", "tun", "wann", "weitere", "wiederholung"],
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-zäöüß0-9]+/g, " ").trim();
const woerter = (s: string) => norm(s).split(" ").filter((w) => w.length >= 4);
const teilen = (x: string, y: string) => {
  const [k, l] = x.length <= y.length ? [x, y] : [y, x];
  if (l.startsWith(k)) return true;
  for (let i = 0; i + 5 <= k.length; i++) if (l.includes(k.slice(i, i + 5))) return true;
  return false;
};
/** Steckt der kürzere Name ganz im längeren (jedes Wort ab drei Buchstaben)? „Einkaufen“ in „Einkaufen (Lebensmittel)“ ja, „Oma anrufen“
 * in „Zahnarzt anrufen“ nicht: Ein gemeinsames Wort allein (aehnlich) markierte fast jede zweite Zeile. */
export function steckt(a: string, b: string): boolean {
  const w = (s: string) => new Set(norm(s).split(" ").filter((x) => x.length >= 3));
  const [k, l] = [w(a), w(b)].sort((x, y) => x.size - y.size);
  return k.size > 0 && [...k].every((x) => l.has(x));
}

/** Haben zwei Namen etwas gemeinsam (ein Wort oder ein Wortstück, auch verhört: „Werbung“ und „Bewerbung“)? */
export const aehnlich = (a: string, b: string) => woerter(a).some((x) => woerter(b).some((y) => teilen(x, y)));

/** Die Aufgabe, die das Modell meint. Welche, entscheidet das Modell; der Code sucht sie nur: zuerst den Namen, den es in "gemeint"
 * nennt, genau so in der Liste (in der Probe war der Name richtig, die Nummer kaputt), dann die Nummer, dann einen
 * Namen, in dem das Genannte steht. Passt mehr als eine, fragt Alfred nach. */
export function gemeinte(w: Abhak, liste: Kandidat[]): Kandidat | null {
  const g = norm(String(w.gemeint ?? ""));
  const gleich = g ? liste.filter((x) => norm(x.titel) === g) : [];
  if (gleich.length === 1) return gleich[0];
  const n = typeof w.nummer === "number" ? w.nummer : Number(String(w.nummer ?? "").match(/\d+/)?.[0] ?? NaN);
  // Die Nummer zählt, wenn das Modell keinen Namen nennt oder einen, der zu ihr passt. Einmal nannte es den richtigen Namen
  // (die Aufgabe stand nicht zur Wahl) und die Nummer einer ganz anderen, und Alfred verschob die falsche
  if (Number.isInteger(n) && n >= 1 && liste[n - 1] && (!woerter(g).length || aehnlich(g, liste[n - 1].titel))) return liste[n - 1];
  const teil = g.length >= 4 ? liste.filter((x) => norm(x.titel).includes(g) || g.includes(norm(x.titel))) : [];
  return teil.length === 1 ? teil[0] : null;
}

/** Was Alfred zuletzt per Zuruf geändert hat, je Kanal: „Nimm das zurück“ gleich danach meint dann diese Aufgabe, nicht das Gedächtnis. */
const zuletzt = new Map<string, number>();
const NACHFRAGE_MS = 2 * 60_000;
export const kuerzlichGeaendert = (kanal: string) => Date.now() - (zuletzt.get(kanal) ?? 0) < NACHFRAGE_MS;
/** Was per Zuruf am Sprachgerät abgehakt wurde: Da hat Alfred schon laut geantwortet, die Feier sagt ihren Satz nicht noch einmal. */
const perStimme = new Map<number, number>();
export const perStimmeGeaendert = (id: number) => Date.now() - (perStimme.get(id) ?? 0) < 3 * 60_000;

const ART: Record<string, Was> = { erledigt: "erledigt", verschieben: "morgen", morgen: "morgen", weg: "unwichtig", ausfallen: "unwichtig" };

/** Die Rückfrage, wenn nicht klar ist, welche Aufgabe gemeint ist. */
export function nachfrage(liste: Kandidat[]): string {
  const vorn = liste.filter((x) => x.wo === "brett").map((x) => spr`„${x.titel}“`);
  if (!vorn.length) return spr`Welche Aufgabe meinst du? Sag mir einfach ihren Namen.`;
  return spr`Welche Aufgabe meinst du? Vorn stehen ${vorn.length === 1 ? vorn[0] : spr`${vorn.slice(0, -1).join(", ")} und ${vorn[vorn.length - 1]}`}.`;
}

/** Die weiteren Aufgaben, die das Modell unter "weitere" nennt, ohne die gemeinte und ohne doppelte. Gesucht wird wie bei der
 * gemeinten, nur über den Namen. Was es nicht eindeutig findet, fällt weg. */
export function weitereAus(w: Abhak, liste: Kandidat[], k: Kandidat): Kandidat[] {
  const da = new Set([k.id]);
  const out: Kandidat[] = [];
  // „alle wichtigen“, „alles“: Welche das sind, sucht der Code aus der Liste (das Modell sagt nur, welche Gruppe)
  if (w.auswahl === "wichtige" || w.auswahl === "alle")
    for (const x of liste) if (!da.has(x.id) && x.wo !== "erledigt" && (w.auswahl === "alle" || (x.wichtigkeit ?? 1) >= 2)) { da.add(x.id); out.push(x); }
  for (const name of String(w.weitere ?? "").split("|").map((x) => x.trim()).filter(Boolean)) {
    const x = gemeinte({ gemeint: name, tun: w.tun }, liste);
    if (x && !da.has(x.id)) { da.add(x.id); out.push(x); }
  }
  return out;
}

/** „A“, „A“ und „B“, „A“, „B“ und „C“ */
const namen = (ks: Kandidat[]) => {
  const t = ks.map((x) => spr`„${x.titel}“`);
  return t.length === 1 ? t[0] : spr`${t.slice(0, -1).join(", ")} und ${t[t.length - 1]}`;
};

/** Tut, was Kim per Zuruf will, und sagt, was geschehen ist und was auf dem Brett nachrückt. Gilt sein Satz für mehrere Aufgaben
 * (dieselbe Sache doppelt, oder er nennt mehrere), geschieht es mit allen. */
const gefragt = new Map<string, number>();
/** Gleich alle Aufgaben streichen: Da fragt Alfred einmal nach, ein zweites Mal binnen zwei Minuten gilt. In der Probe strich er auf „Lass
 * das Display bis Montag dunkel“ jede einzelne, gemeint war der Bildschirm. */
export function erstFragen(w: Pick<Abhak, "tun" | "auswahl">, wieViele: number, kanal: string, jetzt = Date.now()): string | null {
  if (w.tun !== "weg" || wieViele < 2 || !(wieViele > 3 || (w.auswahl && w.auswahl !== "genannte"))) return null;
  if (jetzt - (gefragt.get(kanal) ?? 0) < 2 * 60_000) { gefragt.delete(kanal); return null; }
  gefragt.set(kanal, jetzt);
  return spr`Soll ich wirklich ${wieViele} Aufgaben auf einmal streichen? Dann sag es noch einmal. Bisher habe ich nichts gestrichen.`;
}

export async function abhakWunsch(w: Abhak, liste: Kandidat[], kanal: string): Promise<string> {
  const k = gemeinte(w, liste) ?? gemeinte({ ...w, nummer: undefined }, await uebrige(liste));
  if (!k) return nachfrage(liste);
  const tag = heute();
  let bis: string | null = null;
  let ks: Kandidat[];
  if (w.tun === "zurueck") {
    ks = [k, ...weitereAus(w, liste, k)].filter((x) => x.wo === "erledigt" || x.wo === "verschoben");
    if (!ks.length) return spr`„${k.titel}“ ist gar nicht abgehakt.`;
    for (const x of ks) {
      if (x.wo === "erledigt") await hakenZurueck(x.id, kanal);
      else { await wiederHeute(x.id, kanal); await dringendNachVorn([x.id], false); }
    }
  } else {
    ks = [k, ...weitereAus(w, liste, k)].filter((x) => x.wo !== "erledigt");
    if (!ks.length) return spr`„${k.titel}“ ist schon abgehakt.`;
    if (ART[w.tun] === "morgen") {
      bis = tagAus(w.wann, tag, true);
      if (!bis) return spr`Bis wann soll ${namen(ks)} warten? Sag mir einen Tag.`;
      // Was erst an einem späteren Tag geht, bleibt dort, wie beim Vorziehen auf heute
      const zuFrueh = bis > tag ? ks.filter((x) => geplantSpaeter(x, bis!)) : [];
      ks = ks.filter((x) => !zuFrueh.includes(x));
      if (!ks.length) return zuFrueh.map((x) => spr`„${x.titel}“ geht erst ${wiederText(x.faellig!, tag)}.`).join(" ");
      if (bis === tag) return heuteVor(ks, tag, kanal, liste.filter((x) => x.wo === "brett" && !ks.some((y) => y.id === x.id)));
    }
    const frage = erstFragen(w, ks.length, kanal);
    if (frage) return frage;
    for (const x of ks) await aufgabeAendern(x.id, ART[w.tun] ?? "erledigt", kanal, bis ?? undefined, w.tun === "ausfallen" ? "bleibt" : w.tun === "weg" ? (w.wiederholung === "bleibt" ? "bleibt" : "endet") : w.wiederholung === "endet" ? "endet" : "bleibt");
  }
  zuletzt.set(kanal, Date.now());
  if (kanal === "geraet") for (const x of ks) perStimme.set(x.id, Date.now());
  const titel = namen(ks), viele = ks.length > 1;
  // Das Brett ordnet sich neu: Was erledigt ist, wandert zu „Geschafft“, das Nächste rückt nach
  const vorher = liste.filter((x) => x.wo === "brett").map((x) => x.id);
  const geaendert = new Set(ks.map((x) => x.id));
  const neu = await brett().then((b) => b.dinge.filter((d) => d.stand === "offen" && !vorher.includes(d.id) && !geaendert.has(d.id))).catch(() => []);
  const nach = neu.length ? spr` Neu vorn auf dem Brett: „${neu[0].titel}“.` : "";
  if (w.tun === "zurueck") return ks.every((x) => x.wo === "verschoben") ? spr`${titel} ${viele ? spr`sind` : spr`ist`} heute wieder dran.` : spr`${titel} ${viele ? spr`sind` : spr`ist`} wieder offen.`;
  if (bis) return spr`${titel} ${viele ? spr`kommen` : spr`kommt`} ${wiederText(bis, tag)} wieder.${nach}`;
  const reihe = await reiheText(ks, w.tun, tag);
  if (w.tun === "ausfallen") return spr`${titel} ${viele ? spr`fallen` : spr`fällt`} diesmal aus.${reihe}${nach}`;
  if (w.tun === "weg") return spr`${titel} ${viele ? spr`sind` : spr`ist`} gestrichen.${reihe}${nach}`;
  return spr`Erledigt: ${titel}.${reihe}${nach}`;
}

/** Geht die Sache an diesem Tag noch gar nicht (ein „am“-Tag, der nicht früher kann)? */
const geplantSpaeter = (x: Kandidat, tag: string) => !!(x.am_tag && !x.vorziehbar && x.faellig && x.faellig > tag);

/** Aufgaben auf heute vorziehen („Pack alles Wichtige auf heute, danach habe ich keine Zeit“). Sie stehen heute vor allem anderen, auch auf
 * dem Brett. Was erst an einem späteren Tag geht (ein „am“-Tag, der nicht früher kann), bleibt, und Alfred sagt es. Dazu, wie lange das
 * heute zusammen dauert. */
async function heuteVor(ks: Kandidat[], tag: string, kanal: string, schon: Kandidat[]): Promise<string> {
  const geht = ks.filter((x) => !geplantSpaeter(x, tag)), nicht = ks.filter((x) => geplantSpaeter(x, tag));
  for (const x of geht) await vorziehen(x.id, tag, kanal);
  if (geht.length) await dringendNachVorn(geht.map((x) => x.id), false).catch(() => []);
  zuletzt.set(kanal, Date.now());
  return vorgezogenText(geht, nicht, tag, schon);
}

/** Was nach dem Vorziehen gesagt wird (geprüft in abhaken.test.ts): alles, was heute dran ist, das Vorgezogene und was schon vorn
 * auf dem Brett stand (`schon`), und wie lange das zusammen dauert. Bei vielen nur die ersten drei mit Namen: Am Sprachgerät hört
 * Kim sonst eine halbe Minute lang Namen. */
export function vorgezogenText(vorgezogen: Kandidat[], nicht: Kandidat[], tag: string, schon: Kandidat[] = []): string {
  const teile: string[] = [], geht = vorgezogen.length ? [...vorgezogen, ...schon] : [];
  if (geht.length) {
    const min = geht.reduce((n, x) => n + (x.dauer_min ?? 0), 0), ohne = geht.filter((x) => !x.dauer_min).length;
    const dauer = min ? spr`, zusammen etwa ${dauerText(min)}${ohne ? spr` ohne ${ohne === 1 ? spr`eine` : ohne}, deren Dauer ich nicht kenne` : ""}` : "";
    teile.push(geht.length <= 4 ? spr`Heute dran: ${namen(geht)}${dauer}.` : spr`Heute dran sind jetzt ${geht.length} Aufgaben, vorn ${namen(geht.slice(0, 3))}${dauer}.`);
    if (min > 8 * 60) teile.push(spr`Das passt kaum an einen Tag. Sag mir, was davon warten kann.`);
  }
  for (const x of nicht) teile.push(spr`„${x.titel}“ geht erst ${wiederText(x.faellig!, tag)}.`);
  return teile.join(" ");
}

/** Offene Aufgaben, um die es in einer neuen Notiz schon gehen könnte: Ein Hauptwort aus ihrem Namen (groß geschrieben, ab vier
 * Buchstaben) steht auch in der Notiz. Einmal notierte Alfred „Den Keller mache ich doch heute“ als neue Aufgabe, obwohl
 * „Keller aufräumen“ verschoben in der Liste stand. Ob es dieselbe Sache ist, entscheidet danach das Modell. */
export function schonDa(notiz: string, liste: Kandidat[]): Kandidat[] {
  const inNotiz = new Set(notiz.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  return liste.filter((x) => x.wo !== "erledigt" && (x.titel.match(/\p{Lu}[\p{L}]{3,}/gu) ?? []).some((w) => inNotiz.has(w.toLowerCase())));
}

/** Bei wiederholten Aufgaben, wie es weitergeht: wann sie wieder dran sind, oder dass die Reihe endet. So hört Kim gleich, was Alfred
 * verstanden hat (nur diesmal oder für immer), und kann es richtigstellen. */
async function reiheText(ks: Kandidat[], tun: string, tag: string): Promise<string> {
  const reihen = ks.filter((x) => x.wiederholung);
  if (!reihen.length || !["erledigt", "weg", "ausfallen"].includes(tun)) return "";
  const naechste = await naechsteVon(reihen.map((x) => x.id)).catch(() => []);
  if (!naechste.length) return reihen.length === 1 ? spr` Sie wiederholt sich ab jetzt nicht mehr.` : spr` Sie wiederholen sich ab jetzt nicht mehr.`;
  if (naechste.length === 1 && ks.length === 1) return spr` Wieder dran ${wiederText(naechste[0].faellig, tag)}.`;
  return naechste.map((n) => spr` „${n.titel}“ ist wieder dran ${wiederText(n.faellig, tag)}.`).join("");
}
