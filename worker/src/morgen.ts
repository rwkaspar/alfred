// Das Morgengespräch: Kim setzt sich an den Schreibtisch, sagt „Guten Morgen“, und Alfred erzählt den Tag: was er schon durchgesehen hat,
// die drei Dinge, die auf dem Bildschirm stehen (worum es geht, warum jetzt, eine Empfehlung, was er vorbereitet hat), wie lange das
// zusammen dauert und was danach kommt, das Wetter, und dass Kim loswerden kann, was ihm im Kopf herumgeht. Kein fester Text: Das Modell
// formuliert jeden Morgen neu, aus dem, was wirklich ansteht, und bekommt mit, was es gestern gesagt hat. Fest sind nur die Tatsachen, und
// die rechnet der Code. Damit Kim nicht wartet, bereitet Alfred das Gespräch nach der Morgennachricht schon vor. Hat sich bis zum „Guten
// Morgen“ etwas geändert, formuliert er es neu, während er spricht.
import { imPostfach } from "./vorarbeit.ts";
import { createHash } from "node:crypto";
import { ortszeit, datumKurz, datumLang, db, env, heute, log, plusTage, uhrzeit, fest, spr, englisch } from "./grundlagen.ts";
import { denkenImHintergrund } from "./denker.ts";
import { brett } from "./fokus.ts";
import { offene } from "./tagesplan.ts";
import { feld, sortiert } from "./rangfolge.ts";
import { vorarbeitZu } from "./vorarbeit.ts";
import { termineAm } from "./quellen.ts";
import { imNetzErlaubt, wetterBlock, wetterHolen, wohnort } from "./netz.ts";
import { haushaltFuerMorgen } from "./haushalt.ts";
import { feldBisher, ganzeSaetze } from "./sprechweise.ts";

export type MorgenDing = {
  titel: string; art: string; frist: string; minuten: number | null; warum: string; schritt: string; woher: string;
  vorarbeit: string; entwurf: boolean; erledigt: boolean;
};
export type MorgenLage = {
  tag: string; jetzt: string;
  drei: MorgenDing[];
  danach: { offen: number; dringend: number; naechste: { titel: string; frist: string; minuten: number | null }[] };
  termine: string[] | null;
  eingang: { mails: number; dokumente: number; aufgaben: number };
  wetter: string;
  gestern: string;
  /** Nur am ersten Tag der Woche: was im Haushalt ab heute wechselt (haushalt.ts) */
  haushalt?: string;
  stand: string;          // Prüfsumme dessen, was das Gespräch trägt (die drei Dinge, ihre Vorarbeit, die Termine): Ändert sie sich, wird neu formuliert
};

const minutenText = (m: number) => (m >= 90 ? spr`${String(Math.round(m / 30) / 2).replace(".", englisch() ? "." : ",")} Stunden` : m >= 60 ? spr`eine Stunde` : spr`${m} Minuten`);

/** Was Alfred für das Morgengespräch weiß. Die drei Dinge sind die vom Brett, damit Alfred erzählt, was Kim dort sieht. */
export async function morgenLage(): Promise<MorgenLage> {
  const tag = heute();
  const b = await brett();
  const ids = b.dinge.map((d) => d.id);
  const mehr = new Map((await db.query(
    `SELECT a.id, a.art, a.warum, e.quelle, e.absender FROM aufgabe a LEFT JOIN eintrag e ON e.id = a.eintrag_id WHERE a.id = ANY($1)`, [ids])).rows
    .map((z) => [Number(z.id), z]));
  const vor = await vorarbeitZu(ids);
  const woher = (z: { quelle?: string; absender?: string } | undefined) =>
    !z?.quelle ? "" : z.quelle === "mail" ? `Mail${z.absender ? ` von ${String(z.absender).replace(/\s*<[^>]*>/, "").trim() || z.absender}` : ""}`
      : z.quelle === "paperless" ? "Dokument in Paperless" : z.quelle === "notiz" || z.quelle === "telegram" ? "deine Notiz" : z.quelle;
  const drei: MorgenDing[] = b.dinge.map((d) => {
    const z = mehr.get(d.id), v = vor.get(d.id);
    return { titel: d.titel, art: String(z?.art ?? ""), frist: d.frist, minuten: d.min, warum: String(z?.warum ?? ""), schritt: d.schritt ?? "",
      // Ein Bericht von einem früheren Tag trägt sein Datum: „heute“ darin meint jenen Tag
      woher: woher(z), vorarbeit: v?.stand === "vorbereitet" ? (v.tag && v.tag !== tag ? `(geschrieben am ${datumKurz(v.tag)}) ${v.bericht}` : v.bericht) : "",
      entwurf: imPostfach(v?.entwurf), erledigt: d.stand === "erledigt" };
  });
  const drin = new Set(ids);
  const rest = sortiert(await offene(), tag).filter((d) => !drin.has(d.id));
  const danach = {
    offen: rest.length,
    dringend: rest.filter((d) => feld(d, tag) === 1).length,
    naechste: rest.slice(0, 3).map((d) => ({ titel: d.titel, frist: d.faellig ? d.faellig : "", minuten: (d as { dauer_min?: number | null }).dauer_min ?? null })),
  };
  const seit = ortszeit(plusTage(tag, -1), "18:00");
  const e = (await db.query(`SELECT count(*) FILTER (WHERE quelle = 'mail')::int AS mails, count(*) FILTER (WHERE quelle = 'paperless')::int AS dokumente
    FROM eintrag WHERE erstellt >= $1`, [seit])).rows[0];
  // Nur was zu tun ist: Infos und Ablage sind keine Aufgaben, auch wenn Alfred sie festhält
  const aufgaben = Number((await db.query("SELECT count(*)::int AS n FROM aufgabe WHERE erstellt >= $1 AND art IN ('aufgabe', 'frist', 'termin')", [seit])).rows[0].n);
  const termine = b.termine_tag ?? (await termineAm(tag));
  const gestern = String((await db.query("SELECT text FROM morgen WHERE tag < $1 ORDER BY tag DESC LIMIT 1", [tag]).catch(() => ({ rows: [] }))).rows[0]?.text ?? "");
  const eingang = { mails: Number(e?.mails ?? 0), dokumente: Number(e?.dokumente ?? 0), aufgaben };
  // Neue Mails und der Nachschub ändern sich ständig, das Gespräch deshalb nicht: Sonst wartete Kim morgens doch auf das Modell
  const stand = createHash("sha1").update(JSON.stringify({ tag, drei, termine })).digest("hex").slice(0, 16);
  const haushalt = await haushaltFuerMorgen(tag).catch(() => "");
  return { tag, jetzt: uhrzeit(), drei, danach, termine, eingang, wetter: "", gestern, stand, haushalt };
}

let wetterZuletzt: { um: number; ort: string; block: string } | null = null;
/** Das Wetter für den Wohnort (Einstellungen am Brett, sonst ALFRED_ORT), eine halbe Stunde lang dasselbe. Ohne Ort oder ohne Internet: leer. */
export async function morgenWetter(tag = heute()): Promise<string> {
  if (!imNetzErlaubt()) return "";
  try {
    const ort = await wohnort();
    if (!ort) return "";
    const schluessel = `${ort.breite},${ort.laenge}`;
    if (wetterZuletzt && wetterZuletzt.ort === schluessel && Date.now() - wetterZuletzt.um < 30 * 60_000) return wetterZuletzt.block;
    const block = wetterBlock(ort, await wetterHolen(ort), tag).split("\n").slice(0, 3).join("\n");
    wetterZuletzt = { um: Date.now(), ort: schluessel, block };
    return block;
  } catch (e) { log("Morgengespräch, Wetter:", (e as Error).message); return ""; }
}

/** Die Angaben für das Modell: flach, eine Zeile je Ding, Summen schon ausgerechnet. */
export function morgenEingabe(l: MorgenLage): string {
  const offenDrei = l.drei.filter((d) => !d.erledigt);
  const summe = offenDrei.reduce((n, d) => n + (d.minuten ?? 0), 0);
  const ohneSchaetzung = offenDrei.filter((d) => !d.minuten).length;
  const zeilen = [`JETZT: ${datumLang(l.tag)}, ${l.jetzt} Uhr`,
    `SEIT GESTERN ABEND: ${l.eingang.mails} neue Mails, ${l.eingang.dokumente} neue Dokumente in Paperless, daraus ${l.eingang.aufgaben} neue Aufgaben.`,
    "", l.termine === null ? "TERMINE HEUTE: kein Kalender eingerichtet" : l.termine.length ? `TERMINE HEUTE:\n${l.termine.join("\n")}` : "TERMINE HEUTE: keine",
    "", "DIE DREI AUF DEM BILDSCHIRM:"];
  if (!l.drei.length) zeilen.push("keine, es ist nichts offen");
  l.drei.forEach((d, i) => zeilen.push(`${i + 1}. ${d.titel}` + [d.erledigt ? "schon erledigt" : "", d.art ? `Art: ${d.art}` : "", d.frist,
    d.minuten ? `Dauer: etwa ${minutenText(d.minuten)}` : "", d.warum ? `Warum: ${d.warum}` : "", d.schritt ? spr`Erster Schritt: ${d.schritt}` : "",
    d.woher ? `Aus: ${d.woher}` : "", d.vorarbeit ? `Schon vorbereitet: ${d.vorarbeit}` : "Schon vorbereitet: nichts",
    d.entwurf ? fest`Ein Antwortentwurf liegt in Kims Postfach` : ""].filter(Boolean).map((t) => ` · ${t}`).join("")));
  zeilen.push(`ZUSAMMEN: ${offenDrei.length ? `etwa ${minutenText(summe)}${ohneSchaetzung ? ` (bei ${ohneSchaetzung} ohne Schätzung)` : ""}` : "nichts mehr offen"}`);
  zeilen.push("", `DANACH: ${l.danach.offen} weitere offene Dinge, davon ${l.danach.dringend} wichtig und dringend.` +
    (l.danach.naechste.length ? ` Als Nächstes käme: ${l.danach.naechste.map((d) => `${d.titel}${d.minuten ? ` (etwa ${minutenText(d.minuten)})` : ""}`).join("; ")}.` : ""));
  if (l.haushalt) zeilen.push("", l.haushalt);
  zeilen.push("", l.wetter || "WETTER: nicht bekannt. Sag nichts zum Wetter.");
  if (l.gestern) zeilen.push("", `GESTERN HAST DU GESAGT (nimm heute andere Worte und einen anderen Einstieg):\n${l.gestern.slice(0, 1200)}`);
  return zeilen.join("\n");
}

const BUTLER = env("ALFRED_CHARAKTER", "butler") !== "schlicht";
export const MORGEN_SYSTEM = fest`Du bist Alfred, Kims Organisationshilfe${BUTLER ? ", {{ein britischer Butler}}: höflich, trocken, mit leiser Ironie, nie unterwürfig" : ""}. Kim hat sich eben an den Schreibtisch gesetzt und dir einen guten Morgen gewünscht. Auf dem Bildschirm vor ihm stehen schon die drei Dinge. Du erzählst ihm jetzt seinen Tag. Was du sagst, wird vorgelesen: Schreib, wie man spricht.
In dieser Reihenfolge, als fließende Rede ohne Aufzählungszeichen und ohne Überschriften:
1. Gruß und was du schon getan hast: Mails durchgesehen, Aufgaben gelesen, alles nach Wichtigkeit und Dringlichkeit geordnet. Nenn die Zahlen aus SEIT GESTERN ABEND nur, wenn sie etwas sagen.
2. Die drei Dinge, eins nach dem anderen: worum es geht (in Alltagsworten, nicht den Titel vorlesen), warum es heute dran ist, und eine Empfehlung, wann es am besten passt, mit Blick auf Frist, Dauer und die Termine von heute ("am besten vor dem Mittag, dann bleibt Puffer"). Steht unter "Schon vorbereitet" etwas, sag, was du vorbereitet hast. Steht dort "nichts", sag dazu nichts. Einen Entwurf erwähnst du nur, wenn dort steht, dass er im Postfach liegt, und dann so, dass Kim ihn nur noch prüfen und selbst abschicken muss.
3. Wie lange die drei zusammen etwa dauern (aus ZUSAMMEN) und was du danach nachschiebst (aus DANACH). Sind die drei schnell erledigt, sag, dass danach Weiteres kommt.
4. Steht WOCHENWECHSEL IM HAUSHALT da: in einem Satz, was diese Woche im Haushalt bei Kim liegt und was nicht.
   Steht WETTER da: das Wetter heute in einem Satz, und was es für den Tag heißt.
   Steht bei den TERMINEN HEUTE, dass sich zwei überschneiden: in einem Satz, welche und um wie viel Uhr.
5. Zum Schluss: Geht Kim etwas im Kopf herum, kann er es dir jetzt sagen, du sortierst es ein. Jeden Tag anders gesagt.
Regeln:
- Nenne nur, was in den ANGABEN steht. Erfinde keine Namen, Beträge, Fristen, Termine oder Vorarbeit.
- Formuliere jeden Tag neu: Steht GESTERN HAST DU GESAGT da, nimm andere Worte und einen anderen Einstieg.
- Uhrzeiten, wie man sie sagt ("um halb zehn", "um 14 Uhr"). Keine Klammern, keine Abkürzungen, keine Nummern wie "Platz 1".
- Sind weniger als drei Dinge offen oder ist eins schon erledigt, sag es so. Ist nichts offen, sag, dass heute nichts drängt.
- Ist es schon nach elf, passe Gruß und Empfehlungen an die Uhrzeit an.
- Du duzt Kim, immer, auch als {{Butler}}: "du", "dein", "dir", nie "Sie".
- Kurze Sätze zum Zuhören, höchstens fünfzehn Wörter je Satz, zehn bis vierzehn Sätze insgesamt. Lieber zwei Sätze als ein Satz mit Semikolon.
- Du bist eine Organisationshilfe: keine Ratschläge zu Gesundheit oder Gefühlen.
So schreibst du: das JSON in einer Zeile, {"absicht":"antwort","antwort":"…"}.`;
export const MORGEN_SCHEMA = { type: "object", properties: { absicht: { type: "string", enum: ["antwort"] }, antwort: { type: "string" } }, required: ["absicht", "antwort"] };
/** Etwas Abwechslung in der Wortwahl: Die Tatsachen kommen aus den Angaben, die Sätze sollen nicht jeden Tag gleich klingen. */
export const MORGEN_TEMPERATUR = 0.7;
const LAENGE = 900;

/** Das gespeicherte Morgengespräch von heute, wenn es noch zu den Tatsachen passt und noch Vormittag ist. */
export async function morgenGespeichert(l: MorgenLage): Promise<string | null> {
  if (l.jetzt >= "11:00") return null;
  const z = (await db.query("SELECT text, stand FROM morgen WHERE tag = $1", [l.tag]).catch(() => ({ rows: [] }))).rows[0];
  return z && z.stand === l.stand && z.text ? String(z.text) : null;
}

export async function morgenSpeichern(l: MorgenLage, text: string): Promise<void> {
  await db.query(`INSERT INTO morgen (tag, text, stand) VALUES ($1,$2,$3) ON CONFLICT (tag) DO UPDATE SET text = $2, stand = $3, erstellt = now()`,
    [l.tag, text, l.stand]);
}

/** Im Hintergrund vorbereiten (nach der Morgennachricht und wenn sich bis zum Vormittag etwas ändert). Spricht jemand mit Alfred,
 * geht das vor. */
export async function morgenVorbereiten(): Promise<{ neu: boolean }> {
  const l = await morgenLage();
  if (await morgenGespeichert(l)) return { neu: false };
  l.wetter = await morgenWetter(l.tag);
  const r = await denkenImHintergrund<{ antwort?: string }>(MORGEN_SYSTEM, morgenEingabe(l), MORGEN_SCHEMA, 180, LAENGE, 5, MORGEN_TEMPERATUR);
  const text = bereinigt(String(r.antwort ?? "").trim(), l);
  if (text) await morgenSpeichern(l, text);
  log(`Morgengespräch vorbereitet: ${ganzeSaetze(text, true).length} Sätze`);
  return { neu: !!text };
}

/** Passt ein Satz zu den Tatsachen? Einmal behauptete das Modell einen Entwurf im Postfach, wo keiner lag (im Titel der Aufgabe stand
 * nur das Wort „Entwurf“), und erzählte vom Wetter, ohne es zu kennen. Solche Sätze spricht Alfred nicht. Geprüft wird die Ausgabe des
 * Modells gegen die Angaben, nicht Kims Wortwahl. */
export function satzPasst(satz: string, l: Pick<MorgenLage, "drei" | "wetter">): boolean {
  if (!l.drei.some((d) => d.entwurf && !d.erledigt) && /postfach|abschicken|abzuschicken|losschicken|\bin your drafts\b|\bdraft (?:reply|answer|response|email)\b|\bdraft (?:is|sits|waits|lies)\b|\bwaiting in your (?:in|mail)box\b|\bready to (?:send|go out)\b|\bsend (?:it|them) off\b/i.test(satz)) return false;
  if (!l.wetter && /\b(wetter|regen\w*|regnet|sonn\w*|schnee|schneit|bewölkt|draußen|kalt|kälte|warm|frost|glätte|nebel\w*|gewitter|weather|rain\w*|sun|sunny|sunshine|snow\w*|cloud\w*|overcast|outside|cold|frost\w*|ice|icy|slippery|fog\w*|thunderstorms?|umbrella)\b/i.test(satz)) return false;
  return true;
}

/** Nur die Sätze, die zu den Tatsachen passen. */
export const bereinigt = (text: string, l: Pick<MorgenLage, "drei" | "wetter">) => ganzeSaetze(text, true).filter((s) => satzPasst(s, l)).join(" ");

/** Reicht die Sätze aus dem Feld "antwort" weiter, sobald sie fertig geschrieben sind und zu den Tatsachen passen (`passt`). Anders
 * als bei einer Auskunft wird sonst nichts zurückgehalten: Das Morgengespräch darf erzählen, was Alfred getan hat. */
export function satzStrom(fertig: (satz: string) => void, passt: (satz: string) => boolean = () => true): (json: string) => void {
  let gesagt = 0;
  return (json) => {
    const f = feldBisher(json, "antwort");
    if (!f) return;
    const saetze = ganzeSaetze(f.text, f.zu, gesagt === 0);
    while (gesagt < saetze.length) { const s = saetze[gesagt++]; if (passt(s)) fertig(s); }
  };
}
