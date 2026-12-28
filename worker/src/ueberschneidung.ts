// Überschneidungen im Kalender melden. Welche Termine sich überschneiden, rechnet quellen.ts (ueberschneidungen) und schreibt es an jede
// Kalenderzeile. Hier meldet Alfred eine neue Überschneidung in den nächsten sieben Tagen einmal per Telegram, sobald er sie sieht, nicht
// erst am Morgen des Tages. Laut sagt er sie nicht: Was im Raum gesagt wird, hören auch andere, und laut nennt Alfred keine Termintitel.
// Ändern kann er Kims Kalender nicht (nur lesen).
import { createHash } from "node:crypto";
import { datumKurz, heute, log, merkerLesen, merkerSetzen, tageZwischen, uhrzeit, spr } from "./grundlagen.ts";
import { angehalten } from "./anhalten.ts";
import { termineVon, ueberschneidungen, type Terminzeile } from "./quellen.ts";
import { erreichbar, h, senden } from "./telegram.ts";

const TAGE = 8;           // heute und die nächsten sieben Tage
const HOECHSTENS = 6;     // so viele Zeilen in einer Nachricht, der Rest als Zahl

type Paar = [Terminzeile, Terminzeile];
/** Woran Alfred eine gemeldete Überschneidung wiedererkennt: Tag, Zeiten und Titel beider Termine. Verschiebt sich einer, ist es eine neue. */
export const schluessel = ([a, b]: Paar): string =>
  createHash("sha1").update([a.tag, a.beginn, a.ende, a.titel, b.beginn, b.ende, b.titel].join("|")).digest("hex").slice(0, 16);

/** "Heute", "Morgen", sonst "Mo 21.12.". */
const tagWort = (tag: string, jetzt: Date) => {
  const n = tageZwischen(heute(jetzt), tag);
  return n === 0 ? spr`Heute` : n === 1 ? spr`Morgen` : datumKurz(tag);
};
const wann = (t: Terminzeile) => uhrzeit(new Date(t.beginn!));

/** Die Nachricht zu neuen Überschneidungen. */
export function meldung(paare: Paar[], jetzt = new Date()): string {
  const zeilen = paare.slice(0, HOECHSTENS).map(([a, b]) =>
    spr`• ${tagWort(a.tag, jetzt)}: ${wann(a)} ${h(a.titel ?? spr`Termin`)} und ${wann(b)} ${h(b.titel ?? spr`Termin`)}`);
  const mehr = paare.length > HOECHSTENS ? spr`\n… und ${paare.length - HOECHSTENS} weitere` : "";
  return `📅 <b>${paare.length === 1 ? spr`Zwei Termine überschneiden sich` : spr`Termine überschneiden sich`}</b>\n${zeilen.join("\n")}${mehr}\n` +
    spr`Verschieben musst du selbst: In deinem Kalender ändere ich nichts.`;
}

/** Was neu ist: Überschneidungen, die noch nicht vorbei sind und noch nicht gemeldet wurden. */
export function neue(paare: Paar[], gemeldet: Record<string, string>, jetzt = new Date()): Paar[] {
  return paare.filter(([a, b]) => Math.min(Date.parse(a.ende!), Date.parse(b.ende!)) > jetzt.getTime() && !gemeldet[schluessel([a, b])]);
}

/** Nachsehen und Neues melden. Angehalten meldet Alfred nichts und merkt sich auch nichts als gemeldet: Danach kommt es. */
export async function ueberschneidungenMelden(jetzt = new Date()): Promise<{ neu: number } | null> {
  if (!erreichbar() || await angehalten()) return null;
  const tag = heute(jetzt);
  const termine = await termineVon(tag, TAGE);
  if (!termine) return null;
  const alt = (await merkerLesen<Record<string, string>>("ueberschneidungen")) ?? {};
  // Was vorbei ist, vergisst Alfred wieder
  const gemeldet = Object.fromEntries(Object.entries(alt).filter(([, t]) => t >= tag));
  const frisch = neue(ueberschneidungen(termine), gemeldet, jetzt);
  if (frisch.length) {
    await senden(meldung(frisch, jetzt));
    for (const p of frisch) gemeldet[schluessel(p)] = p[0].tag;
    // Im Protokoll nur die Zahl, nie die Termine
    log(`Kalender: ${frisch.length} neue Überschneidung${frisch.length === 1 ? "" : "en"} gemeldet`);
  }
  if (frisch.length || Object.keys(gemeldet).length !== Object.keys(alt).length) await merkerSetzen("ueberschneidungen", gemeldet);
  return { neu: frisch.length };
}
