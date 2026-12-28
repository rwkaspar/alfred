// Alfreds eigene Liste in einer Aufgaben-App (z. B. „Alfred“ in Google Tasks).
// Dort steht, was heute auf dem Brett steht: Alfred legt die Punkte an und nimmt sie wieder heraus.
//   bei Alfred abgehakt            → dort abgehakt
//   bei Alfred raus (unwichtig) oder nicht mehr auf dem Brett (neuer Tag) → dort entfernt
//   dort abgehakt oder gelöscht    → bei Alfred erledigt
// Welche Werkzeuge das tun, steht in alfred.json unter "spiegel".
import { db, env, log, merkerLesen, spr } from "./grundlagen.ts";
import { amPfad, einmal, einsetzen, konfig, ohneLeere, type Aufruf, type Spiegel } from "./mcp.ts";
import { aufgabeAendern, dauerText } from "./tagesplan.ts";

export const spiegelBereit = (s: Spiegel | undefined = konfig().spiegel): s is Spiegel =>
  !!s && !!konfig().mcpServers[s.server] && (s.braucht ?? []).every((n) => !!env(n));

type Zeile = { id: number; titel: string; stand: string; faellig: string | null; naechster_schritt: string | null; dauer_min: number | null; link: string | null; quelle: string; dort_id: string | null };
type Ruf = (tool: string, args?: Record<string, unknown>) => Promise<any>;

const args = (a: Aufruf, werte: Record<string, unknown>) => ohneLeere(einsetzen(a.args ?? {}, werte));
/** Was im Punkt dort unter dem Titel steht: der erste Schritt, die Schätzung und der Weg zum Original. */
export const notiz = (z: Pick<Zeile, "naechster_schritt" | "dauer_min" | "link">) =>
  [z.naechster_schritt ? spr`Erster Schritt: ${z.naechster_schritt}` : "", dauerText(z.dauer_min) ? spr`Dauert etwa ${dauerText(z.dauer_min)}.` : "", z.link ?? ""].filter(Boolean).join("\n");

let laeuft: Promise<unknown> | null = null;
let nochmal = false;

/** Die Liste auf den Stand des Bretts bringen. Läuft nie doppelt: Kommt währenddessen ein Wunsch dazu, folgt ein zweiter Durchgang. */
export async function spiegeln(): Promise<Record<string, number> | null> {
  const s = konfig().spiegel;
  if (!spiegelBereit(s)) return null;
  if (laeuft) { nochmal = true; await laeuft.catch(() => {}); return null; }
  const lauf = einmal(s.server, (ruf) => abgleich(s, ruf));
  laeuft = lauf;
  try {
    const zahlen = await lauf;
    if (Object.values(zahlen).some((n) => n > 0)) log("Eigene Liste:", JSON.stringify(zahlen));
    return zahlen;
  } finally {
    laeuft = null;
    if (nochmal) { nochmal = false; spiegelnBald(); }
  }
}

let wecker: ReturnType<typeof setTimeout> | null = null;
/** Nach einer Änderung am Brett (Haken, neu gefüllt): gleich nachziehen, aber nicht für jeden Tipp einzeln. Hierauf wartet niemand. */
export function spiegelnBald(ms = 3000) {
  if (!spiegelBereit()) return;
  if (wecker) clearTimeout(wecker);
  wecker = setTimeout(() => { wecker = null; spiegeln().catch((e) => log("Eigene Liste:", (e as Error).message)); }, ms);
}

/** Alles herausnehmen, was Alfred in die Liste gelegt hat und was dort noch steht. Für den Fall, dass die eigene Liste abgeschaltet wird. */
export async function spiegelRaeumen(): Promise<number> {
  const s = konfig().spiegel;
  const zeilen = (await db.query("SELECT dort_id FROM spiegel WHERE weg_am IS NULL")).rows as { dort_id: string }[];
  let raus = 0;
  if (spiegelBereit(s) && zeilen.length) {
    await einmal(s.server, async (ruf) => {
      for (const z of zeilen) {
        try { await ruf(s.entfernen.tool, args(s.entfernen, { id: z.dort_id })); raus++; } catch { /* dort schon weg */ }
      }
    }).catch((e) => log("Eigene Liste räumen:", (e as Error).message));
  }
  await db.query("UPDATE spiegel SET weg_am = now() WHERE weg_am IS NULL");
  return raus;
}

async function abgleich(s: Spiegel, ruf: Ruf) {
  const zahlen = { angelegt: 0, dort_abgehakt: 0, dort_entfernt: 0, hier_erledigt: 0 };
  const blatt = await merkerLesen<{ dinge: number[]; fest?: number[]; geschafft?: number[]; weitere?: number[] }>("fokus");
  const aufBrett = blatt ? [...(blatt.fest ?? []), ...blatt.dinge, ...(blatt.geschafft ?? []), ...(blatt.weitere ?? [])] : [];

  // Was dort offen ist. Klappt das nicht, bricht der Durchgang hier ab: Ohne diese Liste wüsste Alfred nicht, was dort abgehakt wurde
  const antwort = await ruf(s.offen.tool, args(s.offen, {}));
  const eintraege = s.offen.eintraege ? amPfad(antwort, s.offen.eintraege) : antwort;
  if (!Array.isArray(eintraege)) throw new Error(spr`Die eigene Liste lässt sich nicht lesen.`);
  const dortOffen = new Set(eintraege.map((e) => String(amPfad(e, s.offen.id ?? "id"))));

  const zeilen = (await db.query(
    `SELECT a.id, a.titel, a.stand, a.faellig::text, a.naechster_schritt, a.dauer_min, e.link, e.quelle, s.dort_id
       FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id
       LEFT JOIN spiegel s ON s.aufgabe_id = a.id AND s.weg_am IS NULL
      WHERE s.aufgabe_id IS NOT NULL OR a.id = ANY($1::int[])`, [aufBrett])).rows as Zeile[];
  const weg = (id: number) => db.query("UPDATE spiegel SET weg_am = now() WHERE aufgabe_id = $1", [id]);

  // 1. Was schon dort steht
  for (const z of zeilen.filter((x) => x.dort_id)) {
    const dort = dortOffen.has(z.dort_id!);
    try {
      if (z.stand === "erledigt") {
        if (dort) { await ruf(s.erledigen.tool, args(s.erledigen, { id: z.dort_id })); zahlen.dort_abgehakt++; }
        await weg(z.id);
      } else if (z.stand !== "offen" || !aufBrett.includes(z.id)) {
        if (dort) { await ruf(s.entfernen.tool, args(s.entfernen, { id: z.dort_id })); zahlen.dort_entfernt++; }
        await weg(z.id);
      } else if (!dort) {
        // dort abgehakt (oder gelöscht): gilt auch bei Alfred
        await weg(z.id);
        await aufgabeAendern(z.id, "erledigt", "google");
        zahlen.hier_erledigt++;
      }
    } catch (e) { log(`Eigene Liste, „${z.titel.slice(0, 40)}“:`, (e as Error).message); }
  }

  // 2. Was auf dem Brett offen ist und dort noch fehlt. Von unten nach oben: Neue Punkte landen dort oben, so steht am Ende Ding 1 ganz oben
  const neu = zeilen.filter((z) => !z.dort_id && z.stand === "offen" && !(s.nicht_aus ?? []).includes(z.quelle))
    .sort((a, b) => aufBrett.indexOf(b.id) - aufBrett.indexOf(a.id));
  for (const z of neu) {
    try {
      const faellig = z.faellig?.slice(0, 10) ?? "";
      const r = await ruf(s.anlegen.tool, args(s.anlegen, { titel: z.titel, notiz: notiz(z), faellig, faellig_zeit: faellig ? `${faellig}T00:00:00.000Z` : "" }));
      const dortId = String(amPfad(r, s.anlegen.id ?? "id") ?? "");
      if (!dortId || dortId === "undefined") throw new Error("Die Liste hat keine Kennung für den neuen Punkt genannt.");
      await db.query(
        `INSERT INTO spiegel (aufgabe_id, dort_id) VALUES ($1, $2)
         ON CONFLICT (aufgabe_id) DO UPDATE SET dort_id = $2, angelegt = now(), weg_am = NULL`, [z.id, dortId]);
      zahlen.angelegt++;
    } catch (e) { log(`Eigene Liste, „${z.titel.slice(0, 40)}“ anlegen:`, (e as Error).message); }
  }
  return zahlen;
}
