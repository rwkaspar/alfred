// Einen Eingang in den Wissensspeicher legen: Eintrag, Abschnitte, Vektoren. Doppeltes wird erkannt.
import { db, log, vektoren, vektorText } from "./grundlagen.ts";
import { pruefsumme, zerlegen } from "./text.ts";

export type Eingang = {
  /** Name der Quelle aus der Konfiguration, oder "telegram" bzw. "beispiel" */
  quelle: string;
  quelle_id: string;
  titel: string;
  absender?: string;
  datum?: Date;
  text: string;
  link?: string | null;
  /** Bei Quellen mit mehreren Listen: aus welcher der Eintrag kommt */
  aus_liste?: string | null;
  tags?: string[];
  /** gesetzt = geht nicht zur KI. "werbung" bekommt auch keine Vektoren, "alt" bleibt durchsuchbar. */
  vorfilter?: string | null;
  /** Wer das Original sehen darf. Fehlt die Angabe, gilt "alle" (so ist es zu Hause immer). Eine leere Liste heißt: niemand. */
  sichtbar_fuer?: string[];
};

/** Wer alles sehen darf, was für alle ist. Zu Hause ist das der einzige Nutzer. */
export const ALLE = ["alle"];
const gleicheListe = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

/** Legt den Eingang an oder aktualisiert ihn. Gibt die ID zurück und ob er neu, geändert oder gleich ist. */
export async function eintragSpeichern(e: Eingang): Promise<{ id: number; ergebnis: "neu" | "geaendert" | "gleich" }> {
  const summe = pruefsumme(e.titel + "\n" + e.text);
  const sichtbar = e.sichtbar_fuer ?? ALLE;
  const alt = (await db.query("SELECT id, pruefsumme, sichtbar_fuer FROM eintrag WHERE quelle = $1 AND quelle_id = $2", [e.quelle, e.quelle_id])).rows[0];
  if (alt?.pruefsumme === summe) {
    // Der Text ist gleich, aber das Recht kann sich geändert haben: Das gilt sofort, auch in der Suche
    if (!gleicheListe(alt.sichtbar_fuer, sichtbar)) {
      await db.query("UPDATE eintrag SET sichtbar_fuer = $2 WHERE id = $1", [alt.id, sichtbar]);
      await db.query("UPDATE abschnitt SET sichtbar_fuer = $2 WHERE eintrag_id = $1", [alt.id, sichtbar]);
    }
    return { id: alt.id, ergebnis: "gleich" };
  }

  const r = await db.query(
    `INSERT INTO eintrag (quelle, quelle_id, titel, absender, datum, text, link, tags, pruefsumme, vorfilter, sichtbar_fuer, aus_liste)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (quelle, quelle_id) DO UPDATE SET titel=$3, absender=$4, datum=$5, text=$6, link=$7, tags=$8,
       pruefsumme=$9, vorfilter=$10, sichtbar_fuer=$11, aus_liste=$12, zerlegt=false, ausgewertet=NULL, versuche=0, verbunden=NULL
     RETURNING id`,
    [e.quelle, e.quelle_id, e.titel.slice(0, 300), (e.absender ?? "").slice(0, 200), e.datum ?? new Date(), e.text,
     e.link ?? null, e.tags ?? [], summe, e.vorfilter ?? null, sichtbar, e.aus_liste ?? null]);
  const id: number = r.rows[0].id;
  if (alt) await db.query("DELETE FROM verbindung WHERE a = $1 OR b = $1", [id]);   // der neue Text kann zu anderem gehören (verbinden.ts)
  if (e.vorfilter !== "werbung") {
    try { await abschnitteSchreiben(id, e.titel, e.text, sichtbar); }
    catch (f) { log(`Vektoren für Eintrag ${id} später:`, (f as Error).message); }
  }
  return { id, ergebnis: alt ? "geaendert" : "neu" };
}

async function abschnitteSchreiben(id: number, titel: string, text: string, sichtbar: string[]) {
  const teile = zerlegen(text);
  // Der Betreff gehört in jeden Vektor, sonst verliert ein Abschnitt aus der Mitte seinen Bezug
  const v = teile.length ? await vektoren(teile.map((t) => `${titel}\n${t}`)) : [];
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    await c.query("DELETE FROM abschnitt WHERE eintrag_id = $1", [id]);
    for (let i = 0; i < teile.length; i++) {
      await c.query("INSERT INTO abschnitt (eintrag_id, nr, text, embedding, sichtbar_fuer) VALUES ($1,$2,$3,$4,$5)", [id, i, teile[i], vektorText(v[i]), sichtbar]);
    }
    await c.query("UPDATE eintrag SET zerlegt = true WHERE id = $1", [id]);
    await c.query("COMMIT");
  } catch (f) {
    await c.query("ROLLBACK");
    throw f;
  } finally {
    c.release();
  }
}

/** Einträge, bei denen der Vektor-Rechner beim Einlesen nicht erreichbar war, nachholen. */
export async function vektorenNachholen(max = 50): Promise<number> {
  const offen = (await db.query(
    "SELECT id, titel, text, sichtbar_fuer FROM eintrag WHERE NOT zerlegt AND vorfilter IS DISTINCT FROM 'werbung' ORDER BY datum DESC LIMIT $1", [max])).rows;
  let n = 0;
  for (const e of offen) {
    try { await abschnitteSchreiben(e.id, e.titel, e.text, e.sichtbar_fuer); n++; }
    catch { break; }
  }
  return n;
}
