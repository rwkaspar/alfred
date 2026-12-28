// Hat sich Alfred nachts selbst aktualisiert? scripts/aktualisieren schreibt das Ergebnis in aktualisiert.json neben die Zugänge. Alfred
// sagt es am nächsten Morgen in einem Satz: was neu ist, oder dass es nicht ging und er mit der alten Fassung weiterläuft.
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { ENV_DATEI, env, log, merkerLesen, merkerSetzen, spr } from "./grundlagen.ts";
import { erreichbar, senden } from "./telegram.ts";

export type Bericht = { zeit: string; ok: boolean; fassung: string; was: string };
export function bericht(datei = `${dirname(ENV_DATEI)}/aktualisiert.json`): Bericht | null {
  try { return JSON.parse(readFileSync(datei, "utf8")) as Bericht; } catch { return null; }
}
const satzende = (t: string) => t.replace(/[.\s]*$/, ".");
export const satz = (b: Bericht) => b.ok ? spr`✨ Ich habe mich heute Nacht aktualisiert. Neu: ${satzende(b.was)}`
  : spr`Ich wollte mich heute Nacht aktualisieren, das ging nicht: ${satzende(b.was)} Ich laufe mit der bisherigen Fassung weiter, du musst nichts tun.`;

/** Fassungen aus dem Paket heißen „2026.12.22-abc1234“. Ein Stand aus Git aktualisiert sich nicht selbst. */
export const ausPaket = (fassung = env("ALFRED_FASSUNG")) => /^\d{4}\.\d\d\.\d\d-/.test(fassung);
export function lage() {
  const b = bericht();
  return { paket: ausPaket(), fassung: env("ALFRED_FASSUNG"), an: env("ALFRED_UPDATES") === "an", letztes: b && { zeit: b.zeit, ok: b.ok, was: b.was } };
}

export async function melden() {
  const b = bericht();
  if (!b || !erreichbar() || (await merkerLesen<string>("aktualisiert_gemeldet")) === b.zeit) return;
  await senden(satz(b), undefined, undefined, false);
  await merkerSetzen("aktualisiert_gemeldet", b.zeit);
  log("Update gemeldet:", b.ok ? b.fassung : "ging nicht");
}
