// Das Gespräch mit Alfred festhalten, egal über welchen Kanal es läuft. Die Chat-Seite zeigt es an.
import { db, heute, log, mitName } from "./grundlagen.ts";
import { anstossen } from "./gedaechtnis.ts";

export type Taste = { text: string; callback_data: string };
type Zeile = { id: number; von: "du" | "alfred"; text: string; tasten: Taste[][] | null; kanal: string; zeit: Date };

/** Eine Nachricht festhalten. Geht das einmal nicht, läuft das Gespräch trotzdem weiter.
 * Was Kim sagt, liest danach das Gedächtnis. `lernen: false` nimmt einen Satz davon aus (am Sprachgerät ohne Weckwort gesagt).
 * Zurück kommt die Nummer der Zeile. */
export async function merken(von: "du" | "alfred", text: string, tasten?: Taste[][] | null, kanal = "seite", lernen = true): Promise<number | null> {
  try {
    const r = await db.query("INSERT INTO gespraech (von, text, tasten, kanal, lernen) VALUES ($1,$2,$3,$4,$5) RETURNING id", [von, von === "alfred" ? mitName(text) : text, tasten?.length ? JSON.stringify(tasten) : null, kanal, lernen]);
    anstossen();      // auch nach Alfreds Antwort: Gelernt wird erst, wenn das Gespräch eine Weile ruht
    return Number(r.rows[0].id);
  } catch (e) { log("Gespräch festhalten:", (e as Error).message); return null; }
}

/** Tasten, die zu einer Aufgabe gehören (erledigt, morgen, unwichtig, später, anfangen, in 15 Minuten). */
const ZUR_AUFGABE = new Set(["e", "m", "u", "s", "a", "n"]);
const ANDERE_TAGE = 3;
/** Welche Tasten unter einer Nachricht stehen bleiben. Die zu einer Aufgabe, solange sie offen ist. Alle anderen (eine fertige Mail
 * senden, eine neue Fähigkeit einspielen, das Anhalten aufheben) drei Tage lang oder bis jemand sie drückt (tastenWeg): Früher gab
 * es sie nur in Telegram, und die App auf dem Handy soll dasselbe können. */
export function tastenDa(tasten: Taste[][], offen: Set<number>, alterMs: number): Taste[][] {
  const da = (t: Taste) => {
    const [k, nr] = t.callback_data.split(":");
    return ZUR_AUFGABE.has(k) ? offen.has(Number(nr)) : alterMs < ANDERE_TAGE * 86_400_000;
  };
  return tasten.filter((reihe) => reihe.every(da));
}
/** Eine Taste wurde gedrückt, die nur einmal gilt: Sie verschwindet überall im Verlauf. */
export async function tastenWeg(daten: string) {
  if (ZUR_AUFGABE.has(daten.split(":")[0])) return;
  await db.query("UPDATE gespraech SET tasten = NULL WHERE tasten @> $1::jsonb", [JSON.stringify([[{ callback_data: daten }]])]).catch((e) => log("Tasten wegnehmen:", (e as Error).message));
}

/** Die letzten Nachrichten, älteste zuerst. Tasten bleiben nur stehen, solange es noch etwas zu entscheiden gibt:
 * Was über einen anderen Kanal schon abgehakt wurde, verliert sie auch hier. */
export async function letzte(anzahl = 80) {
  const zeilen = (await db.query("SELECT id, von, text, tasten, kanal, zeit FROM gespraech ORDER BY id DESC LIMIT $1", [anzahl])).rows.reverse() as Zeile[];
  const nummer = (t: Taste) => Number(t.callback_data.split(":")[1]);
  const ids = [...new Set(zeilen.flatMap((z) => (z.tasten ?? []).flat().map(nummer)))].filter(Number.isInteger);
  const offen = new Set<number>(ids.length
    ? (await db.query("SELECT id FROM aufgabe WHERE id = ANY($1::int[]) AND stand = 'offen' AND (verschoben_auf IS NULL OR verschoben_auf <= $2)", [ids, heute()])).rows.map((r) => r.id)
    : []);
  return zeilen.map((z) => ({
    id: Number(z.id), von: z.von, text: z.text, kanal: z.kanal, zeit: z.zeit.getTime(),
    tasten: tastenDa(z.tasten ?? [], offen, Date.now() - z.zeit.getTime()),
  }));
}
