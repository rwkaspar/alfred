// Alles anhalten. Ein Knopf, und Alfred meldet sich nicht mehr von selbst und erledigt nichts von selbst: keine Erinnerungen, kein
// Losgehen, keine Hinweise am Rechner, keine Morgen- und Abendnachricht, keine Vorarbeit (also auch keine Entwürfe und nichts senden).
// Fragen beantwortet er weiter, Kims eigene Timer und Wecker klingeln, und Lesen und Einsortieren laufen still weiter, damit er danach auf
// dem Stand ist. Das Brett zeigt weiter an.
//
// Ohne genanntes Ende hält Alfred bis zum nächsten Morgen an (bis zur Morgennachricht). So muss Kim an nichts denken, um ihn wieder laufen
// zu lassen. „Bis ich Bescheid sage“ geht auch: Dann steht es sichtbar auf dem Brett.
import { ortszeit, fest, heute, log, merkerLesen, merkerSetzen, plusTage, uhrzeit, spr } from "./grundlagen.ts";
import { festhalten } from "./geschehen.ts";
import { konfig } from "./mcp.ts";
import type { Taste } from "./verlauf.ts";
import { NACHT_ENDE, TAGE, wannText, zielTag } from "./wecker.ts";

/** `seit` und `bis` in Millisekunden. `bis: null` heißt: bis Kim ihn weiterlaufen lässt. */
export type Halt = { seit: number; bis: number | null };
/** Was das Modell aus Kims Satz liest (Rückfrage RUHE_FRAGE in auskunft.ts). */
export type RuheWunsch = { art?: string; ende?: string; sekunden?: number; tag?: string; uhrzeit?: string };

const SCHLUESSEL = "angehalten";
const LAENGSTENS = 14 * 86_400;    // Sekunden: Eine längere Dauer hat sich das Modell verrechnet, dann gilt der nächste Morgen

/** Die Zeit der Morgennachricht: Bis dahin gilt „bis morgen früh“. */
export const morgens = (): string => konfig().zeiten.tagesplan;

/** Der nächste Morgen um `um` (die Zeit der Morgennachricht), wie Kim „morgen früh“ meint: der Morgen nach dem Schlafen. Nach
 * Mitternacht (bis 4 Uhr, wie beim Wecker) ist das heute, sonst morgen. Sonst hielte „bis morgen früh“ am sehr frühen Morgen nur ein paar Minuten. */
export function naechsterMorgen(um: string, jetzt = new Date()): Date {
  const frueh = ortszeit(heute(jetzt), um);
  return uhrzeit(jetzt) < NACHT_ENDE && frueh > jetzt ? frueh : ortszeit(plusTage(heute(jetzt), 1), um);
}

/** Bis wann Alfred anhält: ein Zeitpunkt, null (bis auf Weiteres) oder ein Satz, warum es so nicht geht. Es zählt, was das Modell
 * angegeben hat, nicht nur die Art des Endes: Einmal (Probe) kam „Sei bis drei Uhr still“ mit der Uhrzeit, aber ohne "ende". */
export function ende(w: RuheWunsch, morgens: string, jetzt = new Date()): Date | null | string {
  if (w.ende === "bescheid") return null;
  const s = Math.round(Number(w.sekunden));
  if (w.sekunden !== undefined && Number.isFinite(s) && s > 0 && s <= LAENGSTENS) return new Date(jetzt.getTime() + s * 1000);
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(w.uhrzeit ?? "").trim());
  const zeit = m && Number(m[1]) <= 23 && Number(m[2]) <= 59 ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
  const tag = w.tag || zeit ? zielTag(w.tag, zeit ?? morgens, jetzt) : null;
  if (tag && zeit) {
    const um = ortszeit(tag, zeit);
    return um > jetzt ? um : spr`${wannText(um, jetzt).replace(/^\w/, (b) => b.toUpperCase())} ist schon vorbei.`;
  }
  // Nur ein Tag: „bis Montag“ heißt bis Montag früh. „Heute“ heißt für den Rest des Tages, also auch bis zum nächsten Morgen
  if (tag) {
    const um = ortszeit(tag, morgens);
    if (um > jetzt) return um;
  }
  return naechsterMorgen(morgens, jetzt);
}

/** Ist Alfred gerade angehalten? Ein abgelaufener Halt gilt nicht mehr. */
export async function halt(jetzt = Date.now()): Promise<Halt | null> {
  const h = await merkerLesen<Halt | null>(SCHLUESSEL);
  if (!h || typeof h.seit !== "number") return null;
  return h.bis !== null && h.bis <= jetzt ? null : h;
}
export const angehalten = async (): Promise<boolean> => (await halt()) !== null;

/** "bis morgen um 6:00 Uhr", "bis du „Weiter“ sagst". */
export const bisText = (h: Halt, jetzt = new Date()): string =>
  h.bis === null ? spr`bis du „Weiter“ sagst` : spr`bis ${wannText(new Date(h.bis), jetzt)}`;

/** Für das Brett und die Seiten: ob angehalten, und bis wann in Worten. */
export async function lage(jetzt = new Date()): Promise<{ an: boolean; text: string; offen: boolean }> {
  const h = await halt(jetzt.getTime());
  return h ? { an: true, text: spr`Alfred ist angehalten, ${bisText(h, jetzt)}.`, offen: h.bis === null } : { an: false, text: "", offen: false };
}

/** Anhalten. `weg` sagt, wo (fokus, telegram, geraet …), damit jedes Gespräch es weiß (Gleichlauf). */
export async function anhalten(weg: string, bis: Date | null, jetzt = new Date()): Promise<Halt> {
  const h: Halt = { seit: jetzt.getTime(), bis: bis ? bis.getTime() : null };
  await merkerSetzen(SCHLUESSEL, h);
  await festhalten(weg, `alles angehalten, ${bisText(h, jetzt)}`).catch((e) => log("Anhalten, Gleichlauf:", (e as Error).message));
  log(`Alles angehalten (${weg}), ${h.bis === null ? "ohne Ende" : `bis ${heute(new Date(h.bis))} ${uhrzeit(new Date(h.bis))}`}`);
  return h;
}

/** Wieder laufen lassen. Zurück kommt, ob er angehalten war. */
export async function weiter(weg: string): Promise<boolean> {
  const war = await halt();
  await merkerSetzen(SCHLUESSEL, null);
  if (war) {
    await festhalten(weg, "läuft wieder").catch((e) => log("Weiter, Gleichlauf:", (e as Error).message));
    log(`Alfred läuft wieder (${weg})`);
  }
  return war !== null;
}

/** Was Alfred dazu sagt, an jedem Weg gleich. */
export const angehaltenSatz = (h: Halt, jetzt = new Date()) =>
  spr`Ich halte alles an, ${bisText(h, jetzt)}: keine Erinnerungen, keine Nachrichten von selbst, keine Vorarbeit. Fragen beantworte ich weiter, und deine Wecker klingeln.`;
export const weiterSatz = (war: boolean) => (war ? spr`Ich laufe wieder und melde mich von selbst, wie eingestellt.` : spr`Ich war nicht angehalten, es läuft alles.`);

/** Die Tasten unter der Antwort in Telegram und im Chat: weiterlaufen lassen, oder statt bis morgen früh bis auf Weiteres. */
export const haltTasten = (h: Halt): Taste[][] =>
  [[{ text: "▶️ Weiter", callback_data: "h:weiter" }, ...(h.bis !== null ? [{ text: spr`⏸ Bis ich Bescheid sage`, callback_data: "h:offen" }] : [])]];

/** Eine Taste von oben gedrückt: Zurück kommt die Quittung. */
export async function haltTaste(was: string, weg: string): Promise<string | null> {
  if (was === "weiter") return weiterSatz(await weiter(weg));
  if (was === "offen") return spr`Angehalten, ${bisText(await anhalten(weg, null))}.`;
  return null;
}

// Mit Worten (absicht "ruhe" in auskunft.ts): Die erste Runde sagt nur, dass es darum geht. Was genau und bis wann, steht in dieser
// Rückfrage. Den Zeitpunkt rechnet Alfred selbst aus (ende), wie bei Timer und Wecker: Beim Rechnen mit Uhrzeiten ist das Modell
// unzuverlässig. "art" steht im Alphabet vorn: Erst entscheidet das Modell, ob anhalten oder weiter, dann bis wann. Die Wörter für das
// Ende sind die, die das Modell von selbst schreibt: Hieß „kein Ende genannt“ "morgen" und „bis auf Weiteres“ "offen", las es
// „Halt mal alles an“ als "offen" (Probe).
export const RUHE_FRAGE = fest`RÜCKFRAGE: Diesmal schreibst du nur die Felder zum Anhalten. Entscheide nach dem Sinn von Kims letztem Satz.
"art": "anhalten", wenn du dich eine Zeit lang nicht von selbst melden und nichts von selbst erledigen sollst ("Lass mich heute in Ruhe", "Halt mal alles an", "Bis morgen keine Erinnerungen mehr", "Gib mir zwei Stunden Ruhe"). "weiter", wenn du wieder loslegen sollst ("Du kannst wieder", "Mach wieder weiter", "Die Ruhe ist vorbei").
"ende": nur bei "anhalten". "keins", wenn Kim kein Ende nennt ("Halt mal alles an", "Lass mich in Ruhe"): Dann gilt es bis morgen früh. "dauer", wenn er sagt, wie lange ("zwei Stunden", "eine halbe Stunde"). "uhrzeit", wenn er sagt, bis wann oder bis zu welchem Tag ("bis drei", "bis heute Abend um acht", "für heute", "bis morgen", "bis Montag"). "bescheid" nur, wenn er ausdrücklich sagt, dass es gelten soll, bis er wieder Bescheid sagt ("bis ich mich melde", "bis auf Weiteres", "bis ich Bescheid sage").
"sekunden": nur bei "dauer", die Dauer in Sekunden ("zwei Stunden": 7200, "eine halbe Stunde": 1800).
"tag": nur bei "uhrzeit" und nur, wenn Kim einen Tag nennt: "heute", "morgen", "übermorgen" oder den Wochentag ("bis Montag" ist "Montag").
"uhrzeit": nur bei "uhrzeit" und nur, wenn Kim eine Uhrzeit nennt, als HH:MM mit 24 Stunden, nach dem Sinn und nach der Zeit, die jetzt ist ("bis drei" am Mittag ist 15:00, "bis heute Abend" ist 18:00).`;
export const RUHE_SCHEMA = {
  type: "object",
  properties: {
    art: { type: "string", enum: ["anhalten", "weiter"] }, ende: { type: "string", enum: ["bescheid", "dauer", "keins", "uhrzeit"] },
    sekunden: { type: "integer" }, tag: { type: "string", enum: TAGE }, uhrzeit: { type: "string" },
  },
  required: ["art"],
};

/** Was Kim mit Worten wollte, erledigen. Zurück kommt der Satz, den Alfred sagt. */
export async function ruheWunsch(w: RuheWunsch, weg: string, jetzt = new Date()): Promise<string> {
  if (w.art === "weiter") return weiterSatz(await weiter(weg));
  const bis = ende(w, morgens(), jetzt);
  if (typeof bis === "string") return bis;
  return angehaltenSatz(await anhalten(weg, bis, jetzt), jetzt);
}
