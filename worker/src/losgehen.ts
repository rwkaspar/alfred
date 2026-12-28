// Losgeh-Erinnerung: Hat ein Termin heute eine Adresse, sagt Alfred rechtzeitig,
// wann Kim los muss. Die Adresse geht für die Fahrzeit an einen Kartendienst (OpenStreetMap), gerechnet wird mit dem Auto und zehn Minuten Puffer.
//
// Hinaus geht nur die Adresse aus dem Termin (an Nominatim) und die Lage von Wohnort und Ziel (an den Routenplaner von FOSSGIS),
// nie Titel, Uhrzeit oder Namen. Laut im Raum nennt Alfred den Titel nicht, nur die Uhrzeit: Was im Kalender steht, geht Besuch
// nichts an. Ins Protokoll kommen nur Uhrzeit und Fahrzeit.
import { angehalten } from "./anhalten.ts";
import { createHash } from "node:crypto";
import { env, heute, log, merkerLesen, merkerSetzen, uhrzeit, spr, uhrText } from "./grundlagen.ts";
import * as anzeige from "./anzeige.ts";
import { stufe, STUFEN } from "./anstupsen.ts";
import { imNetzErlaubt, wohnort, type Ort } from "./netz.ts";
import { termineVon, type Terminzeile } from "./quellen.ts";
import * as satellit from "./satellit.ts";
import * as sprache from "./sprache.ts";
import { fuersOhr } from "./sprechweise.ts";
import { erreichbar, h, senden, type Taste } from "./telegram.ts";
import { istRuf, ortText, urteile } from "./verabredet.ts";

export const PUFFER = 10;          // Minuten zur Fahrzeit dazu
export const VORWARNUNG = 15;      // so viele Minuten vor dem Losgehen die erste Erinnerung
const HOECHSTENS = 180;            // längere Fahrten sind kein Weg zu einem Termin (oder ein falscher Treffer)
const NAH = 3;                     // kürzer: zu Hause oder um die Ecke, keine Erinnerung
const NEU_JE_RUNDE = 3;            // so viele neue Adressen schlägt Alfred je Minute höchstens nach
const FRISCH_TAGE = 30;            // so lange gilt eine Fahrzeit
const KENNUNG = "Alfred-Assistent/1.0 (+https://alfre.de)";

export type Weg = { beginn: number; titel: string; ort: string; minuten: number };
export type Schritt = { schluessel: string; stufe: 1 | 2; weg: Weg; losUm: number };
type Gemerkt = Record<string, { stufe: number; beginn: number }>;
type Gefunden = Record<string, { minuten: number | null; um: number }>;

export const schluesselVon = (beginn: number, ort: string) => createHash("sha1").update(`${beginn}|${ort}`).digest("hex").slice(0, 10);
const ortSchluessel = (ort: string) => ort.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 200);

/** Was jetzt dran ist: 15 Minuten vor dem Losgehen „gleich los“, zur Zeit „jetzt los“. Wer schon „bin los“ gedrückt hat, hört nichts mehr. */
export function faellig(wege: Weg[], gesendet: Gemerkt, jetzt: number): Schritt[] {
  const aus: Schritt[] = [];
  for (const w of wege) {
    if (w.minuten < NAH || w.minuten > HOECHSTENS || jetzt >= w.beginn) continue;
    const schluessel = schluesselVon(w.beginn, w.ort);
    const losUm = w.beginn - (w.minuten + PUFFER) * 60_000;
    const schon = gesendet[schluessel]?.stufe ?? 0;
    if (jetzt >= losUm) { if (schon < 2) aus.push({ schluessel, stufe: 2, weg: w, losUm }); }
    else if (jetzt >= losUm - VORWARNUNG * 60_000 && schon < 1) aus.push({ schluessel, stufe: 1, weg: w, losUm });
  }
  return aus;
}

/** Der Satz. `laut`: fürs Sprachgerät, ohne Titel und Ort. */
export function satz(s: Schritt, jetzt: number, laut: boolean): string {
  const um = uhrText(uhrzeit(new Date(s.weg.beginn))).replace(/ Uhr$/, "");
  const ort = s.weg.ort.split(",")[0].trim().slice(0, 60);
  const was = laut ? spr`dein Termin um ${um}` : spr`${s.weg.titel.replace(/[.!]+$/, "")} um ${um}${ort ? ` (${ort})` : ""}`;
  if (s.stufe === 1) {
    const in_ = Math.max(1, Math.round((s.losUm - jetzt) / 60_000));
    return spr`In ${in_} Minuten musst du los: ${was}. Die Fahrt dauert etwa ${s.weg.minuten} Minuten, ${PUFFER} Minuten Puffer sind eingerechnet.`;
  }
  const spaet = Math.round((jetzt - s.losUm) / 60_000);
  return spr`${spaet >= 5 ? spr`Du müsstest schon unterwegs sein` : spr`Zeit zu gehen`}: ${was}. Die Fahrt dauert etwa ${s.weg.minuten} Minuten.`;
}

// ── Nachschlagen (OpenStreetMap) ──

async function adresseFinden(ort: string, heim: Ort): Promise<{ breite: number; laenge: number } | null> {
  // Treffer in der Nähe des Wohnorts zuerst, aber nicht nur dort (bounded=0)
  const box = [heim.laenge - 1, heim.breite + 1, heim.laenge + 1, heim.breite - 1].join(",");
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&viewbox=${box}&q=${encodeURIComponent(ort.slice(0, 160))}`,
    { headers: { "user-agent": KENNUNG, "accept-language": "de" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Adresssuche: HTTP ${r.status}`);
  const t = ((await r.json()) as { lat?: string; lon?: string }[])[0];
  const breite = Number(t?.lat), laenge = Number(t?.lon);
  return Number.isFinite(breite) && Number.isFinite(laenge) && t ? { breite, laenge } : null;
}

async function fahrzeit(von: { breite: number; laenge: number }, nach: { breite: number; laenge: number }): Promise<number | null> {
  const r = await fetch(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${von.laenge},${von.breite};${nach.laenge},${nach.breite}?overview=false`,
    { headers: { "user-agent": KENNUNG }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Routenplaner: HTTP ${r.status}`);
  const s = Number(((await r.json()) as { routes?: { duration?: number }[] }).routes?.[0]?.duration);
  return Number.isFinite(s) ? Math.round(s / 60) : null;
}

/** Fahrzeiten zu den Orten der Termine, aus dem Gemerkten oder neu nachgeschlagen (höchstens drei neue je Runde, eine je Sekunde). */
async function wegeFuer(termine: Terminzeile[], heim: Ort, jetzt: number): Promise<Weg[]> {
  const gefunden = (await merkerLesen<Gefunden>("losgehen_wege")) ?? {};
  let neu = 0, geaendert = false;
  const aus: Weg[] = [];
  for (const t of termine) {
    const k = ortSchluessel(t.ort!);
    let g = gefunden[k];
    const frisch = g && jetzt - g.um < (g.minuten === null ? 1 : FRISCH_TAGE) * 86_400_000;
    if (!frisch && neu < NEU_JE_RUNDE) {
      if (neu++) await new Promise((r) => setTimeout(r, 1100));
      try {
        const ziel = await adresseFinden(t.ort!, heim);
        g = { minuten: ziel ? await fahrzeit(heim, ziel) : null, um: jetzt };
        gefunden[k] = g;
        geaendert = true;
      } catch (e) { log("Losgehen, Nachschlagen:", (e as Error).message); }
    }
    if (g?.minuten != null) aus.push({ beginn: Date.parse(t.beginn!), titel: t.titel ?? spr`Termin`, ort: t.ort!, minuten: g.minuten });
  }
  if (geaendert) {
    for (const [k, v] of Object.entries(gefunden)) if (jetzt - v.um > 2 * FRISCH_TAGE * 86_400_000) delete gefunden[k];
    await merkerSetzen("losgehen_wege", gefunden);
  }
  return aus;
}

/** Die gemerkte Fahrzeit zu einem Ort, wenn er einen Weg wert ist (sonst null). Schlägt nichts nach. */
export async function wegBekannt(): Promise<(ort: string | undefined) => number | null> {
  const gefunden = losgehenAn() && imNetzErlaubt() ? (await merkerLesen<Gefunden>("losgehen_wege")) ?? {} : {};
  return (ort) => { const m = ort ? gefunden[ortSchluessel(ort)]?.minuten : null; return m != null && m >= NAH && m <= HOECHSTENS ? m : null; };
}

// ── Jede Minute ──

let heuteListe: { tag: string; um: number; termine: Terminzeile[] } | null = null;
let holt: Promise<void> | null = null;
let laeuft = false;

/** Was nach einem Lesen gilt: Fiel dabei ein Kalender aus, bleiben die Termine von vorher stehen. Sonst verschwände ein Gespräch samt
 * Erinnerung, nur weil der Kalender bei langsamer Leitung gerade nicht antwortet. */
export const behalteTermine = (alt: Terminzeile[] | null, neu: Terminzeile[] | null): Terminzeile[] | null =>
  !neu || (alt && neu.some((t) => t.ausfall)) ? alt : neu;

/** Die Termine von heute, etwa fünf Minuten alt (für Losgehen, Erinnern, Anstupsen und das Brett). null: Der Kalender war nicht zu lesen.
 * Gibt es schon welche von heute, wartet niemand auf Google: Alfred nimmt sie und liest daneben neu. */
export async function termineHeute(jetzt = new Date()): Promise<Terminzeile[] | null> {
  const tag = heute(jetzt), alt = heuteListe?.tag === tag ? heuteListe : null;
  if (!alt || jetzt.getTime() - alt.um > 5 * 60_000) {
    holt ??= termineVon(tag, 1).catch((e) => { log("Termine von heute:", (e as Error).message); return null; })
      .then((neu) => { const t = behalteTermine(alt?.termine ?? null, neu); if (t) heuteListe = { tag, termine: t, um: jetzt.getTime() - (neu && !neu.some((x) => x.ausfall) ? 0 : 4 * 60_000) }; })
      .finally(() => { holt = null; });
    if (!alt) await holt;
  }
  return heuteListe?.tag === tag ? heuteListe.termine : null;
}

/** Läuft gerade ein Termin mit Uhrzeit? Dann stört Alfred nicht mit Erinnerungen. */
export function imTermin(termine: Terminzeile[], jetzt: number): boolean {
  return termine.some((t) => t.beginn && t.ende && !t.ausfall && Date.parse(t.beginn) <= jetzt && jetzt < Date.parse(t.ende));
}

export const losgehenAn = () => env("LOSGEHEN", "an") === "an";

/** Jede Minute, eigenständig neben der Runde: Ein langer Lauf im Hintergrund darf die Erinnerung nicht aufhalten. */
export async function losgehen(jetzt = new Date()): Promise<void> {
  if (laeuft) return;
  laeuft = true;
  try {
    const n = stufe();
    if (!n || !losgehenAn() || !erreichbar() || !imNetzErlaubt() || await angehalten()) return;
    const tag = heute(jetzt);
    // Den Kalender alle fünf Minuten lesen; gerechnet wird jede Minute mit dem, was da ist
    const termine = await termineHeute(jetzt);
    if (!termine) return;
    // Nur Termine mit Uhrzeit und Adresse; ein Verweis (Videokonferenz) ist keine
    // und „Microsoft Teams-Besprechung“ auch nicht: Dafür fände der Kartendienst womöglich ein Haus (verabredet.ts)
    const u = await urteile();
    const mitOrt = termine.filter((t) => t.beginn && ortText(t) && !t.ausfall && !istRuf(t, u, true) && Date.parse(t.beginn) > jetzt.getTime());
    if (!mitOrt.length) return;
    const heim = await wohnort();
    if (!heim) return;
    const gemerkt = (await merkerLesen<Gemerkt>("losgehen")) ?? {};
    const schritte = faellig(await wegeFuer(mitOrt, heim, jetzt.getTime()), gemerkt, jetzt.getTime());
    if (!schritte.length) return;
    for (const s of schritte) gemerkt[s.schluessel] = { stufe: s.stufe, beginn: s.weg.beginn };
    for (const [k, v] of Object.entries(gemerkt)) if (v.beginn < jetzt.getTime() - 86_400_000) delete gemerkt[k];
    // Erst merken, dann senden: Geht das Senden schief, kommt die Erinnerung nicht jede Minute neu
    await merkerSetzen("losgehen", gemerkt);
    for (const s of schritte) {
      const tasten: Taste[][] | undefined = s.stufe === 1 ? [[{ text: spr`🚗 bin schon los`, callback_data: `l:${s.schluessel}` }]] : undefined;
      await senden(`🚗 ${h(satz(s, jetzt.getTime(), false))}`, tasten).catch((e) => log("Losgehen, Telegram:", (e as Error).message));
      if (STUFEN[n].laut && satellit.lage().da && anzeige.wachUm(await anzeige.lesen(), tag, uhrzeit(jetzt))) {
        const laut = satz(s, jetzt.getTime(), true);
        try { satellit.ansageLegen(laut, sprache.wav(await sprache.sprechen(fuersOhr(laut))).toString("base64")); }
        catch (e) { log("Losgehen, Sprachgerät:", (e as Error).message); }
      }
      log(`Losgehen: ${s.stufe === 1 ? "gleich los" : "jetzt los"}, Termin um ${uhrzeit(new Date(s.weg.beginn))}, Fahrt ${s.weg.minuten} min`);
    }
  } finally { laeuft = false; }
}

/** Die Taste „bin schon los“: Für diesen Termin kommt keine zweite Erinnerung. */
export async function schonLos(schluessel: string): Promise<boolean> {
  const gemerkt = (await merkerLesen<Gemerkt>("losgehen")) ?? {};
  if (!gemerkt[schluessel]) return false;
  gemerkt[schluessel].stufe = 2;
  await merkerSetzen("losgehen", gemerkt);
  return true;
}
