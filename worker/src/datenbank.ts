// Alfred hält seine Datenbank selbst auf Stand. Vorher wurde jede Datei aus db/ von Hand eingespielt.
// Bei jemandem, der Alfred zu Hause aufspielt, gibt es niemanden, der das tut: Nach einer neuen Fassung fehlte eine Spalte, und Alfred
// stünde still. Jetzt sieht er beim Start nach, was neu ist, und spielt es ein, jede Datei ganz oder gar nicht.
import { readdirSync, readFileSync } from "node:fs";
import { db, env, log } from "./grundlagen.ts";

const MERKER = "db_stand";
/** Bis zu dieser Datei wurde von Hand eingespielt. Wer ihre Spalte schon hat, hat auch alles davor. */
const VON_HAND_BIS = "2026-12-22-vorziehen.sql";

/** Welche Dateien noch fehlen, der Reihe nach (die Namen fangen mit dem Datum an). `merker`: was laut Alfred schon drin ist, null = er
 * hat noch nie nachgesehen. `vonHand`: Die Datenbank ist auf dem Stand vom 22.12. (von Hand oder frisch aus schema.sql). */
export function offeneDateien(da: string[], merker: string[] | null, vonHand: boolean): string[] {
  const sql = da.filter((d) => /^\d{4}-\d\d-\d\d-[\w-]+\.sql$/.test(d)).sort();
  if (merker) return sql.filter((d) => !merker.includes(d));
  return vonHand ? sql.filter((d) => d > VON_HAND_BIS) : sql;
}

export async function datenbankPflegen(ordner = env("ALFRED_DB_ORDNER", "/db")): Promise<number> {
  let da: string[];
  try { da = readdirSync(ordner); } catch { log(`Datenbank: Der Ordner ${ordner} fehlt, Änderungen spiele ich nicht ein.`); return 0; }
  const c = await db.connect();
  try {
    await c.query("SELECT pg_advisory_lock(20261222)");      // nie zwei zugleich
    const gibt = async (sql: string) => !!(await c.query(sql)).rows[0]?.da;
    if (!(await gibt("SELECT to_regclass('public.eintrag') IS NOT NULL AS da"))) {
      await c.query("BEGIN");
      await c.query(readFileSync(`${ordner}/schema.sql`, "utf8"));
      await c.query("COMMIT");
      log("Datenbank: neu angelegt.");
    }
    const merker = (await c.query("SELECT wert FROM zustand WHERE schluessel = $1", [MERKER])).rows[0]?.wert ?? null;
    const vonHand = await gibt("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'aufgabe' AND column_name = 'vorgezogen_auf') AS da");
    const offen = offeneDateien(da, merker, vonHand);
    const drin = new Set<string>(merker ?? da.filter((d) => /^\d{4}-/.test(d) && !offen.includes(d)));
    const merken = () => c.query("INSERT INTO zustand (schluessel, wert) VALUES ($1, $2) ON CONFLICT (schluessel) DO UPDATE SET wert = $2, geaendert = now()", [MERKER, JSON.stringify([...drin].sort())]);
    for (const datei of offen) {
      await c.query("BEGIN");
      try {
        await c.query(readFileSync(`${ordner}/${datei}`, "utf8"));
        drin.add(datei);
        await merken();
        await c.query("COMMIT");
        log(`Datenbank: ${datei} eingespielt.`);
      } catch (e) {
        await c.query("ROLLBACK");
        throw new Error(`Datenbank: ${datei} ging nicht (${(e as Error).message}). Es wurde nichts davon übernommen.`);
      }
    }
    if (!merker && !offen.length) await merken();
    return offen.length;
  } finally {
    await c.query("ROLLBACK").catch(() => {});
    await c.query("SELECT pg_advisory_unlock(20261222)").catch(() => {});
    c.release();
  }
}
