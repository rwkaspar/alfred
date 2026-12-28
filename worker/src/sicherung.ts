// Läuft die nächtliche Sicherung (scripts/sichern) noch? Das Skript schreibt nach jedem Lauf Zeit und Ergebnis in sicherung.json neben die
// Zugänge. Eine Sicherung, die still ausfällt, merkt man erst, wenn man sie braucht: Deshalb meldet Alfred sich, höchstens einmal am Tag.
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { TZ, ENV_DATEI, heute, log, merkerLesen, merkerSetzen, spr, gebiet } from "./grundlagen.ts";
import { erreichbar, senden } from "./telegram.ts";

export type Bericht = { zeit: string; ok: boolean; grund?: string; bytes?: number; zweitkopie?: boolean };
const ZU_ALT_MS = 50 * 3_600_000;      // zwei Nächte ausgefallen, mit etwas Luft

export function bericht(datei = `${dirname(ENV_DATEI)}/sicherung.json`): Bericht | null {
  try { return JSON.parse(readFileSync(datei, "utf8")) as Bericht; } catch { return null; }
}

/** Was mit der Sicherung nicht stimmt, in einem Satz, sonst "". Ohne Bericht gibt es keine Sicherung: Das sagt nur die Einrichtungsseite. */
export function problem(b: Bericht | null, jetzt = Date.now()): string {
  if (!b) return "";
  const wann = new Intl.DateTimeFormat(gebiet(), { weekday: "long", day: "numeric", month: "long", timeZone: TZ }).format(new Date(b.zeit));
  if (!b.ok) return spr`Die Sicherung deiner Daten ist fehlgeschlagen (${b.grund || spr`Grund unbekannt`}, ${wann}).`;
  return jetzt - Date.parse(b.zeit) > ZU_ALT_MS ? spr`Die letzte Sicherung deiner Daten ist von ${wann}. Seitdem lief keine mehr.` : "";
}

export function lage() {
  const b = bericht();
  return { da: !!b, zeit: b?.zeit ?? null, bytes: b?.bytes ?? 0, zweitkopie: b?.zweitkopie === true, problem: problem(b) };
}

export async function nachsehen() {
  const p = problem(bericht());
  if (!p || !erreichbar() || (await merkerLesen<string>("sicherung_gemeldet")) === heute()) return;
  await senden(`💾 ${p}`);
  await merkerSetzen("sicherung_gemeldet", heute());
  log("Sicherung: Problem gemeldet.");
}
