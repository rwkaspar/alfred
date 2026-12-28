// Quellen aus der Konfiguration abarbeiten. Es gibt zwei Arten:
//   eingang: Liste holen (liste), Unbekanntes einzeln lesen (lesen), als Eintrag speichern
//   termine: Termine eines Tages live abfragen
// Welcher MCP-Server dahinter steckt und wie seine Felder heißen, steht nur in der Konfiguration.
import { TZ, db, heute, log, merkerLesen, merkerSetzen, plusTage, uhrzeit, spr, wochentagName } from "./grundlagen.ts";
import { eintragSpeichern } from "./einlesen.ts";
import { amPfad, aufrufen, behalten, einmal, eintraegeAus, einsetzen, jeWerte, konfig, mitZusatz, ohneLeere, quelleBereit, type Aufruf, type Quelle } from "./mcp.ts";
import { saeubern } from "./text.ts";
import { aenderungSatz, festhalten } from "./geschehen.ts";

export const eingangsQuellen = () => konfig().quellen.map(mitZusatz).filter((q) => q.art === "eingang");
const terminQuellen = () => konfig().quellen.map(mitZusatz).filter((q) => q.art === "termine" && quelleBereit(q));

/** Wer einen Eintrag sehen darf: Liste aus der Quelle, sonst die feste Angabe der Quelle, sonst alle (undefined). */
export function rechte(q: Pick<Quelle, "felder" | "sichtbar_fuer">, wert: unknown): string[] | undefined {
  if (Array.isArray(wert)) return wert.map(String).map((w) => w.trim()).filter(Boolean);
  if (typeof wert === "string" && wert.trim()) return wert.split(",").map((w) => w.trim()).filter(Boolean);
  // Soll die Quelle das Recht je Eintrag liefern und tut es hier nicht, sieht den Eintrag lieber niemand als alle
  if (q.felder.sichtbar_fuer) return q.sichtbar_fuer ?? [];
  return q.sichtbar_fuer;
}

/** Alle Seiten einer Liste holen (höchstens 25 Seiten). */
async function liste(q: Quelle, a: Aufruf, werte: Record<string, unknown>, zusatz: Record<string, unknown> = {}): Promise<any[]> {
  const aus: any[] = [];
  let args: Record<string, unknown> = ohneLeere({ ...einsetzen(a.args ?? {}, werte), ...einsetzen(zusatz, werte) });
  for (let seite = 0; seite < 25; seite++) {
    const r = await aufrufen(q.server, a.tool, args);
    const teil = eintraegeAus(r, a.eintraege);
    // Beim Abgleich darf eine unlesbare Antwort nicht wie eine leere Liste aussehen: Sonst gälte alles als erledigt
    if (q.abgleich && !Array.isArray(teil)) throw new Error(spr`${q.name}: Die Antwort ist keine Liste.`);
    if (!Array.isArray(teil) || !teil.length) break;
    // Erst nach der Prüfung auf eine leere Seite weglassen: Eine Seite nur aus eigenen Mails heißt nicht, dass nichts mehr kommt
    aus.push(...teil.filter((e) => behalten(e, a.weglassen)));
    const weiter = a.blaettern ? amPfad(r, a.blaettern.naechste) : undefined;
    if (!a.blaettern || weiter === undefined || weiter === null) break;
    args = { ...args, [a.blaettern.arg]: a.blaettern.zaehlen ? seite + 2 : weiter };
  }
  return aus;
}

const alsDatum = (wert: unknown): Date | undefined => {
  const d = new Date(String(wert ?? ""));
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** Was bei Alfred aus dieser Quelle noch offen ist, dort aber nicht mehr in der Liste steht, ist erledigt.
 * Was noch gar nicht ausgewertet wurde, geht dann auch nicht mehr zur KI. */
async function abgleichen(quelle: string, offenDort: string[]): Promise<number> {
  await db.query(
    "UPDATE eintrag SET vorfilter = 'erledigt' WHERE quelle = $1 AND ausgewertet IS NULL AND vorfilter IS NULL AND NOT (quelle_id = ANY($2::text[]))",
    [quelle, offenDort]);
  const r = await db.query(
    `UPDATE aufgabe a SET stand = 'erledigt', erledigt_am = now(), geaendert = now() FROM eintrag e
      WHERE e.id = a.eintrag_id AND e.quelle = $1 AND a.stand = 'offen' AND NOT (e.quelle_id = ANY($2::text[])) RETURNING a.id, a.titel`, [quelle, offenDort]);
  // Gleichlauf (geschehen.ts): dort abgehakt, also wissen es auch Sprachgerät, Telegram und Brett
  for (const z of r.rows) await festhalten("google", aenderungSatz("erledigt", z.titel), z.id);
  // Dort abgehakt: Steht dieselbe Sache noch an anderer Stelle offen, hakt Alfred sie mit ab (zwilling.ts). Erst zur Laufzeit
  // geladen, weil tagesplan.ts selbst von hier liest
  if (r.rows.length) {
    const { zwillingeAbhaken } = await import("./tagesplan.ts");
    void (async () => { for (const z of r.rows) await zwillingeAbhaken(z.id); })();   // nacheinander: Jede fragt das Modell
  }
  return r.rowCount ?? 0;
}

/** Rückweg: Was Kim bei Alfred abhakt (oder wieder öffnet), meldet Alfred dorthin zurück, wo es herkommt.
 * Gilt nur für Quellen mit `erledigen` bzw. `oeffnen` (Aufgabenlisten). Klappt es gerade nicht, holt es der nächste
 * Einlese-Lauf nach (siehe rueckwegNachholen). Der Haken bei Alfred hängt davon nicht ab. */
export async function zurueckmelden(aufgabeId: number, was: "erledigen" | "oeffnen"): Promise<boolean> {
  try {
    const e = (await db.query(
      "SELECT e.quelle, e.quelle_id, e.aus_liste FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id WHERE a.id = $1", [aufgabeId])).rows[0];
    const q = e && eingangsQuellen().find((x) => x.name === e.quelle);
    const a = q?.[was];
    if (!q || !a || !quelleBereit(q)) return false;
    // eine eigene Verbindung: Ein Lauf, der gerade liest, wird davon nicht gestört
    await einmal(q.server, (ruf) => ruf(a.tool, ohneLeere(einsetzen(a.args ?? {}, { id: e.quelle_id, je: e.aus_liste ?? "" }))));
    log(`${q.name}: ${was === "erledigen" ? "dort abgehakt" : "dort wieder geöffnet"} (Aufgabe ${aufgabeId})`);
    return true;
  } catch (f) {
    log(`Rückweg für Aufgabe ${aufgabeId} (${was}):`, (f as Error).message);
    return false;
  }
}

/** Beim Einlesen einer Aufgabenliste: Was dort noch offen ist, bei Alfred aber schon abgehakt, gleicht Alfred aus.
 * Es gilt die spätere Änderung: Wurde die Aufgabe dort nach Alfreds Haken noch einmal angefasst (wieder geöffnet),
 * ist sie auch bei Alfred wieder offen. Sonst hakt Alfred sie jetzt dort ab (der Rückweg hatte vorher nicht geklappt). */
async function rueckwegNachholen(q: Quelle, offenDort: Map<string, { je?: string; e: unknown }>) {
  const zahlen = { dort_abgehakt: 0, wieder_offen: 0 };
  if (!q.erledigen || !offenDort.size) return zahlen;
  const fertig = (await db.query(
    `SELECT a.id, e.quelle_id, a.erledigt_am FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id
      WHERE e.quelle = $1 AND a.stand = 'erledigt' AND e.quelle_id = ANY($2::text[])
        AND NOT EXISTS (SELECT 1 FROM aufgabe o WHERE o.eintrag_id = e.id AND o.stand = 'offen')
      ORDER BY a.erledigt_am LIMIT 20`, [q.name, [...offenDort.keys()]])).rows as { id: number; quelle_id: string; erledigt_am: Date | null }[];
  for (const f of fertig) {
    const dort = offenDort.get(f.quelle_id)!;
    const geaendert = q.felder.datum ? alsDatum(amPfad(dort.e, q.felder.datum)) : undefined;
    if (geaendert && f.erledigt_am && geaendert.getTime() > f.erledigt_am.getTime() + 60_000) {
      const t = await db.query("UPDATE aufgabe SET stand = 'offen', erledigt_am = NULL, geaendert = now() WHERE id = $1 RETURNING titel", [f.id]);
      if (t.rowCount) await festhalten("google", aenderungSatz("zurueck", t.rows[0].titel), f.id);
      zahlen.wieder_offen++;
      continue;
    }
    try {
      await aufrufen(q.server, q.erledigen.tool, ohneLeere(einsetzen(q.erledigen.args ?? {}, { id: f.quelle_id, je: dort.je ?? "" })));
      zahlen.dort_abgehakt++;
    } catch (e) { log(`${q.name}: ${f.quelle_id} dort abhaken:`, (e as Error).message); }
  }
  return zahlen;
}

/** Steht der Absender nur als Adresse da und liefert die Quelle die Namen dazu (felder.namen, Liste mit displayName und
 * emailAddress wie bei Googles Gmail-MCP), wird daraus „Name <adresse>“: So steht auf dem Brett „Mail von Erika“, nicht die Adresse. */
/** Das Datum einer Aufgabenliste für das Modell. Nicht „Fällig am …“: Google Tasks hat nur ein Datum, und ein eigenes Vorhaben, auf einen
 * Tag gelegt, würde so zur Frist. Den Wochentag rechnet der Code, das Modell rechnet Daten unzuverlässig, und ein Samstag sagt oft schon,
 * dass es ein vorgenommener
 * Tag ist. */
export function listenDatum(faellig: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(faellig) || Number.isNaN(Date.parse(faellig))) return "";
  const tag = wochentagName(new Date(`${faellig}T12:00:00Z`).getUTCDay());
  return `Datum in der Liste: ${faellig} (${tag}). Die Liste sagt nicht, ob das eine Frist ist oder der Tag, an dem es dran sein soll.`;
}

export function mitName(absender: string, namen: unknown): string {
  if (!Array.isArray(namen) || !/^[^\s<>@]+@[^\s<>@]+$/.test(absender)) return absender;
  const name = String(namen.find((n) => String(n?.emailAddress ?? "").toLowerCase() === absender.toLowerCase())?.displayName ?? "").replace(/[<>"]/g, "").trim();
  return name && name.toLowerCase() !== absender.toLowerCase() ? `${name} <${absender}>` : absender;
}

/** Eine Eingangs-Quelle einlesen: nur was Alfred noch nicht kennt, wird einzeln geholt. */
export async function quelleEinlesen(q: Quelle) {
  const zahlen: { gefunden: number; neu: number; ausgefiltert: number; alt: number; fehler: number; erledigt?: number; dort_abgehakt?: number; wieder_offen?: number; erster_fehler?: string } =
    { gefunden: 0, neu: 0, ausgefiltert: 0, alt: 0, fehler: 0 };
  const idFeld = q.liste.id ?? "id";
  const kennt = new Set<string>((await db.query("SELECT quelle_id FROM eintrag WHERE quelle = $1", [q.name])).rows.map((r) => r.quelle_id));
  // Der Erstlauf reicht weit zurück. Erst wenn er einmal ganz durch ist, reichen zwei Tage Überlappung:
  // Wird er unterbrochen (Neustart), macht der nächste Lauf dort weiter und lässt die älteren Einträge nicht aus.
  const tag = heute();
  const merker = `erstlauf:${q.name}`;
  const erstlaufDurch = !!(await merkerLesen(merker));
  const werte = { heute: tag, seit: plusTage(tag, -(erstlaufDurch ? 2 : q.erstlauf_tage ?? 30)) };
  // Mit Fehlern gilt der Erstlauf nicht als durch: Sonst fielen die Einträge, die nicht geklappt haben, für immer aus dem Zeitfenster.
  const durch = async () => { if (!erstlaufDurch && zahlen.fehler === 0) await merkerSetzen(merker, { durch: tag }); return zahlen; };

  // Mehrere Listen einer Quelle (liste.je) nacheinander. Fällt eine aus, bricht der Lauf ab: Halbe Listen gleicht Alfred nicht ab
  const alle: any[] = [];
  const dort = new Map<string, { je?: string; e: unknown }>();   // je Eintrag: aus welcher Liste er kommt
  const einzeln = jeWerte(q.liste);
  if (!einzeln.length) throw new Error(spr`${q.name}: Es ist keine Liste ausgewählt.`);
  for (const je of einzeln) {
    for (const e of await liste(q, q.liste, je === undefined ? werte : { ...werte, je })) {
      alle.push(e);
      dort.set(String(amPfad(e, idFeld)), { je, e });
    }
  }
  zahlen.gefunden = alle.length;
  if (q.abgleich) zahlen.erledigt = await abgleichen(q.name, alle.map((e) => String(amPfad(e, idFeld))));
  if (q.erledigen) Object.assign(zahlen, await rueckwegNachholen(q, dort));
  const neue = alle.filter((e) => !kennt.has(String(amPfad(e, idFeld))));
  if (!neue.length) return durch();

  const filter = new Map<string, string>();
  for (const [name, zusatz] of Object.entries(q.ausfiltern ?? {})) {
    // Ein Filter ohne Inhalt würde alles treffen: dann gibt es ihn bei diesem Anbieter nicht
    if (!Object.keys(ohneLeere(einsetzen(zusatz, werte))).length) continue;
    for (const e of await liste(q, q.liste, werte, zusatz)) filter.set(String(amPfad(e, idFeld)), name);
  }
  const grenzeAlt = Date.now() - (q.auswerten_tage ?? 14) * 86_400_000;

  for (const kurz of neue) {
    const id = amPfad(kurz, idFeld);
    try {
      const vorfilter = filter.get(String(id)) ?? null;
      // Ausgefiltertes (Werbung) nicht einzeln holen: Betreff und Absender aus der Liste reichen
      const voll = q.lesen && !vorfilter ? { ...kurz, ...(await aufrufen(q.server, q.lesen.tool, einsetzen(q.lesen.args ?? {}, { ...kurz, id }))) } : kurz;
      const feld = (name: string) => (q.felder[name] ? amPfad(voll, q.felder[name]) : undefined);
      const datum = alsDatum(feld("datum")) ?? new Date();
      // Hat die Quelle ein eigenes Feld für ein Datum (Aufgabenlisten), steht es für die KI mit im Text (listenDatum)
      const faellig = String(feld("faellig") ?? "").slice(0, 10);
      const zuAlt = datum.getTime() < grenzeAlt;
      await eintragSpeichern({
        quelle: q.name, quelle_id: String(id),
        titel: String(feld("titel") ?? spr`(ohne Titel)`), absender: mitName(String(feld("absender") ?? ""), feld("namen")),
        datum, text: [saeubern(String(feld("text") ?? "")), listenDatum(faellig)].filter(Boolean).join("\n"),
        // Der Link zum Original: ein Feld der Quelle (felder.link) oder ein Muster (link) mit {feld}
        link: (/^https:\/\//.test(String(feld("link") ?? "")) ? String(feld("link")) : "")
          || (q.link && einsetzen(q.link, Object.fromEntries(Object.entries(voll).map(([k, v]) => [k, encodeURIComponent(String(v))])))) || null,
        vorfilter: vorfilter ?? (zuAlt ? "alt" : null),
        sichtbar_fuer: rechte(q, feld("sichtbar_fuer")),
        aus_liste: dort.get(String(id))?.je ?? null,
      });
      if (vorfilter) zahlen.ausgefiltert++; else if (zuAlt) zahlen.alt++; else zahlen.neu++;
    } catch (e) {
      zahlen.fehler++;
      // Der Grund des ersten Fehlers bleibt im Protokoll des Laufs stehen, auch wenn das Log des Containers längst weg ist
      zahlen.erster_fehler ??= (e as Error).message.slice(0, 200);
      log(`${q.name} ${id}:`, (e as Error).message);
      if (zahlen.fehler >= 5 && zahlen.neu + zahlen.alt + zahlen.ausgefiltert === 0) throw new Error("fünf Fehler am Stück, Abbruch: " + (e as Error).message);
    }
  }
  return durch();
}

/** Der Tag (JJJJ-MM-TT) eines Zeitpunkts in Berlin */
const berlinerTag = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(d);

/** Eine Zeile für Nachricht, Brett und Gespräch. `titel` und `ort` (wenn die Quelle ihn liefert, `felder.ort`) stehen einzeln
 * dabei: Die Vorarbeit sucht damit frühere Termine derselben Art (wo Kim zuletzt beim Friseur war). */
/** Sagt eine Terminzeile nur, dass ein Kalender gerade nicht zu lesen war? */
export const istAusfall = (zeile: string) => /(gerade nicht erreichbar|can't be reached right now)\)$/.test(zeile);
/** `ausfall`: Diese Zeile sagt nur, dass ein Kalender gerade nicht erreichbar war. `beginn`: Anfang mit Uhrzeit (nicht bei Ganztägigem).
 * Dazu, was verabredet.ts braucht: `link` (eine Videokonferenz hängt daran), `mit` (Organisator und Gäste), `text` (der
 * Anfang der Beschreibung). */
export type Terminzeile = { tag: string; zeile: string; titel?: string; ort?: string; ausfall?: true; beginn?: string; ende?: string;
  link?: true; mit?: string; text?: string };

/** Ein Name aus einer Mailadresse, wenn sonst keiner bekannt ist: "erika.mustermann@firma.de" wird "Erika Mustermann".
 * Ist vorne nur ein Kürzel ("ep@firma.de"), bleibt es die Adresse: Daraus einen Namen zu machen, wäre geraten. */
export function nameAusAdresse(adresse: string): string {
  const vorne = adresse.split("@")[0] ?? "";
  const teile = vorne.split(/[._+-]+/).map((w) => w.replace(/\d+/g, "")).filter(Boolean);
  if (teile.length === 1 && teile[0].length <= 3) return adresse.toLowerCase();
  return teile.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

/** Namen zu Adressen aus den Absendern von Kims Mails ("Erika Mustermann <em@firma.de>"). Gilt eine Stunde. */
let adressbuch: { um: number; namen: Map<string, string> } | null = null;
export async function namenAusMails(): Promise<Map<string, string>> {
  if (adressbuch && Date.now() - adressbuch.um < 3_600_000) return adressbuch.namen;
  try {
    const r = await db.query(`SELECT DISTINCT ON (adresse) adresse, name FROM (
        SELECT lower(substring(absender from '<([^<>]+@[^<>]+)>')) AS adresse, trim(both ' "' from split_part(absender, '<', 1)) AS name, datum
        FROM eintrag WHERE absender ~ '^[^<]{3,}<[^<>]+@[^<>]+>') x WHERE name <> '' ORDER BY adresse, datum DESC`);
    adressbuch = { um: Date.now(), namen: new Map(r.rows.map((z) => [z.adresse as string, z.name as string])) };
  } catch (e) { log("Namen aus Mails:", (e as Error).message); adressbuch = { um: Date.now(), namen: new Map() }; }
  return adressbuch.namen;
}

/** Mit wem ein Termin ist (Organisator und Gäste, ohne Kim selbst und ohne Räume), damit „mein Termin mit Erika“ ihn findet,
 * auch wenn der Name nicht im Titel steht. Höchstens vier Namen. */
export function gaesteText(gaeste: unknown, organisator: unknown, kalender = "", bekannt: Map<string, string> = new Map()): string {
  type Person = { email?: string; displayName?: string; self?: boolean; resource?: boolean };
  const liste = (Array.isArray(gaeste) ? gaeste : []) as Person[];
  const ich = new Set([kalender.toLowerCase(), ...liste.filter((g) => g.self).map((g) => (g.email ?? "").toLowerCase())].filter(Boolean));
  const alle = [...(organisator && typeof organisator === "object" ? [organisator as Person] : []), ...liste]
    .filter((g) => !g.self && !g.resource && !ich.has((g.email ?? "").toLowerCase()) && !/resource\.calendar\.google\.com$/i.test(g.email ?? ""));
  const namen = [...new Set(alle.map((g) => (g.displayName ?? "").trim() || bekannt.get((g.email ?? "").toLowerCase()) || nameAusAdresse(g.email ?? "")).filter(Boolean))];
  return namen.length ? spr` (mit ${namen.slice(0, 4).join(", ")}${namen.length > 4 ? spr` und ${namen.length - 4} weiteren` : ""})` : "";
}

/** Steht Kim selbst unter den Gästen und hat abgesagt? */
export const abgelehnt = (gaeste: unknown): boolean =>
  Array.isArray(gaeste) && gaeste.some((g: { self?: boolean; responseStatus?: string }) => !!g?.self && g.responseStatus === "declined");

/** Termine von `tag` an für `tage` Tage aus allen Termin-Quellen, je Termin sein Tag und die fertige Zeile ("18:00 Training",
 * "ganztägig Urlaub"). Sortiert nach Tag, Ganztägiges zuerst. null = es ist keine Termin-Quelle eingerichtet. */
export async function termineVon(tag: string, tage = 1): Promise<Terminzeile[] | null> {
  const quellen = terminQuellen();
  if (!quellen.length) return null;
  const letzter = plusTage(tag, tage - 1);
  const bekannt = await namenAusMails();
  const alle: { tag: string; ganztags: boolean; beginn: string; ende?: string; titel: string; roh: string; ort: string; ausfall?: true; dazu?: Partial<Terminzeile> }[] = [];
  for (const q of quellen) {
    // Mehrere Kalender einer Quelle einzeln fragen: Fällt einer aus, stehen die anderen trotzdem in der Nachricht
    const einzeln = jeWerte(q.liste);
    let ausfall = 0;
    for (const je of einzeln) {
      try {
        const werte = { heute: tag, von: `${tag}T00:00:00`, bis: `${letzter}T23:59:59`, ...(je === undefined ? {} : { je }) };
        for (const e of await liste(q, q.liste, werte)) {
          const beginn = String(amPfad(e, q.felder.beginn ?? "start") ?? "");
          const ganztags = /^\d{4}-\d{2}-\d{2}$/.test(beginn);
          // Ganztägiges zählt nach dem Datum, nicht nach der Uhr: Der Feiertag von gestern gehört nicht zu heute (das Ende ist der Tag danach)
          const ende = q.felder.ende ? String(amPfad(e, q.felder.ende) ?? "") : "";
          if (ganztags && (beginn > letzter || (/^\d{4}-\d{2}-\d{2}$/.test(ende) && ende <= tag))) continue;
          const am = ganztags ? (beginn < tag ? tag : beginn) : berlinerTag(alsDatum(beginn) ?? new Date());
          if (am < tag || am > letzter) continue;
          // Hat Kim die Einladung abgelehnt, ist es keiner seiner Termine (Sonst erinnerte Alfred an ein abgesagtes Gespräch)
          if (q.felder.gaeste && abgelehnt(amPfad(e, q.felder.gaeste))) continue;
          const mit = q.felder.gaeste || q.felder.organisator
            ? gaesteText(q.felder.gaeste ? amPfad(e, q.felder.gaeste) : [], q.felder.organisator ? amPfad(e, q.felder.organisator) : null, je ?? "", bekannt) : "";
          const roh = String(amPfad(e, q.felder.titel ?? "summary") ?? "(ohne Titel)");
          const ort = q.felder.ort ? String(amPfad(e, q.felder.ort) ?? "").replace(/\s+/g, " ").trim().slice(0, 160) : "";
          // Ohne eigene Angabe gelten die Namen, die Google benutzt: So muss niemand seine Konfiguration anpassen
          const text = ganztags ? "" : saeubern(String(amPfad(e, q.felder.text ?? "description") ?? "")).slice(0, 500);
          alle.push({ tag: am, ganztags, beginn, ...(ende ? { ende } : {}), titel: roh + mit, roh, ort, ...(ganztags ? {} : { dazu: {
            ...(amPfad(e, q.felder.video ?? "hangoutLink|conferenceData") || /:\/\//.test(ort) ? { link: true as const } : {}),
            ...(mit ? { mit: mit.replace(/^ \(mit |\)$/g, "") } : {}), ...(text ? { text } : {}) } }) });
        }
      } catch (e) {
        ausfall++;
        log(`Termine ${q.name}${je === undefined ? "" : ` (${je})`}:`, (e as Error).message);
      }
    }
    if (ausfall) alle.push({ tag, ganztags: true, beginn: "", roh: "", ort: "", ausfall: true, titel: ausfall === einzeln.length ? spr`(${q.name} gerade nicht erreichbar)` : spr`(${ausfall} von ${einzeln.length} Kalendern gerade nicht erreichbar)` });
  }
  const zeilen = alle
    .sort((a, b) => a.tag.localeCompare(b.tag) || Number(b.ganztags) - Number(a.ganztags) || a.beginn.localeCompare(b.beginn))
    .map((t) => ({ tag: t.tag, zeile: `${t.ganztags ? (t.beginn ? spr`ganztägig` : "") : uhrzeit(alsDatum(t.beginn) ?? new Date())} ${t.titel}`.trim(),
      ...(t.roh ? { titel: t.roh } : {}), ...(t.ort ? { ort: t.ort } : {}), ...(t.ausfall ? { ausfall: true as const } : {}),
      ...(!t.ganztags && t.beginn ? { beginn: t.beginn, ...(t.ende ? { ende: t.ende } : {}), ...t.dazu } : {}) }));
  // Derselbe Termin in zwei Kalendern steht nur einmal da
  const gesehen = new Set<string>();
  return mitUeberschneidungen(zeilen.filter((z) => !gesehen.has(z.tag + z.zeile) && !!gesehen.add(z.tag + z.zeile)));
}

type MitZeit = { beginn?: string; ende?: string; ausfall?: true; titel?: string };
/** Termine mit Uhrzeit, die sich zeitlich überschneiden, als Paare nach dem Beginn. Abgesagtes und
 * Ganztägiges zählt nicht. Endet einer, wenn der andere beginnt, ist das keine Überschneidung. Derselbe Termin aus zwei Kalendern
 * (gleicher Titel, gleiche Zeit, nur andere Gäste) ist keine. */
export function ueberschneidungen<T extends MitZeit>(termine: T[]): [T, T][] {
  const mit = termine.filter((t) => t.beginn && t.ende && !t.ausfall)
    .map((t) => ({ t, von: alsDatum(t.beginn)?.getTime() ?? NaN, bis: alsDatum(t.ende)?.getTime() ?? NaN }))
    .filter((x) => Number.isFinite(x.von) && x.bis > x.von)
    .sort((a, b) => a.von - b.von);
  const paare: [T, T][] = [];
  for (let i = 0; i < mit.length; i++) {
    for (let j = i + 1; j < mit.length && mit[j].von < mit[i].bis; j++) {
      const a = mit[i], b = mit[j];
      if (a.von === b.von && a.bis === b.bis && (a.t.titel ?? "") === (b.t.titel ?? "")) continue;
      paare.push([a.t, b.t]);
    }
  }
  return paare;
}

/** Jede Zeile, die sich mit einer anderen überschneidet, sagt es selbst: „14:00 Zahnarzt (überschneidet sich mit 14:30 Elternabend)“.
 * So sehen es das Brett, die Morgennachricht, das Morgengespräch und jede Antwort, ohne dass das Modell Uhrzeiten vergleichen muss
 * (darin ist es unzuverlässig). */
export function mitUeberschneidungen<T extends MitZeit & { zeile: string }>(zeilen: T[]): T[] {
  const mitWem = new Map<T, T[]>();
  for (const [a, b] of ueberschneidungen(zeilen)) {
    mitWem.set(a, [...(mitWem.get(a) ?? []), b]);
    mitWem.set(b, [...(mitWem.get(b) ?? []), a]);
  }
  return zeilen.map((z) => {
    const andere = mitWem.get(z);
    if (!andere) return z;
    const namen = andere.slice(0, 2).map((o) => `${uhrzeit(alsDatum(o.beginn) ?? new Date())} ${o.titel ?? spr`einem anderen Termin`}`);
    const mehr = andere.length > 2 ? spr` und ${andere.length - 2} weiteren` : "";
    return { ...z, zeile: spr`${z.zeile} (überschneidet sich mit ${namen.join(spr` und `)}${mehr})` };
  });
}

/** Termine eines Tages aus allen Termin-Quellen als fertige Zeilen. null = es ist keine Termin-Quelle eingerichtet. */
export async function termineAm(tag: string): Promise<string[] | null> {
  return (await termineVon(tag, 1))?.map((z) => z.zeile) ?? null;
}
