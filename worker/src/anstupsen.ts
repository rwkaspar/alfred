// Alfred meldet sich von selbst und erinnert zwischendurch an Aufgaben. Wie aufdringlich er dabei ist, stellt man an einem Schieber ein.
// Eine Organisationshilfe: Alfred erinnert an Kims eigene Aufgaben und schlägt einen ersten kleinen Schritt vor, mehr nicht.
//
// Woran er erinnert, entscheidet der Code: zuerst die Dinge, die gerade vorn auf dem Brett stehen, dann die übrigen in der Rangfolge. Das
// Modell schreibt nur den Satz dazu, aus den Angaben, die der Code ihm hinlegt.
import { env, envSetzen, heute, log, merkerLesen, merkerSetzen, tageZwischen, uhrzeit, fest, spr } from "./grundlagen.ts";
import * as anzeige from "./anzeige.ts";
import { imTermin, termineHeute } from "./losgehen.ts";
import { denkenImHintergrund } from "./denker.ts";
import { angehalten } from "./anhalten.ts";
import type { Blatt } from "./fokus.ts";
import { sortiert, WARTET_MIN, zurWahl } from "./rangfolge.ts";
import * as satellit from "./satellit.ts";
import { eigeneZeit, jetztFest } from "./zurzeit.ts";
import * as sprache from "./sprache.ts";
import { fuersOhr } from "./sprechweise.ts";
import { dingeMit, faelligText, offene, type Ding } from "./tagesplan.ts";
import { erreichbar, h, senden, type Taste } from "./telegram.ts";

/** Die Stufen des Schiebers. `abstand`: so viele Minuten mindestens zwischen zwei Erinnerungen. `wieder`: so lange, bis dieselbe
 * Sache wiederkommen darf. `laut`: auch am Sprachgerät. `dran`: bleibt an derselben Sache, bis sie erledigt oder verschoben ist. */
export const STUFEN = [
  { name: "Aus", text: spr`Alfred meldet sich nicht von selbst.`, abstand: Infinity, wieder: Infinity, laut: false, dran: false },
  { name: "Sanft", text: spr`Höchstens eine Erinnerung am Tag, per Telegram.`, abstand: 24 * 60, wieder: 3 * 24 * 60, laut: false, dran: false },
  { name: "Normal", text: spr`Etwa alle drei Stunden eine Erinnerung per Telegram.`, abstand: 180, wieder: 24 * 60, laut: false, dran: false },
  { name: "Dranbleiben", text: spr`Etwa jede Stunde, auch laut am Sprachgerät. Was liegen bleibt, kommt nach drei Stunden wieder.`, abstand: 60, wieder: 180, laut: true, dran: false },
  { name: "Hartnäckig", text: spr`Alle 30 Minuten, auch laut. Er bleibt an derselben Sache, bis sie erledigt oder verschoben ist.`, abstand: 30, wieder: 30, laut: true, dran: true },
] as const;
const VORGABE = 2;
/** Tagsüber, und nur, wenn auch das Brett wach ist (Display-Zeiten in den Einstellungen). */
export const VON = "09:00", BIS = "21:00";
const SPAETER_MIN = 120;                 // „Später“ heißt zwei Stunden Ruhe für diese Sache
const ANSCHAUEN = 8;                     // so viele Dinge aus der Rangfolge kommen in Frage
const NACHFRAGE_MIN = 15;                // nach „fang an“ fragt Alfred so viele Minuten später nach
const NACHFRAGE_VERFALL = 60;            // eine Nachfrage, die so lange liegen blieb (Abend, Brett schläft), entfällt

/** `dabei`: Kim hat bei einer Sache auf „fang an“ gedrückt. Bis zur Nachfrage kommt keine andere Erinnerung dazwischen. */
export type Dabei = { id: number; frage: number; runde: number };
export type Zustand = { zuletzt: number; je: Record<string, number>; ruhe: Record<string, number>; letzte?: number; dabei?: Dabei };
const LEER: Zustand = { zuletzt: 0, je: {}, ruhe: {} };

export function stufe(): number {
  const n = Number(env("ANSTUPSEN", String(VORGABE)));
  return Number.isInteger(n) && n >= 0 && n < STUFEN.length ? n : VORGABE;
}

/** Für die Einstellungen am Brett. */
export function lage() {
  const namen = [spr`Aus`, spr`Sanft`, spr`Normal`, spr`Dranbleiben`, spr`Hartnäckig`];
  return { stufe: stufe(), stufen: STUFEN.map((s, i) => ({ name: namen[i], text: s.text })) };
}

export function stufeSetzen(roh: unknown) {
  const n = Number(roh);
  if (!Number.isInteger(n) || n < 0 || n >= STUFEN.length) throw new Error(spr`Diese Stufe gibt es nicht.`);
  envSetzen({ ANSTUPSEN: String(n) });
  log(`Anstupsen: Stufe ${STUFEN[n].name}`);
  return lage();
}

/** Woran Alfred jetzt erinnert, oder null. `kandidaten` in der Reihenfolge, in der sie dran sind. */
export function waehlen(kandidaten: Ding[], z: Zustand, jetzt: number, n: number, tag: string): Ding | null {
  const s = STUFEN[n];
  if (!s || !Number.isFinite(s.abstand) || jetzt - z.zuletzt < s.abstand * 60_000) return null;
  // Was heute dran ist, nach derselben Regel wie auf dem Brett (zurWahl): nicht verschoben, und was „am“ einem Tag ist, erst an dem Tag
  const frei = (d: Ding) => d.stand === "offen" && d.art !== "termin" && zurWahl([d], tag).length > 0
    && !((z.ruhe[d.id] ?? 0) > jetzt);
  // Hartnäckig: dieselbe Sache wie beim letzten Mal, solange sie offen ist
  if (s.dran && z.letzte) {
    const d = kandidaten.find((k) => k.id === z.letzte);
    if (d && frei(d)) return d;
  }
  return kandidaten.find((d) => frei(d) && jetzt - (z.je[d.id] ?? 0) >= s.wieder * 60_000) ?? null;
}

/** Steht eine Nachfrage an? „warten“: Kim arbeitet gerade daran, keine andere Erinnerung. „fragen“: jetzt nachfragen.
 * „verfallen“: zu lange liegen geblieben, still weglassen. */
export function nachfrage(z: Zustand, jetzt: number): "warten" | "fragen" | "verfallen" | null {
  if (!z.dabei) return null;
  if (jetzt < z.dabei.frage) return "warten";
  return jetzt - z.dabei.frage > NACHFRAGE_VERFALL * 60_000 ? "verfallen" : "fragen";
}

/** Was der Code dem Modell über die Sache hinlegt. Nur Angaben, die Alfred wirklich hat. `angefangen`: vor so vielen Minuten hat
 * Kim auf „fang an“ gedrückt (dann ist es eine Nachfrage). */
export function angaben(d: Ding, tag: string, n: number, schonErinnert: boolean, angefangen = 0): string {
  const offenSeit = d.erstellt ? tageZwischen(String(d.erstellt).slice(0, 10), tag) : 0;
  return [
    `STUFE: ${STUFEN[n].name}`,
    angefangen ? fest`ANGEFANGEN: vor ${angefangen} Minuten hat Kim damit angefangen` : "",
    `AUFGABE: ${d.titel}`,
    d.warum ? `WARUM: ${d.warum}` : "",
    // Bei der Nachfrage ist Kim schon dabei: kein erster Schritt mehr (Das Modell schlug ihn sonst nach 15 Minuten
    // Arbeit noch einmal vor), und nichts, was nach Vorwurf klingt
    d.naechster_schritt && !angefangen ? `NÄCHSTER SCHRITT: ${d.naechster_schritt}` : "",
    d.dauer_min && !angefangen ? `DAUER: etwa ${d.dauer_min} Minuten` : "",
    d.faellig ? `FÄLLIG: ${faelligText(d.faellig, tag, d)}` : "",
    offenSeit >= 2 && !angefangen ? `OFFEN SEIT: ${offenSeit} Tagen` : "",
    d.verschoben && !angefangen ? `SCHON VERSCHOBEN: ${d.verschoben} mal` : "",
    schonErinnert && !angefangen ? "SCHON ERINNERT: ja, es ist noch offen" : "",
  ].filter(Boolean).join("\n");
}

/** Wenn das Modell nicht antwortet oder etwas behauptet, das Alfred nicht getan hat: ein schlichter Satz aus den Angaben. */
export function vorlage(d: Ding, tag: string, angefangen = 0): string {
  if (angefangen) return spr`Wie weit bist du mit „${d.titel.replace(/[.!]+$/, "")}“? Fertig, oder noch fünf Minuten?`;
  const frist = d.faellig ? faelligText(d.faellig, tag, d) : "";
  const schritt = d.naechster_schritt ? spr`Fang klein an: ${d.naechster_schritt.replace(/[.!]+$/, "")}.` : spr`Fang mit fünf Minuten an.`;
  return spr`Noch offen: ${d.titel.replace(/[.!]+$/, "")}${frist ? ` (${frist})` : ""}. ${schritt}`;
}

/** Behauptet der Satz eine Tat von Alfred („Ich habe dir … vorbereitet“)? Die gab es nicht: Er erinnert nur. */
export function behauptetTat(satz: string): boolean {
  return /\b(ich habe|habe ich|hab ich|ich hab)\b|\bI(?:['’]ve| have)\b/i.test(satz);
}

const SYSTEM = () => fest`Du bist Alfred, ${env("ALFRED_CHARAKTER") === "schlicht" ? "{{ein freundlicher Assistent}}" : "{{ein britischer Butler}} mit trockenem Humor"}, und erinnerst Kim von dir aus an eine seiner Aufgaben. Kim will Druck, damit er anfängt, aber er soll sich nicht schlecht fühlen.
Schreib ein bis zwei kurze Sätze auf Deutsch und sprich Kim mit „du“ an:
- worum es geht, mit den Worten aus AUFGABE, und steht WARUM da, kurz warum;
- steht ANGEFANGEN nicht da: einen ersten kleinen Schritt, der höchstens fünf Minuten dauert (aus NÄCHSTER SCHRITT, wenn er dasteht); steht DAUER da, sag, wie lange das Ganze ungefähr dauert;
- bei STUFE Sanft beiläufig, bei Dranbleiben und Hartnäckig deutlich und drängend. Steht SCHON ERINNERT da, sag, dass es noch offen ist.
Steht ANGEFANGEN da, frag stattdessen freundlich nach, wie weit er ist, und ermuntere ihn, dranzubleiben oder es abzuschließen.
Nur was in den ANGABEN steht. Erfinde keine Fristen, Namen oder Orte. Behaupte nie, du hättest etwas getan oder vorbereitet.
thema: ein Wort, worum es bei der Aufgabe geht (zum Beispiel Haushalt, Einkauf, Familie, Arbeit, Gesundheit, Geld, Schulden).
vertraulich: true, wenn andere im Haushalt oder Besuch die Aufgabe besser nicht hören sollten, etwa bei Gesundheit, Therapie, Beratung, Schulden oder Mahnungen. Sonst false.
Antworte als JSON in einer Zeile: {"satz":"…","thema":"…","vertraulich":false}`;
// Erst das Thema, dann das Urteil (Ollama schreibt die Felder in der Reihenfolge des Alphabets): Ohne Thema hielt das Modell einmal
// „Mahnung Inkasso klären“ für etwas, das man laut sagen kann
const SCHEMA = { type: "object", properties: { satz: { type: "string" }, thema: { type: "string" }, vertraulich: { type: "boolean" } }, required: ["satz", "thema", "vertraulich"] };

/** Der Satz, und ob er laut gesagt werden darf. Laut nur, wenn das Modell die Sache ausdrücklich nicht vertraulich nennt: Was am
 * Sprachgerät gesagt wird, hört jeder im Raum. Geht das Modell nicht, bleibt es bei Telegram. */
async function satzFuer(d: Ding, tag: string, n: number, schonErinnert: boolean, angefangen = 0): Promise<{ satz: string; laut: boolean }> {
  try {
    const r = await denkenImHintergrund<{ satz?: string; vertraulich?: boolean }>(SYSTEM(), `ANGABEN\n${angaben(d, tag, n, schonErinnert, angefangen)}`, SCHEMA, 60, 180);
    const satz = String(r?.satz ?? "").replace(/\s+/g, " ").trim();
    const laut = r?.vertraulich === false;
    if (satz.length >= 12 && satz.length <= 400 && !behauptetTat(satz)) return { satz, laut };
    if (satz) log(`Anstupsen: Satz des Modells verworfen (${behauptetTat(satz) ? "behauptet eine Tat" : "Länge"})`);
    return { satz: vorlage(d, tag, angefangen), laut };
  } catch (e) {
    log("Anstupsen, Satz:", (e as Error).message);
  }
  return { satz: vorlage(d, tag, angefangen), laut: false };
}

/** Die Reihenfolge: was gerade vorn auf dem Brett steht, dann die übrigen nach Rangfolge. */
async function kandidaten(tag: string): Promise<Ding[]> {
  const alle = await offene();
  const blatt = await merkerLesen<Blatt>("fokus");
  const vorn = blatt?.tag === tag ? await dingeMit(blatt.dinge) : [];
  // Was heute seine eigene Uhrzeit hat (zurzeit.ts), meldet sich zu dieser Zeit, nicht vorher
  const rest = (sortiert(alle.filter((d) => !eigeneZeit(d, tag)), tag) as Ding[]).slice(0, ANSCHAUEN);
  const gesehen = new Set<number>();
  return [...vorn.filter((d) => !eigeneZeit(d, tag)), ...rest].filter((d) => !gesehen.has(d.id) && gesehen.add(d.id));
}

/** Einmal je Runde (jede Minute): Ist es Zeit für eine Erinnerung? */
export async function anstupsen(jetzt = new Date()): Promise<void> {
  const n = stufe();
  if (!n || !erreichbar() || await angehalten()) return;
  const tag = heute(jetzt), zeit = uhrzeit(jetzt);
  if (zeit < VON || zeit >= BIS || !anzeige.wachUm(await anzeige.lesen(), tag, zeit)) return;
  // Läuft gerade ein Termin (Besprechung, Arzt) oder fängt in einer Viertelstunde einer an, stört Alfred nicht; er erinnert danach
  const termine = (await termineHeute(jetzt)) ?? [];
  if (imTermin(termine, jetzt.getTime()) || imTermin(termine, jetzt.getTime() + WARTET_MIN * 60_000)) return;
  // Dasselbe für ein verabredetes Gespräch, das in keinem Kalender steht, sondern aus einer Mail kam
  if (await jetztFest(jetzt)) return;
  const z = { ...LEER, ...((await merkerLesen<Zustand>("anstupsen")) ?? {}) };

  // Erster kleiner Schritt: Hat er auf „fang an“ gedrückt, kommt bis zur Nachfrage nichts anderes dazwischen
  const nf = nachfrage(z, jetzt.getTime());
  if (nf === "warten") return;
  if (nf) {
    const dabei = z.dabei!;
    delete z.dabei;
    if (nf === "fragen") z.zuletzt = jetzt.getTime();
    await merkerSetzen("anstupsen", z);
    const d = nf === "fragen" ? (await dingeMit([dabei.id]))[0] : undefined;
    if (!d || d.stand !== "offen") return;                       // schon erledigt (oder zu spät): nichts zu fragen
    const minuten = Math.max(1, Math.round((jetzt.getTime() - (dabei.frage - NACHFRAGE_MIN * 60_000)) / 60_000));
    await melden(await satzFuer(d, tag, n, true, minuten), n, [
      [{ text: spr`✅ erledigt`, callback_data: `e:${d.id}` }, { text: spr`▶️ mach weiter`, callback_data: `a:${d.id}` }],
      [{ text: spr`⏰ später`, callback_data: `s:${d.id}` }, { text: spr`➡️ morgen`, callback_data: `m:${d.id}` }]]);
    log(`Anstupsen (${STUFEN[n].name}): Nachfrage zu Aufgabe ${d.id}`);
    return;
  }

  const d = waehlen(await kandidaten(tag), z, jetzt.getTime(), n, tag);
  if (!d) return;
  const schon = !!z.je[d.id];
  const satz = await satzFuer(d, tag, n, schon);
  // Erst merken, dann senden: Geht das Senden schief, kommt die Erinnerung nicht jede Minute neu
  z.zuletzt = jetzt.getTime();
  z.je[d.id] = jetzt.getTime();
  z.letzte = d.id;
  for (const [id, um] of Object.entries(z.je)) if (jetzt.getTime() - um > 7 * 86_400_000) delete z.je[id];
  for (const [id, bis] of Object.entries(z.ruhe)) if (bis < jetzt.getTime()) delete z.ruhe[id];
  await merkerSetzen("anstupsen", z);
  await melden(satz, n, [
    [{ text: spr`▶️ fang an`, callback_data: `a:${d.id}` }, { text: "✅ erledigt", callback_data: `e:${d.id}` }],
    [{ text: "⏰ später", callback_data: `s:${d.id}` }, { text: "➡️ morgen", callback_data: `m:${d.id}` }]]);
  log(`Anstupsen (${STUFEN[n].name}): Aufgabe ${d.id}${schon ? ", wieder" : ""}`);
}

/** Per Telegram mit Tasten, und ab „Dranbleiben“ auch laut, wenn das Gerät frei ist und die Sache nicht vertraulich. Was gesagt
 * wird, steht nicht im Protokoll. */
async function melden({ satz, laut }: { satz: string; laut: boolean }, n: number, tasten: Taste[][]) {
  await senden(`🔔 ${h(satz)}`, tasten).catch((e) => log("Anstupsen, Telegram:", (e as Error).message));
  if (STUFEN[n].laut && laut && satellit.lage().da) {
    try { satellit.ansageLegen(satz, sprache.wav(await sprache.sprechen(fuersOhr(satz))).toString("base64")); }
    catch (e) { log("Anstupsen, Sprachgerät:", (e as Error).message); }
  }
}

/** Die Taste „fang an“ (oder „mach weiter“): Alfred fragt in 15 Minuten nach und hält bis dahin still. Gibt den Titel zurück, oder null. */
export async function anfangen(id: number, jetzt = Date.now()): Promise<string | null> {
  const [d] = await dingeMit([id]);
  if (!d || d.stand !== "offen") return null;
  const z = { ...LEER, ...((await merkerLesen<Zustand>("anstupsen")) ?? {}) };
  z.dabei = { id, frage: jetzt + NACHFRAGE_MIN * 60_000, runde: z.dabei?.id === id ? z.dabei.runde + 1 : 1 };
  delete z.ruhe[id];
  await merkerSetzen("anstupsen", z);
  return d.titel;
}

/** Die Taste „später“: zwei Stunden Ruhe für diese Sache. Gibt den Titel zurück, oder null. */
export async function spaeter(id: number, jetzt = Date.now()): Promise<string | null> {
  const [d] = await dingeMit([id]);
  if (!d) return null;
  const z = { ...LEER, ...((await merkerLesen<Zustand>("anstupsen")) ?? {}) };
  z.ruhe[id] = jetzt + SPAETER_MIN * 60_000;
  if (z.letzte === id) delete z.letzte;
  await merkerSetzen("anstupsen", z);
  return d.titel;
}
