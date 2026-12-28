// Belohnung beim Abhaken: eine kleine Feier, Punkte und ein Tagesbalken. Eine Organisationshilfe: Die Punkte zeigen, was geschafft ist.
// Kein Tageslimit, keine Serien, kein Ziel, das man verfehlen kann, und nie ein Satz, der Schuld macht („nur 2 Punkte“). Liegt eine Woche
// unter der letzten, sagt Alfred einfach nichts zum Vergleich.
//
// Die Punkte rechnet der Code aus dem, was schon da ist (erledigt_am, faellig, wichtigkeit, dringend), ohne eigene Tabelle. Den Satz zur
// Feier schreibt das Modell im Hintergrund, jedes Mal neu. Das Brett hängt an der Wand: Ist die Sache vertraulich, nennt der Satz sie
// nicht.
import { TZ, db, env, heute, log, plusTage, uhrzeit, fest, spr } from "./grundlagen.ts";
import { denkenImHintergrund } from "./denker.ts";
import { feld, type Kandidat } from "./rangfolge.ts";

/** Punkte je Eisenhower-Feld am Tag des Erledigens: wichtig und dringend, wichtig, dringend, weder noch. */
export const FELD_PUNKTE = { 1: 30, 2: 20, 3: 15, 4: 10 } as const;
/** Was schon über der Frist war, bringt etwas dazu: Gerade das Liegengebliebene anzupacken, kostet am meisten. */
export const UEBERFAELLIG = 10;

export type Erledigt = Pick<Kandidat, "art" | "faellig" | "wichtig" | "wichtigkeit" | "dringend" | "vorlauf_tage" | "dauer_min" | "am_tag"> & {
  /** Der Tag, an dem es erledigt wurde (JJJJ-MM-TT, Berliner Zeit). */
  tag: string;
};

/** Das Eisenhower-Feld am Tag des Erledigens, nach derselben Regel wie die Rangfolge. */
const feldAm = (d: Erledigt) => feld({ ...d, id: 0, titel: "", naechster_schritt: "", erstellt: d.tag, verschoben: 0, verschoben_auf: null } as Kandidat, d.tag);

/** Punkte für eine erledigte Aufgabe: das Eisenhower-Feld an dem Tag, an dem sie erledigt wurde, dazu etwas für Überfälliges. */
export function punkteFuer(d: Erledigt): number {
  return FELD_PUNKTE[feldAm(d)] + (d.faellig && d.faellig < d.tag ? UEBERFAELLIG : 0);
}

/** Wie viele Punkte ein üblicher Tag hat: der Durchschnitt der Tage, an denen etwas erledigt wurde (auf 5 gerundet). 0 = noch keiner.
 * Daran misst sich der Tagesbalken. Tage ohne Haken zählen nicht mit: Ein freier Tag drückt den Balken nicht. */
export function ueblicherTag(summen: number[]): number {
  const da = summen.filter((s) => s > 0);
  if (!da.length) return 0;
  return Math.max(5, Math.round(da.reduce((a, b) => a + b, 0) / da.length / 5) * 5);
}

/** Der Satz im Abendrückblick. Leer, wenn nichts erledigt ist (dann sagt der Rückblick schon genug). Der Vergleich zur Vorwoche
 * kommt nur, wenn diese Woche vorn liegt: Ein Satz, der zeigt, dass es weniger war, hilft niemandem beim Anfangen. */
export function abendSatz(tag: { punkte: number; anzahl: number }, woche: number, vorwoche: number): string {
  const teile: string[] = [];
  if (tag.punkte > 0) teile.push(spr`Heute ${tag.punkte} Punkte für ${tag.anzahl === 1 ? spr`eine erledigte Sache` : spr`${tag.anzahl} erledigte Dinge`}.`);
  if (woche > tag.punkte) teile.push(spr`Diese Woche bisher ${woche} Punkte.`);
  if (woche > vorwoche && vorwoche > 0) teile.push(spr`Das sind ${woche - vorwoche} mehr als letzte Woche um diese Zeit.`);
  return teile.length ? `🏅 ${teile.join(" ")}` : "";
}

// ── Aus der Datenbank ───────────────────────────────────────────────────────

type Zeile = Erledigt & { id: number };
const SPALTEN = `a.id, a.art, a.faellig, a.wichtig, a.wichtigkeit, a.dringend, a.vorlauf_tage, a.am_tag, a.vorziehbar, a.dauer_min,
  (a.erledigt_am AT TIME ZONE '${TZ}')::date AS tag`;
/** Berliner Mitternacht eines Tages, für Vergleiche mit erledigt_am. */
const MITTERNACHT = (n: number) => `(($${n}::date)::timestamp AT TIME ZONE '${TZ}')`;

/** Was erledigt ist: ab Mitternacht des Tages `von` bis vor dem Zeitpunkt `bis`. Wieder Geöffnetes zählt nicht mehr. */
async function erledigt(von: string, bis: Date): Promise<Zeile[]> {
  return (await db.query(`SELECT ${SPALTEN} FROM aufgabe a WHERE a.stand = 'erledigt' AND a.erledigt_am >= ${MITTERNACHT(1)}
    AND a.erledigt_am < $2 ORDER BY a.erledigt_am`, [von, bis])).rows as Zeile[];
}
const summe = (z: Zeile[]) => z.reduce((s, d) => s + punkteFuer(d), 0);

export type Tagesstand = { punkte: number; anzahl: number; ueblich: number; zuletzt: number | null };

/** Für den Balken auf dem Brett: die Punkte des Tages, ein üblicher Tag der zwei Wochen davor und was zuletzt erledigt wurde
 * (daran merkt das Brett, dass es feiern soll, auch wenn per Zuruf, Telegram oder Google Tasks abgehakt wurde). */
export async function tagesstand(tag = heute(), jetzt = new Date()): Promise<Tagesstand> {
  const heutige = (await erledigt(tag, jetzt)).filter((d) => d.tag === tag);
  const frueher = (await db.query(`SELECT ${SPALTEN} FROM aufgabe a WHERE a.stand = 'erledigt' AND a.erledigt_am >= ${MITTERNACHT(1)}
    AND a.erledigt_am < ${MITTERNACHT(2)}`, [plusTage(tag, -14), tag])).rows as Zeile[];
  const jeTag = new Map<string, number>();
  for (const d of frueher) jeTag.set(d.tag, (jeTag.get(d.tag) ?? 0) + punkteFuer(d));
  return { punkte: summe(heutige), anzahl: heutige.length, ueblich: ueblicherTag([...jeTag.values()]), zuletzt: heutige.at(-1)?.id ?? null };
}

const montag = (tag: string) => plusTage(tag, -((new Date(tag + "T12:00:00Z").getUTCDay() + 6) % 7));

/** Der Satz für den Abendrückblick: heute, diese Woche bis jetzt und dieselbe Spanne letzte Woche. */
export async function abendText(tag = heute(), jetzt = new Date()): Promise<string> {
  try {
    const heutige = (await erledigt(tag, jetzt)).filter((d) => d.tag === tag);
    const woche = summe(await erledigt(montag(tag), jetzt));
    const vorwoche = summe(await erledigt(plusTage(montag(tag), -7), new Date(jetzt.getTime() - 7 * 86_400_000)));
    return abendSatz({ punkte: summe(heutige), anzahl: heutige.length }, woche, vorwoche);
  } catch (e) {
    log("Belohnung, Abend:", (e as Error).message);
    return "";
  }
}

// ── Der Satz zur Feier ──────────────────────────────────────────────────────

/** Wenn das Modell nicht antwortet: ein schlichter Satz. Nur Ersatz, sonst schreibt das Modell jedes Mal einen neuen. */
export const ERSATZ = [spr`Erledigt. Sehr ordentlich.`, spr`Wieder eine Sache weniger.`, spr`Abgehakt. So gefällt mir das.`, spr`Das wäre erledigt. Bravo.`];

export const LOB_FRAGE = () => fest`Du bist Alfred, ${env("ALFRED_CHARAKTER") === "schlicht" ? "{{ein freundlicher Assistent}}" : "{{ein britischer Butler}} mit trockenem Humor"}. Kim hat gerade eine seiner Aufgaben erledigt. Würdige das mit einem kurzen Satz, höchstens 14 Wörter, jedes Mal anders, warm und mit Stil, nie übertrieben, ohne „Super“ oder „Toll“, ohne Ausrufezeichen-Kaskaden und ohne Druck für das, was noch offen ist. Du duzt Kim, auch als Butler: „du“, nie „Sie“. Der Satz steht groß auf einem Bildschirm an der Wand, den alle im Haushalt sehen.
thema: ein Wort, worum es bei der Aufgabe geht (zum Beispiel Haushalt, Einkauf, Familie, Arbeit, Gesundheit, Geld, Schulden).
vertraulich: true, wenn andere im Haushalt oder Besuch die Aufgabe besser nicht sehen sollten, etwa bei Gesundheit, Therapie, Beratung, Schulden oder Mahnungen. Sonst false.
zeile: der Satz. Ist die Aufgabe vertraulich, nennt der Satz weder die Aufgabe noch ihr Thema.
Antworte als JSON in einer Zeile: {"thema":"…","vertraulich":false,"zeile":"…"}`;
// "zeile" steht im Alphabet nach "thema" und "vertraulich": Ollama schreibt die Felder in dieser Reihenfolge, der Satz kommt nach dem Urteil
export const LOB_SCHEMA = { type: "object", properties: { thema: { type: "string" }, vertraulich: { type: "boolean" }, zeile: { type: "string" } }, required: ["thema", "vertraulich", "zeile"] };

const woerter = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 5);
/** Darf der Satz an die Wand? Nein, wenn er leer oder zu lang ist, oder wenn die Sache vertraulich ist (oder das Modell es offen
 * lässt) und er ein Wort aus ihrem Titel nennt. Das prüft der Code, nicht das Modell: Es soll den Titel weglassen, tut es aber nicht immer. */
export function zeigbar(satz: unknown, titel: string, vertraulich: unknown): string | null {
  const s = String(satz ?? "").replace(/\s+/g, " ").trim().replace(/^["„“'»]+|["“”'«]+$/g, "");
  if (!s || s.length > 140) return null;
  if (vertraulich !== false) {
    const imTitel = new Set(woerter(titel));
    if (woerter(s).some((w) => imTitel.has(w))) return null;
  }
  return s;
}

/** Die Angaben fürs Modell: die Aufgabe, ihr Feld, ob sie überfällig war, wie viel heute schon geschafft ist, was zuletzt gesagt wurde.
 * `titel` null: Die Aufgabe ist vertraulich, das Modell erfährt sie gar nicht. */
export function lobAngaben(d: Erledigt, titel: string | null, heuteSchon: number, zuletztGesagt: string[], uhr = ""): string {
  const art = { 1: "wichtig und dringend", 2: "wichtig, hatte Zeit", 3: "dringend, weniger wichtig", 4: "weder wichtig noch dringend" }[feldAm(d)];
  return [`AUFGABE: ${titel ?? "(vertraulich: Alfred nennt sie nicht und deutet nicht an, worum es ging)"}`, `Feld: ${art}`, ...(d.faellig && d.faellig < d.tag ? [`War überfällig (Frist ${d.faellig}).`] : []),
    `Heute erledigt, mit dieser: ${heuteSchon}`, ...(uhr ? [`Uhrzeit: ${uhr}`] : []),
    ...(zuletztGesagt.length ? [`ZULETZT GESAGT (sag es diesmal anders):\n${zuletztGesagt.map((z) => `- ${z}`).join("\n")}`] : [])].join("\n");
}

/** Der Satz zu einer erledigten Aufgabe, oder null. Nennt das Modell die Sache vertraulich (oder lässt es offen), schreibt es den Satz ein
 * zweites Mal, ohne die Aufgabe zu kennen: In der Probe ließ es den Titel weg, deutete das Thema aber an. Was es nicht weiß,
 * kann es nicht andeuten. */
export async function satzFuer(d: { titel: string } & Erledigt, heuteSchon: number, zuletztGesagt: string[], uhr = ""): Promise<string | null> {
  const frage = (titel: string | null) => denkenImHintergrund<{ thema?: string; vertraulich?: boolean; zeile?: string }>(LOB_FRAGE(),
    lobAngaben(d, titel, heuteSchon, zuletztGesagt, uhr), LOB_SCHEMA, 25, 120, 1, 0.9);
  const r = await frage(d.titel);
  if (r?.vertraulich === false) return zeigbar(r.zeile, d.titel, false);
  return zeigbar((await frage(null))?.zeile, d.titel, true);
}

const gesagt = new Map<number, { satz: string; punkte: number }>();
const laeuft = new Map<number, Promise<{ satz: string; punkte: number } | null>>();
const zuletzt: string[] = [];
const gesprochen = new Set<number>();

/** Der Satz zu einer Aufgabe, die heute erledigt wurde, mit ihren Punkten. Jede Sache bekommt ihren Satz einmal: Fragen zwei Bretter (Wand
 * und Laptop) gleichzeitig, schreibt das Modell nur einen. Ist die Sache nicht heute erledigt, gibt es nichts.
 * `laut`: Alfred sagt den Satz auch am Sprachgerät (einmal je Sache), außer es wurde per Zuruf abgehakt: Da hat er schon geantwortet. Der
 * Satz ist derselbe, der an der Wand steht: Bei Vertraulichem nennt er die Sache nicht (satzFuer). Früher sprach er nur, wenn am
 * Brett selbst abgehakt wurde. Wer in Google Tasks abhakte, hörte sonst nichts. */
export async function lob(rohId: unknown, laut = false): Promise<{ satz: string | null; punkte: number }> {
  const id = Number(rohId);
  if (!Number.isInteger(id) || id <= 0) return { satz: null, punkte: 0 };
  if (!gesagt.has(id) && !laeuft.has(id)) laeuft.set(id, satzSchreiben(id).finally(() => laeuft.delete(id)));
  const fertig = gesagt.get(id) ?? (await laeuft.get(id)) ?? null;
  if (!fertig) return { satz: null, punkte: 0 };
  if (laut && !gesprochen.has(id)) { gesprochen.add(id); void sagen(id, fertig.satz); }
  return fertig;
}

/** Den Satz am Sprachgerät sagen, wenn es frei ist. Sonst fällt er weg (die Brücke spielt nichts in ein Gespräch hinein).
 * Die Stimme wird erst hier geladen: sprache.ts hängt über einrichten.ts an haushalt.ts, und das lädt das Brett und damit diese Datei
 * (abhaken.ts genauso). */
async function sagen(id: number, satz: string) {
  const [satellit, sprache, { fuersOhr }, { perStimmeGeaendert }] = await Promise.all([import("./satellit.ts"), import("./sprache.ts"),
    import("./sprechweise.ts"), import("./abhaken.ts")]);
  if (!satellit.lage().da || perStimmeGeaendert(id)) return;
  try { satellit.ansageLegen(satz, sprache.wav(await sprache.sprechen(fuersOhr(satz))).toString("base64")); }
  catch (e) { log("Belohnung, Sprachgerät:", (e as Error).message); }
}

async function satzSchreiben(id: number): Promise<{ satz: string; punkte: number } | null> {
  const tag = heute();
  const d = (await db.query(`SELECT ${SPALTEN}, a.titel FROM aufgabe a WHERE a.id = $1 AND a.stand = 'erledigt'`, [id])).rows[0] as (Zeile & { titel: string }) | undefined;
  if (!d || d.tag !== tag) return null;
  const punkte = punkteFuer(d);
  const heuteSchon = (await tagesstand(tag)).anzahl;
  let satz: string | null = null;
  try {
    const los = Date.now();
    satz = await satzFuer(d, heuteSchon, zuletzt, uhrzeit());
    // Im Protokoll nur, ob es geklappt hat, nie die Aufgabe
    log(`Belohnung: Satz ${satz ? "geschrieben" : "verworfen"} in ${Date.now() - los} ms`);
  } catch (e) { log("Belohnung, Satz:", (e as Error).message); }
  if (!satz) satz = ERSATZ[Math.floor(Math.random() * ERSATZ.length)];
  else { zuletzt.push(satz); if (zuletzt.length > 4) zuletzt.shift(); }
  const fertig = { satz, punkte };
  gesagt.set(id, fertig);
  if (gesagt.size > 200) gesagt.delete(gesagt.keys().next().value!);
  if (gesprochen.size > 200) gesprochen.delete(gesprochen.values().next().value!);
  return fertig;
}
