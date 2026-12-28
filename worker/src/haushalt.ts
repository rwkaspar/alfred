// Die Haushaltsaufteilung: eine Google-Tabelle, in der steht, wer im Haushalt was macht und wie oft. Alfred liest
// sie mit Kims Google-Anmeldung (Recht nur „Tabellen lesen“) und versteht jede Zeile mit dem Modell. Kims Pflichten, die nicht
// täglich sind, legt er aufs Brett, wenn sie dran sind. Tägliches nennt er nur. Was andere machen oder „bei Bedarf“ ist, weiß er nur
// (Gespräch, Morgengespräch).
// Das Modell entscheidet je Zeile nur das Was (wer, wie oft, an welchem Tag), die Tage rechnet der Code: Daten rechnet das Modell
// unzuverlässig. Feste Spaltennamen oder Wörter gibt es nicht, das Modell liest die Kopfzeile mit.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { TZ, datumKurz, datumLang, db, env, heute, log, merkerLesen, merkerSetzen, plusTage, tageZwischen, fest, nutzerName, spr } from "./grundlagen.ts";
import { belegt, denkenImHintergrund } from "./denker.ts";
import { googleZugangAus } from "./mcp.ts";
import { eintragSpeichern } from "./einlesen.ts";
import { pruefsumme } from "./text.ts";
import { spiegelnBald } from "./spiegel.ts";

export const TABELLEN_RECHT = "https://www.googleapis.com/auth/spreadsheets.readonly";
const tokenPfad = () => env("GOOGLE_KONTO_TOKEN", "/konfig/google-konto/tokens.json");
const API = "https://sheets.googleapis.com/v4/spreadsheets";

/** Hat Kim Alfred erlaubt, Tabellen zu lesen? */
export function tabellenRecht(): boolean {
  try { return String(JSON.parse(readFileSync(tokenPfad(), "utf8")).scope ?? "").split(" ").includes(TABELLEN_RECHT); } catch { return false; }
}
export const haushaltAn = () => !!env("HAUSHALT_TABELLE") && tabellenRecht();

/** Die Kennung aus dem Link einer Google-Tabelle (…/spreadsheets/d/<kennung>/edit…), oder die Kennung selbst. */
export function tabellenId(eingabe: unknown): string | null {
  const s = String(eingabe ?? "").trim();
  return (s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/) ?? s.match(/^([A-Za-z0-9_-]{20,})$/))?.[1] ?? null;
}

async function holen(pfad: string): Promise<any> {
  const r = await fetch(`${API}/${pfad}`, { headers: { authorization: `Bearer ${await googleZugangAus(tokenPfad())}` }, signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  if (r.ok) return JSON.parse(text);
  if (/SERVICE_DISABLED|has not been used in project|accessNotConfigured/i.test(text)) throw new Error(spr`Im Google-Projekt ist die Google Sheets API noch aus.`);
  if (r.status === 403 && /insufficient|scope/i.test(text)) throw new Error(spr`Alfred darf noch keine Tabellen lesen. Melde dich dafür einmal neu bei Google an (Karte „Aufgabenliste“).`);
  if (r.status === 403 || r.status === 404) throw new Error(spr`An diese Tabelle kommt Alfred nicht heran. Ist sie mit deinem Google-Konto geteilt?`);
  throw new Error(spr`Google antwortet mit ${r.status}.`);
}

export type Tabelle = { titel: string; kopf: string[]; zeilen: string[][] };

/** Die Werte des ersten Blatts: Die erste Zeile mit Inhalt ist die Kopfzeile, leere Zeilen fallen weg. */
export function tabelleAus(titel: string, werte: unknown[][]): Tabelle {
  const reihen = werte.map((z) => (Array.isArray(z) ? z : []).map((x) => String(x ?? "").replace(/\s+/g, " ").trim())).filter((z) => z.some(Boolean));
  const [kopf = [], ...zeilen] = reihen;
  return { titel, kopf, zeilen };
}

/** Das erste Blatt der Tabelle lesen. */
export async function tabelleLesen(id: string): Promise<Tabelle> {
  const info = await holen(`${id}?fields=properties.title,sheets.properties.title`);
  const blatt = String(info.sheets?.[0]?.properties?.title ?? "");
  const bereich = blatt ? `'${blatt.replace(/'/g, "''")}'!A1:Z500` : "A1:Z500";
  return tabelleAus(String(info.properties?.title ?? ""), (await holen(`${id}/values/${encodeURIComponent(bereich)}`)).values ?? []);
}

/** Eine Zeile so, wie das Modell sie liest: „Spalte: Wert“, leere Zellen weg. */
export const zeileText = (kopf: string[], zeile: string[]) =>
  zeile.map((w, i) => (w ? `${kopf[i] || `Spalte ${i + 1}`}: ${w}` : "")).filter(Boolean).join(" · ");
/** Woran Alfred eine Zeile wiedererkennt. Ändert sich die Zeile, ist sie für ihn neu. */
export const zeilenSchluessel = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 12);

// ── Was eine Zeile meint (das Modell) ─────────────────────────────────────

/** Wie oft, in Tagen. 0 = täglich (nicht aufs Brett, nur nennen), -1 = ohne festen Abstand (nie aufs Brett). */
// Die Wörter so, wie das Modell sie von sich aus schreibt: Es kann nur so anfangen, wie eine erlaubte Antwort anfängt. Hieß es
// „1 mal pro Woche“ statt „wöchentlich“, wurde in der Probe aus „jeden Samstag“ „täglich“. Und keine zwei fangen gleich an und meinen Verschiedenes
export const RHYTHMEN = {
  "mehrmals täglich": 0, "täglich": 0, "an bestimmten Wochentagen, z. B. Mo-Fr": 0, "mehrmals pro Woche": 3, "1-2 mal pro Woche": 4,
  "wöchentlich": 7, "alle 1-2 Wochen": 10, "alle 2 Wochen": 14, "monatlich": 30, "vierteljährlich": 91, "halbjährlich": 182,
  "jährlich": 365, "bei Bedarf": -1, "laufend, ohne festen Zeitpunkt": -1,
} as const;
export const WOCHENTAGE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"] as const;

export type Verstanden = {
  titel: string;
  wer: "ich" | "andere" | "abwechselnd" | "wochenweise";
  meine_woche: "erste" | "zweite" | "keine";
  wer_sonst: string;
  rhythmus: keyof typeof RHYTHMEN;
  tag: "egal" | (typeof WOCHENTAGE)[number];
  minuten: "5" | "15" | "30" | "60" | "120";
};

// Die Felder heißen so, dass das Alphabet die Reihenfolge des Nachdenkens ist: Ollama schreibt sie alphabetisch. Hießen sie wie im
// Code (meine_woche vor wer), schrieb das Modell die Woche, bevor es entschieden hatte, dass es wochenweise wechselt, und sagte bei
// „KW 1 Erika / KW 2 Kim“ dreimal von drei „keine“ (Probe)
/** Wie der Mensch, für den Alfred arbeitet, in der Antwortform heißt: sein Vorname klein („kim“). Bis zur Vorstellung
 * stand dort fest „kim“. */
const ich = () => nutzerName().split(/\s+/)[0].toLowerCase();
export const zeileFrage = (k = ich()) => fest`Du liest eine Zeile aus der Haushaltsaufteilung von Kim und den Menschen, mit denen er zusammenlebt. Sag, was die Zeile meint. Schreib das JSON in einer Zeile.
"dauer": wie viele Minuten es ein Mal etwa dauert.
"rhythmus": wie oft, das Passende aus der Liste. Stehen zwei Angaben da („täglich/nach Bedarf“), nimm die erste.
"tag": nur wenn die Sache an einen Wochentag gehört, laut Zeile oder weil es auf der Hand liegt (das Essen für die Woche plant man am Montag, das Programm fürs Wochenende am Donnerstag): dieser Tag. Sonst "egal".
"titel": die Sache kurz, wie auf einem Merkzettel, ohne Häufigkeit und ohne Namen.
"verantwortlich": "${k}", wenn nur Kim sie macht. "andere", wenn jemand anderes sie macht. "abwechselnd", wenn Kim und andere sie sich teilen oder abwechseln, ohne festen Wochenplan. "wochenweise", wenn es nach Wochen wechselt, wer dran ist (z. B. „KW 1 Anna / KW 2 Kim“ oder „Woche A … / Woche B …“).
"verantwortlich_sonst": wer sie macht, wenn nicht Kim, mit dem Namen aus der Zeile. Macht nur Kim sie: leer.
"woche_${k}": bei "wochenweise": "erste", wenn Kim in der zuerst genannten Woche dran ist, "zweite", wenn in der zweiten. Sonst "keine".`;
export const zeileSchema = (k = ich()) => ({
  type: "object",
  properties: {
    dauer: { type: "string", enum: ["5", "15", "30", "60", "120"] },
    rhythmus: { type: "string", enum: Object.keys(RHYTHMEN) },
    tag: { type: "string", enum: ["egal", ...WOCHENTAGE] },
    titel: { type: "string" },
    verantwortlich: { type: "string", enum: [k, "andere", "abwechselnd", "wochenweise"] },
    verantwortlich_sonst: { type: "string" },
    // „woche_…“ steht im Alphabet hinter „verantwortlich“, mit jedem Namen
    [`woche_${k}`]: { type: "string", enum: ["erste", "zweite", "keine"] },
  },
  required: ["dauer", "rhythmus", "tag", "titel", "verantwortlich", "verantwortlich_sonst", `woche_${k}`],
});
export type AusModell = { dauer?: string; rhythmus?: string; tag?: string; titel?: string; verantwortlich?: string; verantwortlich_sonst?: string; [woche: `woche_${string}`]: string | undefined };
/** Die Antwort des Modells in Alfreds eigenen Namen. */
export const ausModell = (r: AusModell, zeile: string, k = ich()): Verstanden => verstandenAus({
  titel: r.titel, wer: (r.verantwortlich === k ? "ich" : r.verantwortlich) as Verstanden["wer"], wer_sonst: r.verantwortlich_sonst,
  meine_woche: r[`woche_${k}`] as Verstanden["meine_woche"], rhythmus: r.rhythmus as Verstanden["rhythmus"], tag: r.tag as Verstanden["tag"],
  minuten: r.dauer as Verstanden["minuten"] }, zeile);

/** Was das Modell schreibt, auf das zurechtgerückt, womit der Code rechnen kann. */
export function verstandenAus(r: Partial<Verstanden>, zeile: string): Verstanden {
  const wer = (["ich", "andere", "abwechselnd", "wochenweise"] as const).find((w) => w === r.wer) ?? "andere";
  return {
    titel: String(r.titel ?? "").trim().slice(0, 120) || zeile.slice(0, 120),
    wer,
    meine_woche: wer === "wochenweise" && (r.meine_woche === "erste" || r.meine_woche === "zweite") ? r.meine_woche : "keine",
    wer_sonst: String(r.wer_sonst ?? "").trim().slice(0, 60),
    rhythmus: r.rhythmus && r.rhythmus in RHYTHMEN ? r.rhythmus : "bei Bedarf",
    tag: r.tag && (WOCHENTAGE as readonly string[]).includes(r.tag) ? r.tag : "egal",
    minuten: (["5", "15", "30", "60", "120"] as const).find((m) => m === r.minuten) ?? "15",
  };
}

// ── Welche Woche, was ist dran (der Code) ────────────────────────────────

/** Der Montag der Woche, in der `tag` liegt. */
export function montag(tag: string): string {
  return plusTage(tag, -((new Date(tag + "T12:00:00Z").getUTCDay() + 6) % 7));
}

/** Welche der beiden Wochen gerade ist. `woche1` ist ein Tag in einer „ersten“ Woche (Einrichtung: „Bist du diese Woche dran?“).
 * Die Wochen wechseln sich streng ab, auch über den Jahreswechsel (2026 hat 53 Kalenderwochen: Gerade und ungerade
 * Kalenderwochen gingen dort aus dem Takt). */
export function welcheWoche(tag: string, woche1: string): "erste" | "zweite" {
  const w = Math.round(tageZwischen(montag(woche1), montag(tag)) / 7);
  return ((w % 2) + 2) % 2 === 0 ? "erste" : "zweite";
}

export type Pflicht = { schluessel: string; text: string; v: Verstanden };
/** Was Alfred zu einer Zeile schon aufs Brett gelegt hat: wann zuletzt erledigt (oder gestrichen), und was davon noch offen ist
 * (`seit` = der Tag, für den es angelegt wurde). */
export type Bisher = { letzte: string | null; offen: { id: number; seit: string }[] };
/** `amTag`: Wiederkehrendes macht man an seinem Tag, Vorziehen bringt nichts (mit einem Tag Vorlauf stand es am Vortag vorn). Bis zu ihrem
 * Tag steht die Aufgabe nirgends zur Wahl, weder vorn noch in der Matrix. Nur „wochenweise“ ohne festen Tag darf an jedem Tag der Woche
 * drankommen (dann ist der Freitag eine Frist). Gespeichert als `am_tag`. */
export type Neu = { schluessel: string; quelle_id: string; titel: string; faellig: string; amTag: boolean; minuten: number; warum: string; text: string };

/** Wie viele Tage es auf dem Brett Zeit hat, bevor es fällig ist. */
const frist = (abstand: number) => (abstand <= 4 ? 1 : abstand <= 14 ? 3 : 7);
const versatz = (t: Verstanden["tag"]) => WOCHENTAGE.indexOf(t as (typeof WOCHENTAGE)[number]);
/** Der nächste solche Wochentag ab heute (heute eingeschlossen). */
const naechster = (wochentag: number, tag: string) => plusTage(tag, (wochentag - (new Date(tag + "T12:00:00Z").getUTCDay() + 6) % 7 + 7) % 7);

/** Was neu aufs Brett kommt und was Alfred wieder herunternimmt. Reine Rechnung, damit sie prüfbar bleibt.
 * - „ich“: wenn der Abstand seit dem letzten Mal um ist (oder es noch nie dran war).
 * - „wochenweise“: in Kims Woche einmal (oder nach dem Abstand, wenn er länger als eine Woche ist). Ist seine Woche vorbei und
 *   es noch offen, nimmt Alfred es herunter: Dann ist der andere dran.
 * - Täglich, bei Bedarf, abwechselnd, andere: nie.
 * Was aus der Tabelle verschwunden ist, nimmt Alfred auch herunter. */
export function planen(pflichten: Pflicht[], bisher: Map<string, Bisher>, tag: string, woche1: string | null): { neu: Neu[]; ablegen: number[] } {
  const neu: Neu[] = [], ablegen: number[] = [];
  const woche = woche1 ? welcheWoche(tag, woche1) : null, mo = montag(tag);
  const da = new Set(pflichten.map((p) => p.schluessel));
  for (const [s, b] of bisher) if (!da.has(s)) ablegen.push(...b.offen.map((o) => o.id));
  for (const p of pflichten) {
    const { v } = p, b = bisher.get(p.schluessel) ?? { letzte: null, offen: [] };
    const abstand = RHYTHMEN[v.rhythmus];
    if (v.wer === "wochenweise") ablegen.push(...b.offen.filter((o) => o.seit < mo).map((o) => o.id));
    const meins = v.wer === "ich" || (v.wer === "wochenweise" && woche !== null && v.meine_woche === woche);
    if (!meins || abstand <= 0 || b.offen.some((o) => v.wer !== "wochenweise" || o.seit >= mo)) continue;
    const wann = versatz(v.tag);
    if (v.wer === "wochenweise" && abstand <= 7) {
      if (b.letzte && b.letzte >= mo) continue;
      const soll = plusTage(mo, wann >= 0 ? wann : 4), faellig = soll < tag ? tag : soll;
      neu.push(eintrag(p, `${p.schluessel}:${mo}`, faellig,
        spr`Diese Woche bist du laut eurer Haushaltsaufteilung dran${v.wer_sonst ? spr`, nächste Woche ${v.wer_sonst}` : ""}.`, wann >= 0));
      continue;
    }
    if (b.letzte && tageZwischen(b.letzte, tag) < abstand) continue;
    const amTag = wann >= 0 && abstand <= 7;
    const faellig = amTag ? naechster(wann, tag) : plusTage(tag, frist(abstand));
    neu.push(eintrag(p, `${p.schluessel}:${tag}`, faellig,
      spr`In eurer Haushaltsaufteilung liegt das bei dir (${kurzRhythmus(v)})${b.letzte ? spr`, zuletzt am ${datumKurz(b.letzte)}` : ""}.`, true));
  }
  return { neu, ablegen: [...new Set(ablegen)] };
}

const eintrag = (p: Pflicht, quelle_id: string, faellig: string, warum: string, amTag: boolean): Neu =>
  ({ schluessel: p.schluessel, quelle_id, titel: p.v.titel, faellig, amTag, minuten: Number(p.v.minuten), warum, text: p.text });

// ── Was Alfred im Gespräch und am Morgen weiß ───────────────────────────

const kurzRhythmus = (v: Verstanden) => (v.rhythmus === "mehrmals täglich" ? "täglich" : v.rhythmus.replace(/, z\. B\..*$/, ""));

/** Für die Angaben im Gespräch: welche Woche gerade ist und was davon bei Kim liegt. Den Rest der Tabelle findet Alfred in den
 * Unterlagen (Eintrag „Haushaltsaufteilung“). */
export function wocheText(pflichten: Pflicht[], tag: string, woche1: string | null, titel = ""): string {
  if (!pflichten.length) return "";
  const woche = woche1 ? welcheWoche(tag, woche1) : null;
  const meine = pflichten.filter((p) => p.v.wer === "ich" || (p.v.wer === "wochenweise" && woche && p.v.meine_woche === woche));
  const andere = pflichten.filter((p) => p.v.wer === "wochenweise" && woche && p.v.meine_woche !== woche);
  const zeilen = [`HAUSHALTSAUFTEILUNG${titel ? ` (Tabelle „${titel}“)` : ""}:`];
  if (woche) zeilen.push(`Zwei Wochen wechseln sich ab. Diese Woche (bis ${datumLang(plusTage(montag(tag), 6))}) ist die ${woche}, nächste Woche die ${woche === "erste" ? "zweite" : "erste"}.`);
  else if (pflichten.some((p) => p.v.wer === "wochenweise")) zeilen.push("Manches wechselt wochenweise. Welche Woche gerade ist, weißt du nicht.");
  if (meine.length) zeilen.push(fest`Diese Woche bei Kim: ${meine.map((p) => `${p.v.titel} (${kurzRhythmus(p.v)})`).join("; ")}.`);
  if (andere.length) zeilen.push(fest`Diese Woche nicht bei Kim: ${andere.map((p) => `${p.v.titel}${p.v.wer_sonst ? ` (${p.v.wer_sonst})` : ""}`).join("; ")}.`);
  zeilen.push("Wer sonst was macht, steht in den Unterlagen unter „Haushaltsaufteilung“.");
  return zeilen.join("\n");
}

/** Fürs Morgengespräch, nur am ersten Tag der Woche: was ab heute wechselt. Sonst leer, damit Alfred es nicht jeden Morgen erzählt. */
export function wochenwechselText(pflichten: Pflicht[], tag: string, woche1: string | null): string {
  if (!woche1 || montag(tag) !== tag) return "";
  const woche = welcheWoche(tag, woche1);
  const wechselnd = pflichten.filter((p) => p.v.wer === "wochenweise");
  if (!wechselnd.length) return "";
  const meine = wechselnd.filter((p) => p.v.meine_woche === woche).map((p) => p.v.titel);
  const andere = wechselnd.filter((p) => p.v.meine_woche !== woche).map((p) => `${p.v.titel}${p.v.wer_sonst ? ` (${p.v.wer_sonst})` : ""}`);
  return ["WOCHENWECHSEL IM HAUSHALT:", meine.length ? `Ab heute bis Sonntag liegt bei dir: ${meine.join(", ")}.` : "",
    andere.length ? `Diese Woche nicht bei dir: ${andere.join(", ")}.` : ""].filter(Boolean).join(" ");
}

// ── Der Lauf ──────────────────────────────────────────────────────────────

type Gemerkt = { titel: string; kopf: string[]; zeilen: string[][]; gelesen: string };

/** Die Pflichten aus der zuletzt gelesenen Tabelle, so weit verstanden. */
export async function pflichten(): Promise<{ titel: string; liste: Pflicht[] }> {
  const t = await merkerLesen<Gemerkt>("haushalt_tabelle");
  const verstanden = (await merkerLesen<Record<string, Verstanden>>("haushalt_verstanden")) ?? {};
  if (!t) return { titel: "", liste: [] };
  const liste = t.zeilen.map((z) => zeileText(t.kopf, z)).filter(Boolean)
    .map((text) => ({ schluessel: zeilenSchluessel(text), text, v: verstanden[zeilenSchluessel(text)] }))
    .filter((p): p is Pflicht => !!p.v);
  return { titel: t.titel, liste };
}

const woche1 = () => (/^\d{4}-\d{2}-\d{2}$/.test(env("HAUSHALT_WOCHE1")) ? env("HAUSHALT_WOCHE1") : null);

/** Für die Angaben im Gespräch (leer, wenn nicht eingerichtet). */
export async function haushaltFuerGespraech(tag = heute()): Promise<string> {
  if (!env("HAUSHALT_TABELLE")) return "";
  const { titel, liste } = await pflichten().catch(() => ({ titel: "", liste: [] as Pflicht[] }));
  return wocheText(liste, tag, woche1(), titel);
}

/** Fürs Morgengespräch (leer, außer am ersten Tag der Woche). */
export async function haushaltFuerMorgen(tag = heute()): Promise<string> {
  if (!env("HAUSHALT_TABELLE")) return "";
  return wochenwechselText((await pflichten().catch(() => ({ liste: [] as Pflicht[] }))).liste, tag, woche1());
}

/** Tabelle lesen, neue Zeilen verstehen, Fälliges aufs Brett, Abgelaufenes herunter. */
export async function haushaltLauf(): Promise<Record<string, number>> {
  const id = env("HAUSHALT_TABELLE");
  const t = await tabelleLesen(id);
  await merkerSetzen("haushalt_tabelle", { ...t, gelesen: new Date().toISOString() } satisfies Gemerkt);
  const zeilen = t.zeilen.map((z) => zeileText(t.kopf, z)).filter(Boolean);
  // Die ganze Tabelle als Unterlage: So findet Alfred im Gespräch auch, was andere machen. Sie wird nie selbst zur Aufgabe
  await eintragSpeichern({ quelle: "haushalt", quelle_id: "tabelle", titel: `Haushaltsaufteilung${t.titel ? `: ${t.titel}` : ""}`,
    text: `Wer im Haushalt was macht und wie oft.\n${zeilen.join("\n")}`, vorfilter: "haushalt", link: `https://docs.google.com/spreadsheets/d/${id}/edit` });

  // Neue oder geänderte Zeilen verstehen. Was schon verstanden ist, bleibt gemerkt; Zeilen, die es nicht mehr gibt, fallen heraus
  const alt = (await merkerLesen<Record<string, Verstanden>>("haushalt_verstanden")) ?? {};
  const verstanden: Record<string, Verstanden> = {};
  let neuVerstanden = 0, nichtVerstanden = 0, aufgeben = false;
  for (const text of zeilen) {
    const s = zeilenSchluessel(text);
    if (alt[s]) { verstanden[s] = alt[s]; continue; }
    // War das Modell eben zu lange belegt, kommen die übrigen Zeilen beim nächsten Lauf dran (Gemerktes bleibt trotzdem stehen)
    if (aufgeben) { nichtVerstanden++; continue; }
    try {
      const r = await denkenImHintergrund<AusModell>(zeileFrage(), `KOPFZEILE: ${t.kopf.filter(Boolean).join(" · ")}\n\nDIE ZEILE:\n${text}`, zeileSchema(), 60, 120);
      verstanden[s] = ausModell(r, text);
      neuVerstanden++;
      await merkerSetzen("haushalt_verstanden", { ...alt, ...verstanden });
    } catch (e) {
      nichtVerstanden++;
      aufgeben = belegt(e);
      log("Haushalt, eine Zeile ging nicht:", (e as Error).message.slice(0, 120));
    }
  }
  await merkerSetzen("haushalt_verstanden", verstanden);

  // Was Alfred schon aufs Brett gelegt hat, je Zeile
  const bisher = new Map<string, Bisher>();
  for (const r of (await db.query(
    `SELECT e.quelle_id, a.id, a.stand, ((coalesce(a.erledigt_am, a.geaendert)) AT TIME ZONE '${TZ}')::date::text AS am
     FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id WHERE e.quelle = 'haushalt' AND e.quelle_id <> 'tabelle'`)).rows) {
    const [s, seit] = String(r.quelle_id).split(":");
    const b = bisher.get(s) ?? { letzte: null, offen: [] };
    if (r.stand === "offen") b.offen.push({ id: Number(r.id), seit });
    else if (!b.letzte || r.am > b.letzte) b.letzte = r.am;
    bisher.set(s, b);
  }
  // Nur Zeilen, die verstanden sind: Eine, die gerade nicht ging, ist nicht verschwunden
  const liste = zeilen.map((text) => ({ schluessel: zeilenSchluessel(text), text, v: verstanden[zeilenSchluessel(text)] })).filter((p): p is Pflicht => !!p.v);
  for (const s of zeilen.map(zeilenSchluessel)) if (!verstanden[s]) bisher.delete(s);
  const { neu, ablegen } = planen(liste, bisher, heute(), woche1());

  for (const n of neu) {
    const e = await db.query(
      `INSERT INTO eintrag (quelle, quelle_id, titel, absender, text, pruefsumme, ausgewertet, vorfilter, link)
       VALUES ('haushalt', $1, $2, '', $3, $4, now(), 'haushalt', $5) ON CONFLICT (quelle, quelle_id) DO NOTHING RETURNING id`,
      [n.quelle_id, n.titel, n.text, pruefsumme(n.titel + "\n" + n.text), `https://docs.google.com/spreadsheets/d/${id}/edit`]);
    if (!e.rows[0]) continue;
    await db.query(
      `INSERT INTO aufgabe (eintrag_id, art, titel, faellig, wichtigkeit, dringend, vorlauf_tage, warum, naechster_schritt, dauer_min, stand, modell, am_tag)
       VALUES ($1, 'aufgabe', $2, $3, 2, false, $6, $4, '', $5, 'offen', 'haushalt', $7)`, [e.rows[0].id, n.titel, n.faellig, n.warum, n.minuten, n.amTag ? 0 : 1, n.amTag]);
  }
  if (ablegen.length) await db.query("UPDATE aufgabe SET stand = 'abgelegt', geaendert = now() WHERE id = ANY($1) AND stand = 'offen'", [ablegen]);
  if (neu.length || ablegen.length) spiegelnBald();
  return { zeilen: zeilen.length, verstanden: Object.keys(verstanden).length, neu_verstanden: neuVerstanden, nicht_verstanden: nichtVerstanden, aufs_brett: neu.length, abgelegt: ablegen.length };
}
