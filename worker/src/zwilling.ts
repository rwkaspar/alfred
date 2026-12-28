// Dieselbe Sache kann an zwei Stellen stehen, etwa in der Aufgabenliste und in der Haushaltsaufteilung. Hakt Kim etwas ab,
// sieht Alfred nach, ob noch etwas offen ist, das dieselbe Sache meint, hakt es mit ab und sagt es in Telegram, mit einer Taste
// zum Zurücknehmen.
//
// Ähnliche Titel sucht der Code über die Vektoren heraus. Nah heißt aber nicht gleich: „Bad putzen“ und „Küche putzen“ liegen näher
// beieinander als „Staubsaugen“ und „Wohnung saugen“. Ob es dieselbe Sache ist, entscheidet das Modell mit
// einer engen Frage, je Paar einmal. Ins Protokoll kommen nur Nummern.
import { abstand, datumKurz, db, fest, heute, log, merkerLesen, merkerSetzen, vektoren, spr } from "./grundlagen.ts";
import { denkenImHintergrund } from "./denker.ts";
import { erreichbar, h, senden } from "./telegram.ts";

/** Bis zu diesem Abstand kommt eine offene Aufgabe in Frage. Gemessen mit erfundenen Paaren: dieselbe Sache lag
 * zwischen 0,09 und 0,36, verschiedene Sachen ab 0,25. Was darunter liegt, entscheidet das Modell. */
export const NAH = 0.4;
const HOECHSTENS = 3;

/** `dran`: verschoben auf, sonst fällig. `am_tag`/`vorziehbar` wie in auswerten.ts: ohne am_tag eine Frist („bis“), mit am_tag der
 * geplante Tag (früher ginge auch) oder der früheste. */
export type Zeile = { id: number; titel: string; quelle: string | null; dran: string | null; am_tag?: boolean; vorziehbar?: boolean };

/** Was erst an einem späteren Tag getan werden darf, ist nie mit erledigt: In der Probe hielt das Modell „Tablette nehmen“
 * von heute und von morgen für dieselbe Sache. */
export const kommtInFrage = (z: Zeile, tag: string) => !(z.am_tag && !z.vorziehbar && z.dran && z.dran > tag);

/** Der Tag einer Aufgabe in Worten, so, wie er gemeint ist. */
export function wann(z: Zeile, tag: string): string {
  if (!z.dran) return "ohne Tag";
  if (z.dran <= tag) return z.dran === tag ? "heute dran" : `dran seit ${datumKurz(z.dran)}`;
  return !z.am_tag ? `Frist bis ${datumKurz(z.dran)}` : z.vorziehbar ? spr`geplant für ${datumKurz(z.dran)}` : `erst am ${datumKurz(z.dran)}`;
}

export { abstand };

/** Die offenen Aufgaben, die dem Titel am nächsten liegen: höchstens drei, alle unter NAH, die nächste zuerst. */
export function naechste<T>(ziel: number[], offen: { z: T; v: number[] }[]): T[] {
  return offen.map((o) => ({ z: o.z, d: abstand(ziel, o.v) })).filter((o) => o.d < NAH)
    .sort((a, b) => a.d - b.d).slice(0, HOECHSTENS).map((o) => o.z);
}

const HERKUNFT: Record<string, [string, string]> = {
  aufgaben: ["aus seiner Aufgabenliste", "aus deiner Aufgabenliste"],
  haushalt: ["aus der Haushaltsaufteilung", "aus der Haushaltsaufteilung"],
  notiz: ["von ihm notiert", "von dir notiert"], telegram: ["von ihm notiert", "von dir notiert"],
  mail: ["aus einer Mail", "aus einer Mail"], paperless: ["aus einem Dokument", "aus einem Dokument"],
};
/** Woher eine Aufgabe kommt, in Worten: für das Modell über Kim (`du` false) oder für Kim selbst. */
export const herkunft = (quelle: string | null, du = false) => HERKUNFT[quelle ?? ""]?.[du ? 1 : 0] ?? (quelle ? `aus ${quelle}` : "");

const beschreibung = (z: Zeile, tag: string) => `„${z.titel}“ (${[herkunft(z.quelle), wann(z, tag)].filter(Boolean).join(", ")})`;

export const GLEICH_FRAGE = (fertig: Zeile, offen: Zeile, tag: string) => fest`Heute ist ${datumKurz(tag)}. Kim hat eben abgehakt: ${beschreibung(fertig, tag)}.
Bei Alfred steht noch offen: ${beschreibung(offen, tag)}.
Ist mit dem Abhaken auch das Offene erledigt? Antworte als JSON in einer Zeile:
"getan": was Kim mit dem Abgehakten getan hat, als Tätigkeit mit Gegenstand, höchstens sechs Wörter.
"offen": was beim Offenen zu tun ist, als Tätigkeit mit Gegenstand, höchstens sechs Wörter.
"sache": "dieselbe", wenn mit dem Getanen auch das Offene geschafft ist: dasselbe Ergebnis für dasselbe Mal, nur an zwei Stellen, mit anderen Worten oder auf einem anderen Weg eingetragen. "andere", wenn danach beim Offenen noch etwas zu tun bleibt: ein anderer Gegenstand, Raum, Empfänger oder Anlass, ein weiterer Schritt davor oder danach, oder ein anderes Mal.`;
// Erst beide Tätigkeiten getrennt, dann das Urteil (Ollama schreibt die Felder in der Reihenfolge des Alphabets). Mit nur einem
// Feld „grund“ für beide kippte „Einkaufsliste schreiben“ gegen „Einkaufen“ in der Probe einmal auf „dieselbe“
const GLEICH_SCHEMA = {
  type: "object", properties: { getan: { type: "string" }, offen: { type: "string" }, sache: { type: "string", enum: ["andere", "dieselbe"] } },
  required: ["getan", "offen", "sache"],
};

const SYSTEM = fest`Du hilfst Alfred, Kims Organisationshilfe. Seine Aufgaben kommen aus mehreren Listen, manchmal steht dieselbe Sache in zwei davon.`;

/** Fragt das Modell, ob die offene Aufgabe mit der abgehakten erledigt ist. Ohne Antwort gilt „andere“: Ein Haken zu wenig
 * schadet weniger als einer an etwas, das noch zu tun ist. */
export async function dieselbe(fertig: Zeile, offen: Zeile, tag = heute()): Promise<boolean> {
  try { return (await denkenImHintergrund<{ sache?: string }>(SYSTEM, GLEICH_FRAGE(fertig, offen, tag), GLEICH_SCHEMA, 60, 100)).sache === "dieselbe"; }
  catch (f) { log("Zwilling, Rückfrage:", (f as Error).message); return false; }
}

/** Paare, die Kim wieder getrennt hat („war etwas anderes“): Die fragt Alfred nicht noch einmal. */
const paar = (a: string, b: string) => [a, b].map((t) => t.trim().toLowerCase()).sort().join("\n");
async function getrennt(): Promise<string[]> { return (await merkerLesen<string[]>("zwilling_getrennt")) ?? []; }

const SPALTEN = "a.id, a.titel, e.quelle, COALESCE(a.verschoben_auf, a.faellig)::text AS dran, a.am_tag, a.vorziehbar";

/** Kim hat Aufgabe `id` abgehakt: Was noch offen ist und dieselbe Sache meint, hakt Alfred mit ab. `abhaken` erledigt eine
 * Aufgabe (aus tagesplan.ts hereingereicht, ohne selbst wieder hierher zu kommen). Gibt die mit abgehakten zurück. */
export async function mitAbhaken(id: number, abhaken: (id: number) => Promise<unknown>, tag = heute()): Promise<Zeile[]> {
  const fertig = (await db.query(`SELECT ${SPALTEN} FROM aufgabe a LEFT JOIN eintrag e ON e.id = a.eintrag_id WHERE a.id = $1`, [id])).rows[0] as Zeile | undefined;
  if (!fertig) return [];
  // Nicht die nächste derselben Reihe (wiederholung.ts): Die hat Alfred eben selbst angelegt
  const offen = ((await db.query(
    `SELECT ${SPALTEN} FROM aufgabe a LEFT JOIN eintrag e ON e.id = a.eintrag_id
      WHERE a.stand = 'offen' AND a.art IN ('aufgabe','frist') AND a.id <> $1 AND a.vorgaenger IS DISTINCT FROM $1 AND a.fuer = ''`, [id])).rows as Zeile[])
    .filter((z) => kommtInFrage(z, tag));
  if (!offen.length) return [];
  const [ziel, ...v] = await vektoren([fertig.titel, ...offen.map((o) => o.titel)]);
  const nein = new Set(await getrennt());
  const fragen = naechste(ziel, offen.map((z, i) => ({ z, v: v[i] }))).filter((z) => !nein.has(paar(fertig.titel, z.titel)));
  const mit: Zeile[] = [];
  for (const z of fragen) if (await dieselbe(fertig, z, tag)) { await abhaken(z.id); mit.push(z); }
  if (mit.length) await merkerSetzen("zwilling_mit", [...(await zusammen()), ...mit.map((z) => `${z.id}-${fertig.id}`)].slice(-100));
  log(`Zwilling ${id}: ${fragen.length} geprüft, ${mit.length} mit abgehakt${mit.length ? ` (${mit.map((z) => z.id).join(", ")})` : ""}`);
  if (mit.length && erreichbar()) {
    for (const z of mit) await senden(
      `☑️ Auch abgehakt: <b>${h(z.titel)}</b>${z.quelle ? ` (${herkunft(z.quelle, true)})` : ""}. Das war dieselbe Sache wie „${h(fertig.titel)}“.`,
      [[{ text: "↩️ war etwas anderes", callback_data: `z:${z.id}-${fertig.id}` }]]).catch((e) => log("Zwilling, Telegram:", (e as Error).message));
  }
  return mit;
}

/** Welche Paare Alfred selbst zusammen abgehakt hat („offen-fertig“). Nur die nimmt „war etwas anderes“ zurück: Eine Taste aus einer
 * anderen Datenbank oder eine alte kann so nichts Falsches öffnen. */
async function zusammen(): Promise<string[]> { return (await merkerLesen<string[]>("zwilling_mit")) ?? []; }

/** „war etwas anderes“: Das Paar fragt Alfred nicht mehr. Die Aufgabe wieder zu öffnen, macht der Aufrufer (hakenZurueck).
 * null, wenn Alfred diese beiden nicht zusammen abgehakt hat. */
export async function trennen(offenId: number, fertigId: number): Promise<string | null> {
  if (!(await zusammen()).includes(`${offenId}-${fertigId}`)) return null;
  const r = (await db.query("SELECT id, titel FROM aufgabe WHERE id = ANY($1)", [[offenId, fertigId]])).rows as { id: number; titel: string }[];
  const a = r.find((z) => z.id === offenId), b = r.find((z) => z.id === fertigId);
  if (!a) return null;
  if (b) await merkerSetzen("zwilling_getrennt", [...(await getrennt()).filter((p) => p !== paar(a.titel, b.titel)), paar(a.titel, b.titel)].slice(-200));
  return a.titel;
}
