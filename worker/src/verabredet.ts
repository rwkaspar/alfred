// Was heute zu einer festen Uhrzeit anfängt, aus dem Kalender und aus Mails und Notizen.
//
// Ein Termin darf nicht zwischen den Aufgaben untergehen: Alfred erinnert rechtzeitig, und auf dem Brett rückt er nach oben, je näher er kommt.
//
// Hier steht zweierlei: ob ein Termin ein Gespräch am Telefon oder Bildschirm ist (dann erinnert zurzeit.ts, sonst rechnet losgehen.ts
// den Weg), und wo ein Termin auf dem Brett steht (fokus.ts).
import { createHash } from "node:crypto";
import { fest, log, merkerLesen, merkerSetzen, uhrzeit } from "./grundlagen.ts";
import { denkenImHintergrund } from "./denker.ts";
import type { Terminzeile } from "./quellen.ts";
import { artVon, type Wo } from "./rangfolge.ts";

// ── Was für ein Termin ist es? ──

/** `ruf`: Er muss nirgends hin, aber jemand rechnet mit ihm (Videogespräch, Telefonat, jemand kommt). `weg`: Er muss hin. `eigen`: sein
 * eigener Vorsatz, niemand wartet. `offen`: Der Titel darf groß aufs Brett, ist also nicht vertraulich. */
export type Urteil = { art: "ruf" | "weg" | "eigen"; offen: boolean; um: number };
export type Urteile = Record<string, Urteil>;
const MERKER = "termin_art";
const GILT_TAGE = 60;

/** Hochzählen, wenn sich TERMIN_FRAGE ändert: Dann fragt Alfred neu, und die alten Urteile verfallen von selbst. */
const FRAGE_NR = 3;
/** Derselbe Termin in jeder Woche ist eine Frage, nicht fünfzig. Ändert sich etwas daran (Ort, Link, Text), fragt Alfred neu. */
export const kennung = (t: Pick<Terminzeile, "titel" | "ort" | "link" | "mit" | "text">) =>
  createHash("sha1").update(JSON.stringify([FRAGE_NR, t.titel ?? "", t.ort ?? "", !!t.link, t.mit ?? "", t.text ?? ""])).digest("hex").slice(0, 12);

/** Steht dort ein Ort, kein Verweis? („Microsoft Teams-Besprechung“ sieht auch so aus, darüber entscheidet das Modell.) */
export const ortText = (t: Pick<Terminzeile, "ort">) => (t.ort && !/:\/\//.test(t.ort) ? t.ort : "");

const TERMIN_SYSTEM = () => fest`Du bist Alfred und liest einen Termin aus Kims Kalender. Kim arbeitet meist zu Hause am Rechner.`;
export const terminAngaben = (t: Terminzeile) => [
  `TITEL: ${t.titel ?? "-"}`, `UHRZEIT: ${t.beginn ? uhrzeit(new Date(t.beginn)) : "-"}${t.ende ? ` bis ${uhrzeit(new Date(t.ende))}` : ""}`,
  `ORT: ${t.ort || "nicht eingetragen"}`, `MIT: ${t.mit || "-"}`, `VIDEO-LINK: ${t.link ? "ja" : "nein"}`, ...(t.text ? [`BESCHREIBUNG: ${t.text}`] : []),
].join("\n");
// Google hängt an jede Einladung mit Gästen von selbst einen Video-Link, auch an ein Mittagessen: Deshalb zählt der Ort vor dem Link.
// Früher sollte das Modell zwischen „vorher“, „jemand_wartet“ und „zur_zeit“ (sein eigener Vorsatz) wählen. Beim Kino stimmen aber
// zwei davon, es nahm den Vorsatz, und die Erinnerung wäre ausgeblieben. Jetzt sind es zwei Fragen, und der Code entscheidet.
// Beim Ort schrieb es überall „zu Hause“ (Kino, Theater, Training), weil das als erstes Beispiel dastand und ORT nur ein Strich war. Ohne
// Beispiele und mit „überleg am Titel, wo so etwas normalerweise stattfindet“: 24 von 24 bei Terminen, die es vorher nie gab
export const TERMIN_FRAGE = fest`Antworte als JSON in einer Zeile:
"ort": wo das stattfindet, höchstens fünf Wörter. Steht bei ORT eine Adresse, ein Haus oder ein Raum, ist es dort, auch wenn ein Video-Link dabei ist. Steht bei ORT nur ein Programm oder ein Dienst für Gespräche, ist es am Bildschirm. Ist kein ORT eingetragen, überleg am Titel, wo so etwas normalerweise stattfindet: Die meisten Leute tragen den Ort nur nicht ein.
"thema": ein Wort, worum es geht (zum Beispiel Arbeit, Familie, Verein, Gesundheit, Geld, Freizeit).
"unterwegs": true, wenn Kim für diesen Ort aus dem Haus muss. false, wenn es bei ihm zu Hause, vor der Haustür, am Telefon oder am Bildschirm ist.
"vertraulich": true, wenn Besuch in der Wohnung den Titel besser nicht lesen sollte, etwa bei Gesundheit, Therapie, Beratung, Schulden oder einer Bewerbung. Sonst false.
"wartet": true, wenn jemand zu genau dieser Uhrzeit mit ihm rechnet (ein verabredetes Telefonat, ein Videogespräch, jemand ruft ihn an oder kommt zu ihm). false, wenn niemand auf die Uhrzeit wartet (eine Tablette nehmen, von sich aus jemanden anrufen, etwas rausstellen, in Ruhe arbeiten).`;
const TERMIN_SCHEMA = {
  type: "object",
  properties: { ort: { type: "string" }, thema: { type: "string" }, unterwegs: { type: "boolean" }, vertraulich: { type: "boolean" }, wartet: { type: "boolean" } },
  required: ["ort", "thema", "unterwegs", "vertraulich", "wartet"],
};

export async function terminFragen(t: Terminzeile): Promise<Omit<Urteil, "um">> {
  const w = await denkenImHintergrund<Wo & { vertraulich?: boolean }>(TERMIN_SYSTEM(), `${terminAngaben(t)}\n\n${TERMIN_FRAGE}`, TERMIN_SCHEMA, 60, 120);
  return { art: artVon(w), offen: w.vertraulich === false };
}

export const urteile = async (): Promise<Urteile> => (await merkerLesen<Urteile>(MERKER)) ?? {};

let fragt = false, zuletztGescheitert = 0;
/** Neue Termine von heute einordnen, im Hintergrund: Auf das Modell wartet keine Erinnerung. */
export async function einordnen(termine: Terminzeile[], jetzt = Date.now()): Promise<void> {
  if (fragt || jetzt - zuletztGescheitert < 10 * 60_000) return;
  fragt = true;
  try {
    const da = await urteile();
    const neu = termine.filter((t) => t.beginn && t.titel && !t.ausfall && !da[kennung(t)] && Date.parse(t.ende ?? t.beginn) > jetzt);
    for (const t of new Map(neu.map((x) => [kennung(x), x])).values()) {
      da[kennung(t)] = { ...(await terminFragen(t)), um: jetzt };
      for (const [k, u] of Object.entries(da)) if (jetzt - u.um > GILT_TAGE * 86_400_000) delete da[k];
      await merkerSetzen(MERKER, da);
      log(`Termin um ${uhrzeit(new Date(t.beginn!))} eingeordnet: ${da[kennung(t)].art}`);
    }
  } catch (e) { zuletztGescheitert = jetzt; log("Termin einordnen:", (e as Error).message); }
  finally { fragt = false; }
}

/** Ein Gespräch, für das Kim nirgends hin muss? `wegDa`: Für den Ort kennt Alfred eine Fahrzeit, dann erinnert losgehen.ts.
 * Ein Video-Link ohne Ort ist eins, auch ohne Modell. Hängt ein Link daran, erinnert immer einer von beiden, nie keiner. */
export function istRuf(t: Terminzeile, u: Urteile, wegDa = false): boolean {
  if (!t.beginn || t.ausfall) return false;
  if (t.link && !ortText(t)) return true;
  return u[kennung(t)]?.art === "ruf" || (!!t.link && !wegDa);
}

/** Fehlt das Urteil so kurz vorher noch (das Modell war nicht zu erreichen), erinnert Alfred lieber einmal zu viel. */
export const UNKLAR_MIN = 25;
/** Muss Kim hin, ohne dass losgehen.ts es ihm sagt (dann eine halbe Stunde vorher)? `wegDa`: Für den Ort kennt Alfred eine Fahrzeit. Fehlt
 * sie trotz Adresse (kein Treffer, um die Ecke, Kartendienst weg), gilt es auch. Sein eigener Vorsatz („in Ruhe arbeiten“) bekommt keine
 * Erinnerung. */
export function mussHin(t: Terminzeile, u: Urteile, wegDa: boolean, jetzt: number): boolean {
  if (!t.beginn || t.ausfall || wegDa || istRuf(t, u, wegDa)) return false;
  const art = u[kennung(t)]?.art;
  return art ? art === "weg" : Date.parse(t.beginn) - jetzt <= UNKLAR_MIN * 60_000;
}

// ── Wo steht er auf dem Brett? ──

/** Eine Karte auf dem Brett. `ab`: ab wann Kim dafür da sein oder los muss, daran misst sich der Platz. `id`: die Aufgabe dahinter
 * (dann lässt sie sich abhaken), null bei einem Termin aus dem Kalender. `verdeckt`: Der Titel steht nicht da. Zeiten in ms. */
export type Fest = { id: number | null; titel: string; um: string; beginn: number; ab: number; bis: number; los?: string; ort?: string; auch?: string; link?: string | null; verdeckt?: true };

/** So lange nach dem Anfang bleibt er stehen, dann gehört das Brett wieder den Aufgaben. */
export const STEHT_MIN = 30;
/** Ab so vielen Minuten vorher steht er ganz oben, an zweiter und an dritter Stelle. Davor steht er unter den dreien. */
export const STUFEN_MIN = [60, 120, 180];
export const platz = (f: Pick<Fest, "ab">, jetzt: number): number => {
  const i = STUFEN_MIN.findIndex((m) => f.ab - jetzt <= m * 60_000);
  return i < 0 ? STUFEN_MIN.length : i;
};

/** Was heute noch kommt (oder gerade angefangen hat), nach der Zeit. Steht dieselbe Uhrzeit in einer Mail und im Kalender, ist es eine
 * Karte: die mit dem Haken, der andere Titel steht darunter. `fertig`: Anfänge der schon abgehakten. Sonst käme nach dem Haken am
 * Telefonat aus der Mail derselbe Termin aus dem Kalender hervor. */
export function festeHeute(aufgaben: Fest[], kalender: Fest[], jetzt: number, fertig: number[] = []): Fest[] {
  const aus = aufgaben.map((a) => ({ ...a }));
  for (const k of kalender) {
    if (fertig.includes(k.beginn)) continue;
    const a = aus.find((x) => x.id !== null && x.beginn === k.beginn && !x.auch);
    if (a) { if (!k.verdeckt && a.titel !== k.titel) a.auch = k.titel; a.ab = Math.min(a.ab, k.ab); a.los ??= k.los; a.ort ??= k.ort; }
    else aus.push(k);
  }
  return aus.filter((f) => jetzt < f.bis).sort((a, b) => a.beginn - b.beginn);
}

/** Welche davon eine Karte bekommen: immer der nächste, dazu höchstens ein weiterer, der auch schon nach oben gehört. */
export const karten = (feste: Fest[], jetzt: number): Fest[] =>
  feste.filter((f, i) => i === 0 || platz(f, jetzt) === 0).slice(0, 2);
