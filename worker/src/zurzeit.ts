// Erinnerung zur Uhrzeit („Tablette nehmen“, „Kinder abholen“). Alfred meldet eine Aufgabe
// mit Uhrzeit (aufgabe.um) an ihrem Tag zur Uhrzeit, oder `vorher_min` Minuten vorher, wenn dann etwas anfängt und Kim vorher los muss
// (auswerten.ts, ZEIT_FRAGE). Mit `nachhaken` fragt er danach nach, bis Kim abgehakt hat: nach 15, 30 und 60 Minuten, dann stündlich, bis
// 22 Uhr. Nachts fragt er höchstens in den ersten zwei Stunden nach (Tablette um halb sechs), und was aus einer Mail stammt, meldet er
// nachts nur als Nachricht, nie laut: Wer schläft, kann ohnehin nichts abhaken.
//
// Rechnet jemand zu dieser Uhrzeit mit Kim (Telefonat, Videogespräch), erinnert Alfred eine Viertelstunde vorher und zur Uhrzeit noch
// einmal. Eine einzige Erinnerung auf die Minute ist schnell verpasst. Das gilt auch für Gespräche aus dem Kalender. Welche das sind, sagt
// verabredet.ts. An Termine, zu denen Kim hin muss und für die Alfred keine Fahrzeit kennt („Training“), erinnert er einmal, eine halbe
// Stunde vorher. Mit Fahrzeit erinnert losgehen.ts.
//
// Nennt Kim die Uhrzeit selbst, gilt sie wie ein Wecker: Die Erinnerung kommt auch, wenn der Schieber auf „Aus“ steht oder
// Alfred angehalten ist (anhalten.ts: „Kims eigene Timer und Wecker klingeln“). An den Kalender erinnert er dann nicht, wie beim Losgehen.
// Das Anstupsen (anstupsen.ts) lässt solche Aufgaben an ihrem Tag in Ruhe, sonst käme „Tablette nehmen“ schon mittags. Laut am Sprachgerät
// nur ab der Stufe „Dranbleiben“ und nie mit dem Titel: Was im Raum gesagt wird, hören auch andere.
import { db, heute, log, merkerLesen, merkerSetzen, uhrzeit, spr } from "./grundlagen.ts";
import { erreichbar, h, senden, type Taste } from "./telegram.ts";
import { abgehakteZeiten, uhrKurz } from "./tagesplan.ts";
import { STUFEN, stufe } from "./anstupsen.ts";
import { angehalten } from "./anhalten.ts";
import { termineHeute, wegBekannt } from "./losgehen.ts";
import type { Terminzeile } from "./quellen.ts";
import { VORHER_MIN, WARTET_MIN } from "./rangfolge.ts";
import { istRuf, mussHin, urteile, type Urteile } from "./verabredet.ts";
import * as satellit from "./satellit.ts";
import * as sprache from "./sprache.ts";
import { fuersOhr } from "./sprechweise.ts";

/** Abstände der Nachfragen in Minuten, danach stündlich. */
export const NACHFRAGEN_MIN = [15, 30, 60];
export const NACHFRAGEN_BIS = "22:00";
/** Davor ist Nacht: So lange nach der Uhrzeit fragt Alfred dann noch nach, danach erst wieder am Morgen. */
export const NACHFRAGEN_VON = "07:00", NACHTS_NOCH_MIN = 120;
/** Woher eine Uhrzeit stammt, die nicht Kim genannt hat. */
const FREMDE_QUELLEN = ["mail", "paperless"];
/** Ohne Nachhaken: Ist die Zeit so lange vorbei (Alfred lief nicht), kommt die Erinnerung nicht mehr. */
export const SPAETESTENS_MIN = 180;
/** „in 15 Min“ unter einer Erinnerung. */
export const PAUSE_MIN = 15;

/** So lange nach dem Anfang stupst Alfred nichts anderes an, wenn er die Dauer nicht kennt. */
export const DANACH_MIN = 30;

/** `id`: die Nummer der Aufgabe, bei einem Termin aus dem Kalender eine Kennung (Text). `auch`: So heißt es im Kalender. `fremd`: Die
 * Uhrzeit steht in einer Mail oder einem Dokument, Kim hat sie nicht selbst genannt. */
export type Fall = { id: number | string; titel: string; art: string; um: string; nachhaken: boolean; vorher_min: number; dauer_min?: number | null; auch?: string; fremd?: boolean };
/** Was Alfred zu einer Aufgabe heute schon gesagt hat. `mal`: wie oft, `zuletzt` wann (ms), `pause_bis`: „in 15 Min“ gedrückt. */
export type Stand = { tag: string; mal: number; zuletzt: number; pause_bis?: number };

export const minuten = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Was jetzt zu tun ist: die erste Erinnerung, eine Nachfrage oder nichts. Rein, damit es sich ohne Uhr prüfen lässt. */
export function wasJetzt(f: Fall, s: Stand | undefined, tag: string, jetztMin: number, jetztMs: number): "erinnern" | "jetzt" | "nachfragen" | null {
  const st = s?.tag === tag ? s : undefined;
  // „in 15 Min“ vor der Uhrzeit gedrückt: Dann ist es noch keine Nachfrage, sondern dieselbe Erinnerung
  if (st?.pause_bis) return jetztMs < st.pause_bis ? null : jetztMin < minuten(f.um) ? "erinnern" : jetztMin === minuten(f.um) ? "jetzt" : "nachfragen";
  const start = minuten(f.um) - f.vorher_min, zweimal = f.vorher_min === WARTET_MIN;
  if (!st?.mal) {
    if (jetztMin < start) return null;
    if (!f.nachhaken && jetztMin > start + SPAETESTENS_MIN) return null;
    return "erinnern";
  }
  // Jemand wartet: zur Uhrzeit noch einmal, wenn die letzte Erinnerung davor kam (höchstens zehn Minuten zu spät). In ganzen Minuten: Mit
  // Sekunden gerechnet kommt eine Erinnerung sonst doppelt
  const zuletztUm = jetztMin - (Math.floor(jetztMs / 60_000) - Math.floor(st.zuletzt / 60_000));
  if (zweimal && zuletztUm < minuten(f.um) && jetztMin >= minuten(f.um) && jetztMin <= minuten(f.um) + 10) return "jetzt";
  if (!f.nachhaken || jetztMin >= minuten(NACHFRAGEN_BIS)) return null;
  // Nachgefragt wird erst nach der Uhrzeit selbst: Bei „Kinder abholen um 15 Uhr“ kommt die Erinnerung um 14:30, die erste
  // Nachfrage nicht vor 15:15 (in der Probe fragte Alfred um 14:46 „noch offen seit 15:00?“)
  if (jetztMin < minuten(f.um) + NACHFRAGEN_MIN[0]) return null;
  if (jetztMin < minuten(NACHFRAGEN_VON) && (f.fremd || jetztMin > minuten(f.um) + NACHTS_NOCH_MIN)) return null;
  const abstand = NACHFRAGEN_MIN[Math.max(0, st.mal - (zweimal ? 2 : 1))] ?? 60;
  return jetztMs - st.zuletzt >= abstand * 60_000 ? "nachfragen" : null;
}

/** Darf er es jetzt laut sagen? Nachts nur, was Kim selbst auf diese Uhrzeit gelegt hat. */
export const darfLaut = (f: Fall, jetztMin: number): boolean => !f.fremd || (jetztMin >= minuten(NACHFRAGEN_VON) && jetztMin < minuten(NACHFRAGEN_BIS));

/** Der Text in Telegram. `jetztMin`: für „in 20 Minuten“, wenn die Erinnerung vor der Uhrzeit kommt. */
export function text(f: Fall, was: "erinnern" | "jetzt" | "nachfragen", jetztMin: number): string {
  const um = uhrKurz(f.um), titel = `<b>${h(f.titel)}</b>${f.auch ? spr` (im Kalender: ${h(f.auch)})` : ""}`;
  if (was === "nachfragen") return spr`⏰ Noch offen seit ${um} Uhr: ${titel}. Schon erledigt?`;
  if (was === "jetzt") return spr`⏰ Jetzt, ${um} Uhr: ${titel}`;
  const bis = minuten(f.um) - jetztMin;
  return bis > 0 ? spr`⏰ Um ${um} Uhr: ${titel}. Noch ${bis} Minuten.` : spr`⏰ ${um} Uhr: ${titel}`;
}

/** Laut nie mit Titel. */
export const lautText = (f: Fall, was: "erinnern" | "jetzt" | "nachfragen") =>
  was === "nachfragen" ? spr`Deine Erinnerung von ${uhrKurz(f.um)} Uhr ist noch offen.`
    : f.vorher_min !== WARTET_MIN ? typeof f.id === "string" ? spr`Um ${uhrKurz(f.um)} Uhr hast du einen Termin.` : spr`Deine Erinnerung für ${uhrKurz(f.um)} Uhr.`
    : was === "jetzt" ? spr`Es ist ${uhrKurz(f.um)} Uhr, dein Termin fängt an.` : spr`Um ${uhrKurz(f.um)} Uhr hast du einen Termin.`;

/** Einen Termin aus dem Kalender hakt niemand ab: keine Tasten. */
export const tastenFuer = (f: Fall): Taste[][] | undefined => typeof f.id === "string" ? undefined : [[
  { text: spr`✅ erledigt`, callback_data: `e:${f.id}` }, { text: spr`⏰ in ${PAUSE_MIN} Min`, callback_data: `n:${f.id}` }, { text: spr`➡️ morgen`, callback_data: `m:${f.id}` }]];

/** Hat diese Aufgabe heute oder später ihre eigene Erinnerung? Dann lässt das Anstupsen sie in Ruhe. Liegt eine mit Uhrzeit hinter
 * ihrem Tag, erinnert das Anstupsen wie an alles andere, außer sie ist täglich: Dann ist sie heute wieder zur Uhrzeit dran. */
export const eigeneZeit = (d: { um?: string | null; faellig?: string | null; verschoben_auf?: string | null; wiederholung?: string | null }, tag: string) => {
  const dran = String(d.verschoben_auf ?? d.faellig ?? "").slice(0, 10);
  return !!d.um && !!dran && (dran >= tag || d.wiederholung === "täglich");
};

/** Fängt gleich etwas an, wobei jemand mit Kim rechnet oder zu dem er hin muss, oder läuft es gerade? Dann stupst Alfred nichts
 * anderes an. Wie lange ein Termin aus dem Kalender läuft, rechnet `imTermin` (losgehen.ts). */
export const geradeFest = (f: { um: string; art: string; vorher_min: number; dauer_min?: number | null }, jetztMin: number): boolean =>
  (f.art === "termin" || f.vorher_min > 0) && jetztMin >= minuten(f.um) - Math.max(f.vorher_min, WARTET_MIN) && jetztMin < minuten(f.um) + (f.dauer_min || DANACH_MIN);

/** Dasselbe für heute, aus der Datenbank und dem Kalender. */
export async function jetztFest(jetzt = new Date()): Promise<boolean> {
  const m = minuten(uhrzeit(jetzt));
  return [...await heuteMitZeit(heute(jetzt)), ...await ausKalender(jetzt)].some((f) => geradeFest(f, m));
}

/** Die Aufgaben mit Uhrzeit, die heute dran sind. Eine tägliche, die gestern liegen blieb, ist heute wieder dran. */
async function heuteMitZeit(tag: string): Promise<Fall[]> {
  return (await db.query(
    `SELECT a.id, a.titel, a.art, to_char(a.um, 'HH24:MI') AS um, a.nachhaken, a.vorher_min, a.dauer_min,
            EXISTS (SELECT 1 FROM eintrag e WHERE e.id = a.eintrag_id AND e.quelle = ANY($2::text[])) AS fremd FROM aufgabe a
      WHERE a.stand = 'offen' AND a.um IS NOT NULL
        AND (COALESCE(a.verschoben_auf, a.faellig) = $1 OR (a.wiederholung = 'täglich' AND COALESCE(a.verschoben_auf, a.faellig) < $1))`,
    [tag, FREMDE_QUELLEN])).rows as Fall[];
}

/** Die Termine aus dem Kalender, an die Alfred hier erinnert, soweit sie noch kommen oder gerade angefangen haben: Gespräche und alles,
 * wo Kim ohne bekannte Fahrzeit hin muss. Verlegt jemand den Termin, ist es ein neuer Fall, und die Erinnerung kommt zur neuen Zeit. */
export function kalenderFaelle(termine: Terminzeile[], u: Urteile, weg: (ort: string | undefined) => number | null, jetzt: number): Fall[] {
  return termine.flatMap((t) => {
    const wegDa = weg(t.ort) !== null, ruf = istRuf(t, u, wegDa);
    if (!ruf && !mussHin(t, u, wegDa, jetzt)) return [];
    const beginn = Date.parse(t.beginn!), dauer = t.ende ? Math.round((Date.parse(t.ende) - beginn) / 60_000) : DANACH_MIN;
    return jetzt < beginn + Math.min(dauer || DANACH_MIN, DANACH_MIN) * 60_000
      ? [{ id: `k:${beginn}:${t.titel ?? ""}`.slice(0, 80), titel: t.titel ?? spr`Termin`, art: "termin", um: uhrzeit(new Date(beginn)), nachhaken: false, vorher_min: ruf ? WARTET_MIN : VORHER_MIN, dauer_min: dauer }]
      : [];
  });
}

/** Dieselbe Uhrzeit aus einer Mail und aus dem Kalender: eine Nachricht mit beiden Titeln, nicht zwei. Ob es dieselbe Sache ist, muss
 * Alfred dafür nicht wissen, denn genannt sind beide. Ist das eine ein Gespräch und zum anderen muss er hin, bleiben es zwei. */
export function zusammenlegen(aufgaben: Fall[], termine: Fall[]): Fall[] {
  const aus = aufgaben.map((a) => ({ ...a }));
  for (const r of termine) {
    const a = aus.find((x) => x.um === r.um && !x.auch && typeof x.id === "number" && (x.vorher_min === r.vorher_min || (x.art === "termin" && !x.vorher_min)));
    if (!a) { aus.push(r); continue; }
    a.vorher_min = r.vorher_min;
    a.fremd = false;      // steht auch in Kims Kalender
    if (a.titel !== r.titel) a.auch = r.titel;
  }
  return aus;
}

async function ausKalender(jetzt: Date): Promise<Fall[]> {
  if (!stufe() || await angehalten()) return [];
  const termine = await termineHeute(jetzt);
  if (!termine?.some((t) => t.beginn)) return [];
  // Schon abgehakt (das Telefonat aus der Mail, das auch im Kalender steht): nicht noch einmal erinnern
  const fertig = await abgehakteZeiten(heute(jetzt));
  return kalenderFaelle(termine, await urteile(), await wegBekannt(), jetzt.getTime()).filter((f) => !fertig.includes(f.um));
}

const SCHLUESSEL = "zurzeit";
let laeuft = false;

/** Jede Minute, eigenständig neben der Runde (haupt.ts): Einsortieren und Vorarbeit dauern manchmal mehrere Minuten, so lange käme sonst
 * auch keine Erinnerung. */
export async function zurZeit(jetzt = new Date()): Promise<void> {
  if (laeuft || !erreichbar()) return;
  laeuft = true;
  try { await erinnern(jetzt); } finally { laeuft = false; }
}

async function erinnern(jetzt: Date): Promise<void> {
  const tag = heute(jetzt), jetztMin = minuten(uhrzeit(jetzt)), ms = jetzt.getTime();
  const faelle = zusammenlegen(await heuteMitZeit(tag), await ausKalender(jetzt).catch((e) => { log("Zur Uhrzeit, Kalender:", (e as Error).message); return []; }));
  const stand: Record<string, Stand> = (await merkerLesen<Record<string, Stand>>(SCHLUESSEL)) ?? {};
  let geaendert = false;
  for (const [id, s] of Object.entries(stand)) if (s.tag !== tag) { delete stand[id]; geaendert = true; }
  for (const f of faelle) {
    const was = wasJetzt(f, stand[f.id], tag, jetztMin, ms);
    if (!was) continue;
    // Erst merken, dann senden: Geht das Senden schief, kommt die Erinnerung nicht jede Minute neu
    stand[f.id] = { tag, mal: (stand[f.id]?.tag === tag ? stand[f.id].mal : 0) + 1, zuletzt: ms };
    geaendert = true;
    await merkerSetzen(SCHLUESSEL, stand);
    await senden(text(f, was, jetztMin), tastenFuer(f)).catch((e) => log("Zur Uhrzeit, Telegram:", (e as Error).message));
    if (STUFEN[stufe()].laut && darfLaut(f, jetztMin) && satellit.lage().da) {
      try { satellit.ansageLegen(lautText(f, was), sprache.wav(await sprache.sprechen(fuersOhr(lautText(f, was)))).toString("base64")); }
      catch (e) { log("Zur Uhrzeit, Sprachgerät:", (e as Error).message); }
    }
    // Die Kennung aus dem Kalender enthält den Titel, der gehört nicht ins Protokoll
    log(`Zur Uhrzeit: ${typeof f.id === "number" ? `Aufgabe ${f.id}` : `Kalender ${f.um}`}, ${was} (${stand[f.id].mal}. Mal)`);
  }
  if (geaendert) await merkerSetzen(SCHLUESSEL, stand);
}

/** „in 15 Min“: Die Erinnerung kommt in einer Viertelstunde wieder, auch ohne Nachhaken. Gibt den Titel zurück, oder null. */
export async function pause(id: number, jetzt = Date.now()): Promise<string | null> {
  const r = (await db.query("SELECT titel FROM aufgabe WHERE id = $1 AND stand = 'offen'", [id])).rows[0];
  if (!r) return null;
  const tag = heute(new Date(jetzt));
  const stand: Record<string, Stand> = (await merkerLesen<Record<string, Stand>>(SCHLUESSEL)) ?? {};
  const alt = stand[id]?.tag === tag ? stand[id] : { tag, mal: 1, zuletzt: jetzt };
  stand[id] = { ...alt, zuletzt: jetzt, pause_bis: jetzt + PAUSE_MIN * 60_000 };
  await merkerSetzen(SCHLUESSEL, stand);
  return r.titel;
}
