// Wann ein Display im Heimnetz (z. B. der Raspberry an der Wand) das Brett zeigt.
// In diesen Zeiten bleibt es an. Außerhalb schläft es: Ein Tipp weckt es, nach `ruhe` Minuten ohne Berührung schläft es wieder.
// Eingestellt wird das auf der Einrichtungsseite oder am Brett selbst (Einstellungen, auch am Touch-Display).
// Das Brett (fokus.html) und der Raspberry (kiosk/) fragen es hier ab.
import { englisch, ortszeit, wochentagName, heute, log, merkerLesen, merkerSetzen, plusTage, uhrzeit, spr } from "./grundlagen.ts";
import { Hinweis } from "./einrichten.ts";
import { angehalten, ende, morgens, type RuheWunsch } from "./anhalten.ts";
import { festhalten } from "./geschehen.ts";
import { wannText } from "./wecker.ts";

/** Zeiten als "08:00-22:00". Leer = an diesen Tagen bleibt das Display aus. */
export type Anzeige = { werktags: string; wochenende: string; ruhe: number };
export const VORGABE: Anzeige = { werktags: "06:00-22:00", wochenende: "06:00-22:00", ruhe: 10 };

const ZEIT = /^([01]\d|2[0-4]):([0-5]\d)-([01]\d|2[0-4]):([0-5]\d)$/;
const minuten = (h: string, m: string) => Number(h) * 60 + Number(m);

/** "08:00-22:00" → [480, 1320]. Leer oder unbrauchbar → null (aus). */
export function fenster(zeiten: string): [number, number] | null {
  const m = ZEIT.exec(zeiten);
  if (!m) return null;
  const von = minuten(m[1], m[2]), bis = minuten(m[3], m[4]);
  return von < bis && bis <= 1440 ? [von, bis] : null;
}

/** Ist das Display an diesem Tag ("2026-12-08") zu dieser Uhrzeit ("21:59") an? */
export function wachUm(a: Anzeige, tag: string, zeit: string): boolean {
  const wochentag = new Date(tag + "T12:00:00Z").getUTCDay();   // 0 = Sonntag
  const f = fenster(wochentag === 0 || wochentag === 6 ? a.wochenende : a.werktags);
  if (!f) return false;
  const jetzt = minuten(zeit.slice(0, 2), zeit.slice(3, 5));
  return jetzt >= f[0] && jetzt < f[1];
}

export async function lesen(): Promise<Anzeige> {
  return { ...VORGABE, ...((await merkerLesen<Partial<Anzeige>>("anzeige")) ?? {}) };
}

// Für eine Weile anders als eingestellt („Lass das Display bis Montag dunkel“). Ohne eigenes Werkzeug dafür nahm das Modell das nächstbeste
// und hielt alles an. `bis: null` heißt: bis Kim Bescheid sagt.
export type Extra = { an: boolean; seit: number; bis: number | null };
const EXTRA = "anzeige_extra";
const gilt = (e: Extra | null, t: number): e is Extra => !!e && t >= e.seit && (e.bis === null || t < e.bis);

export async function extraLesen(jetzt = new Date()): Promise<Extra | null> {
  const e = await merkerLesen<Extra | null>(EXTRA);
  return e && typeof e.seit === "number" && gilt(e, jetzt.getTime()) ? e : null;
}

/** Ab wann das Display nach den eingestellten Zeiten wieder an ist, frühestens `ab`. null, wenn es an keinem Tag von selbst angeht. */
export function wiederAn(a: Anzeige, ab: Date): Date | null {
  if (wachUm(a, heute(ab), uhrzeit(ab))) return ab;
  for (let i = 0; i < 8; i++) {
    const tag = plusTage(heute(ab), i), w = new Date(tag + "T12:00:00Z").getUTCDay();
    const f = fenster(w === 0 || w === 6 ? a.wochenende : a.werktags);
    if (!f) continue;
    const um = ortszeit(tag, `${String(Math.floor(f[0] / 60)).padStart(2, "0")}:${String(f[0] % 60).padStart(2, "0")}`);
    if (um >= ab) return um;
  }
  return null;
}

/** Für das Display: die Zeiten und was gerade gilt.
 * `schlafen` ist erst wahr, wenn die Zeit schon eine Minute vorbei ist. So ist die Seite sicher schwarz, bevor das Licht ausgeht.
 * `naechstes` sagt, wann es von selbst wieder angeht ("Mo 08:00"), oder null. */
export async function lage(jetzt = new Date()) {
  const a = await lesen();
  const vorhin = new Date(jetzt.getTime() - 60_000);
  const extra = await extraLesen(jetzt);
  const an = (t: Date) => (gilt(extra, t.getTime()) ? extra.an : wachUm(a, heute(t), uhrzeit(t)));
  const wach = an(jetzt);
  return { ...a, wach, schlafen: !wach && !an(vorhin), naechstes: naechstesMal(a, heute(jetzt), uhrzeit(jetzt)), extra, extraText: extraText(a, extra, jetzt) };
}

function zeiten(roh: unknown, wann: string): string {
  const text = String(roh ?? "").trim();
  if (!text) return "";
  if (!fenster(text)) throw new Hinweis(spr`Die Zeit ${wann} stimmt so nicht. Sie braucht einen Anfang und ein späteres Ende, zum Beispiel 08:00 bis 22:00.`);
  return text;
}

export async function setzen(roh: Record<string, unknown>): Promise<Anzeige> {
  const ruhe = Math.round(Number(roh.ruhe));
  if (!(ruhe >= 1 && ruhe <= 120)) throw new Hinweis(spr`Die Minuten bis zum Schlafen liegen zwischen 1 und 120.`);
  const a: Anzeige = { werktags: zeiten(roh.werktags, spr`unter der Woche`), wochenende: zeiten(roh.wochenende, spr`am Wochenende`), ruhe };
  await merkerSetzen("anzeige", a);
  await merkerSetzen(EXTRA, null);   // Wer die Zeiten neu stellt, will, dass sie gelten
  return a;
}

/** Was gerade anders ist als eingestellt, als Satz für die Einstellungen. Leer, wenn die Zeiten gelten. */
export function extraText(a: Anzeige, e: Extra | null, jetzt = new Date()): string {
  if (!e) return "";
  if (e.bis === null) return spr`Das Display bleibt ${e.an ? spr`an` : spr`dunkel`}, bis du etwas anderes sagst.`;
  if (e.an) return spr`Das Display bleibt an, bis ${wannText(new Date(e.bis), jetzt)}.`;
  const um = wiederAn(a, new Date(e.bis));
  return um ? spr`Das Display bleibt dunkel und geht ${wannText(um, jetzt)} wieder an.` : spr`Das Display bleibt dunkel, bis du es antippst.`;
}

let gefragt = 0;
/** Ein Display hat nach den Zeiten gefragt (der Raspberry alle 30 Sekunden): Dann ist es da. */
export const displayDa = () => { gefragt = Date.now(); };

/** „Lass das Display bis Montag dunkel“ (Werkzeug "bildschirm" in kern.ts). Nur das Bild: Was Alfred von selbst tut und sagt, läuft
 * weiter, dafür gibt es das Anhalten. Ohne genanntes Ende gilt „aus“ bis zum nächsten Morgen und „an“ für den Rest des Abends, so
 * muss Kim nichts zurückstellen. Zurück kommt, was Alfred dazu sagt. */
export async function schirmWunsch(w: RuheWunsch & { tun?: string }, weg: string, auchRuhe = false, jetzt = new Date()): Promise<string> {
  const a = await lesen(), an = w.tun === "an";
  const offen = !w.ende || w.ende === "keins", genannt = !offen || !!w.tag || !!w.uhrzeit || !!w.sekunden;
  const fertig = async (e: Extra | null, text: string) => {
    await merkerSetzen(EXTRA, e);
    await festhalten(weg, `Bildschirm ${an ? "an" : "aus"}`).catch((f) => log("Display, Gleichlauf:", (f as Error).message));
    log(`Display ${an ? "an" : "aus"} (${weg}), ${!e ? "wie eingestellt" : e.bis === null ? "ohne Ende" : `bis ${heute(new Date(e.bis))} ${uhrzeit(new Date(e.bis))}`}`);
    const fehlt = Date.now() - gefragt > 3 * 60_000 ? spr` Gerade meldet sich allerdings kein Display bei mir, es ist wohl ausgeschaltet.` : "";
    return text + fehlt;
  };
  // „Mach ihn wieder an“, und nach den Zeiten ist er es ohnehin: Dann gelten einfach wieder die Zeiten
  if (an && !genannt && wachUm(a, heute(jetzt), uhrzeit(jetzt))) return fertig(null, spr`Der Bildschirm ist wieder an.`);
  let bis: Date | null | string;
  if (an && !genannt) {
    const abends = ortszeit(heute(jetzt), "22:00");
    bis = abends > jetzt ? abends : new Date(jetzt.getTime() + 3600_000);
  } else bis = ende(w, morgens(), jetzt);
  if (typeof bis === "string") return bis;
  const e: Extra = { an, seit: jetzt.getTime(), bis: bis ? bis.getTime() : null };
  const satz = extraText(a, e, jetzt).replace(/^(Das|The) [Dd]isplay/, (_, a: string) => (a === "Das" ? "Der Bildschirm" : "The screen"));
  if (an) return fertig(e, satz);
  return fertig(e, spr`${satz} Ein Tipp darauf weckt ihn kurz.${auchRuhe || await angehalten() ? "" : spr` Ich melde mich sonst weiter wie gewohnt.`}`);
}

/** Wann das Display das nächste Mal von selbst angeht, als "Mo 08:00". Für den Text auf der Einrichtungsseite. */
export function naechstesMal(a: Anzeige, tag = heute(), zeit = uhrzeit()): string | null {
  for (let i = 0; i < 8; i++) {
    const t = plusTage(tag, i);
    const w = new Date(t + "T12:00:00Z").getUTCDay();
    const f = fenster(w === 0 || w === 6 ? a.wochenende : a.werktags);
    if (!f) continue;
    const jetzt = i === 0 ? minuten(zeit.slice(0, 2), zeit.slice(3, 5)) : -1;
    if (jetzt >= f[1]) continue;
    if (jetzt >= f[0]) return null;   // läuft gerade
    return `${wochentagName(w).slice(0, englisch() ? 3 : 2)} ${String(Math.floor(f[0] / 60)).padStart(2, "0")}:${String(f[0] % 60).padStart(2, "0")}`;
  }
  return null;
}
