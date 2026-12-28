// Gleichlauf: Bildschirm, Sprachgerät und Chat wissen voneinander, was gerade los war.
//
// Die Daten lagen immer an einer Stelle, aber jedes Gespräch sah nur seinen eigenen letzten Wortwechsel. Am Sprachgerät wusste Alfred
// nicht, woran er fünf Minuten vorher in Telegram erinnert hatte, nicht, was in Google Tasks oder am Brett abgehakt worden war, und nach
// einer Rückfrage nicht mehr, worum es zwei Sätze vorher ging. Hier steht deshalb, was auf allen Wegen geschieht, und jede Antwort des
// Modells bekommt die letzten 30 Minuten davon als flachen Block.
//
// Die Wortwechsel stehen schon in `gespraech` (alle Kanäle, auch was Alfred in Telegram von sich aus schreibt). In `geschehen` kommt nur,
// was dort fehlt: Haken, Verschieben, Streichen von jedem Weg, was in Google Tasks abgehakt wurde, und was Alfred am Sprachgerät von sich
// aus gesagt hat. Nach zwei Tagen löscht Alfred es selbst. Ins Protokoll kommen nie Inhalte.
import { db, datumKurz, log, uhrzeit, fest } from "./grundlagen.ts";
import { fuersOhr } from "./sprechweise.ts";

/** Woher etwas kam. Die Kanäle der Gespräche (geraet, telegram, seite) und die Wege der Aufgaben (fokus = Brett, liste = die
 * Aufgabenliste, google = Google Tasks, mcp = ein anderer Agent, alfred = Alfred von sich aus). */
export const WEGE: Record<string, string> = {
  geraet: "am Sprachgerät", telegram: "in Telegram", seite: "im Chat", fokus: "am Brett", brett: "am Brett",
  liste: "in der Aufgabenliste", google: "in Google Tasks", mcp: "über einen anderen Agenten", alfred: "Alfred von sich aus",
};
const wegName = (weg: string) => WEGE[weg] ?? (weg ? `über ${weg}` : "");

/** So weit zurück reicht der Block, und so viele Zeilen hat er höchstens. Mehr liest das Modell nur langsamer. */
export const MINUTEN = 30;
export const ZEILEN = 12;
const TAGE_AUFHEBEN = 2;

/** Ein Satz kurz und in einer Zeile: ohne Telegram-Auszeichnung, ohne das Mikrofon vor Gesprochenem. */
export function kurz(text: string, laenge = 160): string {
  const t = String(text ?? "").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/^\s*🎤\s*/u, "").replace(/\s+/g, " ").trim();
  return t.length > laenge ? `${t.slice(0, laenge - 1).trimEnd()}…` : t;
}

/** Was mit einer Aufgabe geschehen ist, als kurzer Satz für den Block. `bis`: der Tag, auf den verschoben wurde. */
export function aenderungSatz(was: "erledigt" | "morgen" | "unwichtig" | "zurueck" | "heute" | "vorgezogen", titel: string, bis?: string): string {
  const t = `„${kurz(titel, 90)}“`;
  switch (was) {
    case "erledigt": return `abgehakt: ${t}`;
    case "morgen": return `verschoben${bis ? ` auf ${datumKurz(bis)}` : ""}: ${t}`;
    case "unwichtig": return `gestrichen: ${t}`;
    case "zurueck": return `Haken zurückgenommen, wieder offen: ${t}`;
    case "heute": return `wieder für heute: ${t}`;
    case "vorgezogen": return `auf heute vorgezogen: ${t}`;
  }
}

let zuletztGeputzt = 0;

/** Festhalten, was geschehen ist. `aufgabe`: die Aufgabe, wenn eine geändert wurde. Klappt das einmal nicht, läuft alles andere
 * weiter. Darauf wartet niemand. */
export async function festhalten(weg: string, text: string, aufgabe: number | null = null): Promise<void> {
  try {
    await db.query("INSERT INTO geschehen (weg, text, aufgabe_id) VALUES ($1, $2, $3)", [weg.slice(0, 20), kurz(text, 300), aufgabe]);
    if (Date.now() - zuletztGeputzt > 3_600_000) {
      zuletztGeputzt = Date.now();
      await db.query(`DELETE FROM geschehen WHERE zeit < now() - interval '${TAGE_AUFHEBEN} days'`);
    }
  } catch (e) { log("Geschehen festhalten:", (e as Error).message); }
}

export type Zeile = { zeit: Date; weg: string; text: string; von?: "du" | "alfred" };

/** Zum Vergleichen: so, wie es gesprochen klingt (das GESPRÄCH BISHER hält Alfreds Antwort in dieser Form), nur Buchstaben und Ziffern,
 * die ersten 40. Mehr braucht es nicht, um denselben Satz wiederzuerkennen. */
const zumVergleich = (t: string) => fuersOhr(kurz(t, 400), 400).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").slice(0, 40);

/** Der Block für das Modell: was in den letzten Minuten auf allen Wegen los war, älteste zuerst, höchstens ZEILEN Zeilen.
 * `ohne`: Sätze, die schon an anderer Stelle stehen (was Kim gerade sagt, das GESPRÄCH BISHER). Je Satz fällt nur die jüngste
 * passende Zeile weg: Hat Kim dasselbe früher schon einmal gesagt, bleibt das stehen. Leer, wenn nichts war. */
export function blockAus(zeilen: Zeile[], ohne: string[] = []): string {
  const sortiert = [...zeilen].sort((a, b) => a.zeit.getTime() - b.zeit.getTime());
  for (const s of ohne.map(zumVergleich).filter(Boolean)) {
    const i = sortiert.findLastIndex((z) => z.von && zumVergleich(z.text) === s);
    if (i >= 0) sortiert.splice(i, 1);
  }
  const da = sortiert.slice(-ZEILEN).map((z) => {
    // Wortwechsel: „18:12 Alfred in Telegram: …“. Was geschehen ist: „18:13 am Brett abgehakt: …“
    if (z.von) return fest`${uhrzeit(z.zeit)} ${z.von === "du" ? fest`Kim` : "Alfred"} ${wegName(z.weg)}: ${kurz(z.text)}`.replace(/  +/g, " ");
    return `${uhrzeit(z.zeit)} ${wegName(z.weg)} ${kurz(z.text)}`.replace(/  +/g, " ");
  });
  return da.length ? `WAS GERADE LOS WAR (letzte ${MINUTEN} Minuten, alle Wege, älteste zuerst):\n${da.join("\n")}` : "";
}

/** Der Block aus der Datenbank: Wortwechsel aus `gespraech` und das Übrige aus `geschehen`. Dazu, ob in der Zeit auf irgendeinem Weg
 * eine Aufgabe geändert wurde: Dann kann „Nimm das zurück“ auch einen Haken meinen, der in Google Tasks oder am Brett gesetzt wurde
 * (auskunft.ts fragt dann nach). Geht das nicht (die Tabelle fehlt noch), antwortet Alfred eben ohne. */
export async function gerade(ohne: string[] = []): Promise<{ block: string; geaendert: boolean }> {
  try {
    const [g, e] = await Promise.all([
      // Erst die jüngsten 40 nach Nummer, dann nach Zeit: So liest Postgres nur diese 40 Zeilen, auch ohne Index auf der Zeit
      db.query(`SELECT * FROM (SELECT zeit, kanal AS weg, text, von FROM gespraech ORDER BY id DESC LIMIT 40) g WHERE zeit > now() - interval '${MINUTEN} minutes'`),
      db.query(`SELECT zeit, weg, text, aufgabe_id FROM geschehen WHERE zeit > now() - interval '${MINUTEN} minutes' ORDER BY id DESC LIMIT 40`),
    ]);
    return { block: blockAus([...g.rows, ...e.rows] as Zeile[], ohne), geaendert: e.rows.some((z) => z.aufgabe_id !== null) };
  } catch (e) { log("Geschehen lesen:", (e as Error).message); return { block: "", geaendert: false }; }
}
