// Wiederholte Aufgaben auf Zuruf: „Jeden Montag die Tonne rausstellen“, „Einmal im Monat die Zählerstände notieren“. Wie oft, liest das
// Modell aus Kims eigener Notiz (auswerten.ts, Feld "wiederholung"). Wann es wieder dran ist, rechnet der Code: Beim Rechnen mit Daten ist
// das Modell unzuverlässig.
//
// Es gibt immer nur eine offene Aufgabe je Reihe. Ist sie erledigt, legt Alfred die nächste an, vom Datum der Reihe aus gerechnet (nicht
// vom Tag des Abhakens): Die Tonne bleibt am Montag, auch wenn sie einmal am Dienstag abgehakt wurde. Bleibt eine liegen, kommt keine
// zweite dazu. Gestrichen endet die Reihe, außer Kim sagt, dass nur dieses eine Mal ausfällt (abhaken.ts). Mails und Dokumente bekommen
// keine Wiederholung: Die nächste Rechnung kommt ohnehin als eigene Mail.
import { db, heute, log, plusTage, spr } from "./grundlagen.ts";

/** Die Wörter so, wie das Modell sie von selbst schreibt, jedes mit einem anderen Anfang. */
export const WIEDERHOLUNGEN = ["täglich", "wöchentlich", "zweiwöchentlich", "monatlich", "vierteljährlich", "jährlich"] as const;
export type Wiederholung = (typeof WIEDERHOLUNGEN)[number];
export const istWiederholung = (w: unknown): w is Wiederholung => WIEDERHOLUNGEN.includes(w as Wiederholung);

/** Woher Alfred eine Wiederholung annimmt: nur aus dem, was Kim selbst sagt oder schreibt. */
export const EIGENE_QUELLEN = ["notiz", "telegram"];

/** Wie Alfred es sagt: "jeden Tag", "jede Woche" … */
export const WIE_OFT: Record<Wiederholung, string> = {
  täglich: spr`jeden Tag`, wöchentlich: spr`jede Woche`, zweiwöchentlich: spr`alle zwei Wochen`, monatlich: spr`jeden Monat`,
  vierteljährlich: spr`alle drei Monate`, jährlich: spr`jedes Jahr`,
};

const TAGE: Partial<Record<Wiederholung, number>> = { täglich: 1, wöchentlich: 7, zweiwöchentlich: 14 };
const MONATE: Partial<Record<Wiederholung, number>> = { monatlich: 1, vierteljährlich: 3, jährlich: 12 };

/** `anfang` plus n Monate. Der Tag bleibt, nur wo es ihn nicht gibt, gilt der letzte des Monats (31.1. → 28.2. → 31.3.). */
function plusMonate(anfang: string, n: number): string {
  const [j, m, t] = anfang.split("-").map(Number);
  const ziel = new Date(Date.UTC(j, m - 1 + n, 1));
  const letzter = new Date(Date.UTC(ziel.getUTCFullYear(), ziel.getUTCMonth() + 1, 0)).getUTCDate();
  ziel.setUTCDate(Math.min(t, letzter));
  return ziel.toISOString().slice(0, 10);
}

/** Das nächste Mal nach `nach`, vom Anfang der Reihe aus in ganzen Schritten. */
export function naechstesMal(anfang: string, w: Wiederholung, nach: string): string {
  const tage = TAGE[w], monate = MONATE[w]!;
  if (tage) {
    const n = Math.max(1, Math.floor((Date.parse(nach) - Date.parse(anfang)) / 86_400_000 / tage) + 1);
    const t = plusTage(anfang, n * tage);
    return t > nach ? t : plusTage(t, tage);
  }
  for (let k = 1; k < 2400; k++) {
    const t = plusMonate(anfang, k * monate);
    if (t > nach) return t;
  }
  return plusMonate(nach, monate);
}

/** Die nächste Aufgabe einer Reihe anlegen, wenn eine erledigt ist (oder nur diesmal gestrichen). Zurück kommt sie, oder null:
 * keine Reihe, oder es ist schon eine offen. */
export async function naechsteAnlegen(id: number, tag = heute()): Promise<{ id: number; faellig: string } | null> {
  const a = (await db.query(`SELECT id, eintrag_id, art, titel, faellig, wichtigkeit, vorlauf_tage, am_tag, vorziehbar, fuer, warum,
    naechster_schritt, dauer_min, modell, wiederholung, vorarbeit_lohnt, um, nachhaken, vorher_min FROM aufgabe WHERE id = $1`, [id])).rows[0];
  if (!a || !istWiederholung(a.wiederholung)) return null;
  const offen = await db.query(`SELECT 1 FROM aufgabe WHERE id <> $1 AND stand = 'offen' AND wiederholung IS NOT NULL
    AND (vorgaenger = $1 OR (eintrag_id IS NOT DISTINCT FROM $2 AND titel = $3))`, [id, a.eintrag_id, a.titel]);
  if (offen.rowCount) return null;
  const anfang = a.faellig ?? tag;
  const faellig = naechstesMal(anfang, a.wiederholung, anfang > tag ? anfang : tag);
  const r = await db.query(
    `INSERT INTO aufgabe (eintrag_id, art, titel, faellig, wichtigkeit, vorlauf_tage, am_tag, vorziehbar, fuer, warum, naechster_schritt, dauer_min,
       modell, wiederholung, vorgaenger, vorarbeit_lohnt, um, nachhaken, vorher_min)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
    [a.eintrag_id, a.art, a.titel, faellig, a.wichtigkeit, a.vorlauf_tage, a.am_tag, a.vorziehbar, a.fuer, a.warum, a.naechster_schritt,
      a.dauer_min, a.modell, a.wiederholung, a.id, a.vorarbeit_lohnt, a.um, a.nachhaken, a.vorher_min]);
  log(`Wiederholung: nächste Aufgabe ${r.rows[0].id} (${a.wiederholung}) nach ${id}`);
  return { id: r.rows[0].id, faellig };
}

/** Die offenen nächsten Aufgaben dieser Reihen (nach dem Abhaken), mit Titel und Tag. */
export async function naechsteVon(ids: number[]): Promise<{ titel: string; faellig: string }[]> {
  return (await db.query(`SELECT n.titel, n.faellig FROM aufgabe n WHERE n.stand = 'offen' AND n.wiederholung IS NOT NULL AND n.faellig IS NOT NULL
    AND n.id <> ALL($1::int[]) AND (n.vorgaenger = ANY($1::int[]) OR EXISTS (SELECT 1 FROM aufgabe a WHERE a.id = ANY($1::int[])
      AND a.eintrag_id IS NOT DISTINCT FROM n.eintrag_id AND a.titel = n.titel)) ORDER BY n.faellig`, [ids])).rows;
}

/** Ein Haken wurde zurückgenommen: Die schon angelegte nächste Aufgabe der Reihe fällt wieder weg, solange sie unberührt offen ist. */
export async function naechsteZuruecknehmen(id: number): Promise<void> {
  await db.query("DELETE FROM aufgabe WHERE vorgaenger = $1 AND stand = 'offen' AND verschoben = 0", [id]);
}
