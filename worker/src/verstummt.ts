// Kommt Alfred noch an jede Quelle heran? Läuft eine Anmeldung ab oder ändert jemand sein Passwort, kommen einfach keine Mails mehr. Das
// fällt niemandem auf, es ist nur ruhig. Deshalb meldet Alfred sich nach einem Tag, und erst nach einer Woche noch einmal.
import { TZ, db, gebiet, log, merkerLesen, merkerSetzen, spr } from "./grundlagen.ts";
import { quelleBereit } from "./mcp.ts";
import { eingangsQuellen } from "./quellen.ts";
import { erreichbar, senden } from "./telegram.ts";
import { herkunft } from "./uebersicht.ts";

const TAG_MS = 24 * 3_600_000;

/** Ist es Zeit, etwas zu sagen? `seit`: der erste Fehlschlag nach dem letzten gelungenen Lauf. War der Rechner nur aus, zählt das nicht:
 *  Dann gab es auch keine Fehlschläge. */
export function faellig(seit: Date | null, gemeldet: string | null, jetzt = Date.now()): boolean {
  if (!seit || jetzt - seit.getTime() < TAG_MS) return false;
  const zuletzt = gemeldet ? Date.parse(gemeldet) : 0;
  return zuletzt < seit.getTime() || jetzt - zuletzt > 7 * TAG_MS;
}

export function satz(quelle: string, seit: Date): string {
  const wann = new Intl.DateTimeFormat(gebiet(), { weekday: "long", day: "numeric", month: "long", timeZone: TZ }).format(seit);
  return spr`Seit ${wann} bekomme ich nichts Neues mehr aus dieser Quelle: ${herkunft(quelle)}. Auf der Einrichtungsseite steht unter „Was Alfred zuletzt getan hat“, woran es liegt. Oft hilft es, sich dort neu anzumelden.`;
}

export async function nachsehen() {
  if (!erreichbar()) return;
  for (const q of eingangsQuellen().filter(quelleBereit)) {
    const seit = (await db.query(
      `SELECT min(beginn) AS seit FROM lauf WHERE art = $1 AND ok = false
         AND beginn > coalesce((SELECT max(beginn) FROM lauf WHERE art = $1 AND ok), '-infinity')`, [`quelle:${q.name}`])).rows[0].seit as Date | null;
    const merker = `verstummt:${q.name}`;
    if (!faellig(seit, await merkerLesen<string>(merker))) continue;
    await senden(`📭 ${satz(q.name, seit!)}`);
    await merkerSetzen(merker, new Date().toISOString());
    log(`Quelle ${q.name} verstummt: gemeldet.`);
  }
}
