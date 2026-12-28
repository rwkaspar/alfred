// Alle Aufgaben auf einer Seite, zum Prüfen und Ändern, am PC und am Handy. Die Seite ist /aufgaben, an Alfreds Tür und an der Brett-Tür.
// Was Kim hier ändert, merkt sich Alfred als Korrektur, wie bei einem Haken in Telegram: Was er aus der Ablage zurückholt, gilt beim
// Einsortieren künftig als Beispiel für „war wichtig“, was er streicht, als „war unwichtig“. Ändert er Wichtigkeit oder Vorlauf, ist das
// ein Beispiel fürs Schätzen.
import { TZ, datumKurz, db, env, heute, merkerLesen, nutzerName, tageZwischen, spr } from "./grundlagen.ts";
import { anfangen, dringlichkeit, feld, punkte, stufe, vorlauf, VORLAEUFE, zurWahl, type Kandidat } from "./rangfolge.ts";
import { aufgabeAendern, dauerText, faelligText, hakenZurueck, wiederHeute } from "./tagesplan.ts";
import { pruefsumme } from "./text.ts";
import { Hinweis } from "./einrichten.ts";
import { uhrzeitAus, zumDatum } from "./auswerten.ts";
import { spiegelnBald } from "./spiegel.ts";
import { dringendNachVorn } from "./fokus.ts";
import { aufZuruf } from "./vorarbeit.ts";
import { EIGENE_QUELLEN, WIEDERHOLUNGEN, type Wiederholung } from "./wiederholung.ts";

type Zeile = Kandidat & {
  warum: string; dauer_min: number | null; stand: string; erledigt_am: string | null; geaendert: string; modell: string | null;
  quelle: string | null; absender: string | null; betreff: string | null; link: string | null; wiederholung: string | null;
  um: string | null; nachhaken: boolean; vorher_min: number; dazu?: { titel: string; was: string; link: string | null }[] | null;
};
const SPALTEN = `a.id, a.art, a.titel, a.faellig, a.wichtig, a.wichtigkeit, a.dringend, a.vorlauf_tage, a.am_tag, a.vorziehbar, a.fuer, a.warum, a.naechster_schritt, a.dauer_min, a.stand, a.modell, a.wiederholung,
  to_char(a.um, 'HH24:MI') AS um, a.nachhaken, a.vorher_min, a.verschoben_auf, a.verschoben, (a.erstellt AT TIME ZONE '${TZ}')::date AS erstellt,
  (a.erledigt_am AT TIME ZONE '${TZ}')::date AS erledigt_am, (a.geaendert AT TIME ZONE '${TZ}')::date AS geaendert,
  e.quelle, e.absender, e.titel AS betreff, e.link,
  (SELECT json_agg(json_build_object('titel', left(x.titel, 90), 'was', v.was, 'link', x.link) ORDER BY x.datum DESC) FROM verbindung v JOIN eintrag x ON x.id = CASE WHEN v.a = e.id THEN v.b ELSE v.a END
    WHERE (v.a = e.id OR v.b = e.id) AND x.sichtbar_fuer && '{alle}') AS dazu
  FROM aufgabe a LEFT JOIN eintrag e ON e.id = a.eintrag_id`;

const ABGELEGT = 150, ERLEDIGT = 100, GESTRICHEN = 60;   // so viele zeigt die Seite je Stapel, die neuesten zuerst

/** Woher eine Aufgabe stammt, in einem Wort. */
export function herkunft(quelle: string | null): string {
  if (!quelle) return "";
  if (quelle === "notiz" || quelle === "telegram") return spr`von dir`;
  if (quelle === "aufgaben") return spr`aus deiner Liste`;
  if (/mail|imap|gmail/i.test(quelle)) return spr`Mail`;
  if (/paperless|dokument/i.test(quelle)) return spr`Dokument`;
  if (/kalender|caldav/i.test(quelle)) return spr`Kalender`;
  return quelle;
}

/** Ein Datum aus der Seite: leer = keins, sonst JJJJ-MM-TT, das es wirklich gibt. */
export function datumAusSeite(roh: unknown): string | null {
  if (roh === null || roh === undefined || roh === "") return null;
  const t = String(roh);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Hinweis(spr`Das Datum verstehe ich nicht.`);
  const d = new Date(`${t}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw new Hinweis(spr`Dieses Datum gibt es nicht.`);
  return t;
}

/** Ein Titel aus der Seite: ohne Zeilenumbrüche, nicht leer, höchstens 200 Zeichen. */
export function titelAusSeite(roh: unknown): string {
  const t = String(roh ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!t) throw new Hinweis(spr`Da steht noch nichts.`);
  return t;
}

/** Eine Stufe der Wichtigkeit aus der Seite: 1, 2 oder 3. */
export function wichtigkeitAusSeite(roh: unknown): number {
  const n = Number(roh);
  if (![1, 2, 3].includes(n)) throw new Hinweis(spr`Diese Stufe kenne ich nicht.`);
  return n;
}

/** Wie das Datum gemeint ist, in der Reihenfolge der Seite: Frist, geplanter Tag, frühester Tag. */
const ZUM_DATUM = ["bis", "am", "erst"];
export function zumDatumAusSeite(roh: unknown): string {
  const w = typeof roh === "number" || (typeof roh === "string" && roh.trim()) ? ZUM_DATUM[Number(roh)] : undefined;
  if (!w) throw new Hinweis(spr`So kann ich das Datum nicht verstehen.`);
  return w;
}

/** Wie oft sich eine Aufgabe wiederholt, in der Reihenfolge der Seite: 0 = nie, dann WIEDERHOLUNGEN (wiederholung.ts). */
export function wiederholungAusSeite(roh: unknown): Wiederholung | null {
  const n = Number(roh);
  if (!Number.isInteger(n) || n < 0 || n > WIEDERHOLUNGEN.length) throw new Hinweis(spr`So oft kann ich nichts wiederholen.`);
  return n === 0 ? null : WIEDERHOLUNGEN[n - 1];
}
/** Eine Uhrzeit von der Seite (Feld „Uhrzeit“): "" nimmt sie weg. */
export function umAusSeite(roh: unknown): string | null {
  if (roh === null || String(roh).trim() === "") return null;
  const um = uhrzeitAus(roh);
  if (!um) throw new Hinweis(spr`Diese Uhrzeit verstehe ich nicht.`);
  return um;
}

/** Ob sich eine Aufgabe wiederholen darf: nur was von Kim selbst kommt. Was aus einer Liste stammt (Google Tasks, Haushalt), hat
 * dort seine eigene Wiederholung, und eine Mail kommt beim nächsten Mal von selbst wieder. */
export const darfWiederholen = (z: { quelle?: string | null; art: string; wiederholung?: string | null }) =>
  !!z.wiederholung || (EIGENE_QUELLEN.includes(z.quelle ?? "") && (z.art === "aufgabe" || z.art === "frist"));

/** Ein Vorlauf aus der Seite: eine der festen Stufen in Tagen. */
export function vorlaufAusSeite(roh: unknown): number {
  const n = Number(roh);
  if (!VORLAEUFE.includes(n)) throw new Hinweis(spr`Diesen Vorlauf kenne ich nicht.`);
  return n;
}

/** „1 Tag“, „3 Tage“, „1 Woche“, „2 Wochen“, „1 Monat“ */
export const vorlaufText = (tage: number): string =>
  tage >= 28 ? spr`${Math.round(tage / 30) || 1} Monat` : tage >= 7 && tage % 7 === 0 ? (tage === 7 ? "1 Woche" : spr`${tage / 7} Wochen`) : tage === 1 ? "1 Tag" : spr`${tage} Tage`;

/** Warum etwas eilt oder Zeit hat, in einem Satz für die Seite. */
export function dringText(k: Kandidat, tag: string): string {
  const d = dringlichkeit(k, tag);
  if (k.art === "termin") return d === 3 ? spr`Der Termin ist heute.` : "";
  if (!k.faellig) return k.dringend ? spr`Jemand wartet darauf.` : spr`Keine Frist.`;
  const tage = tageZwischen(tag, k.faellig), ab = anfangen(k)!, braucht = spr`braucht etwa ${vorlaufText(vorlauf(k))} Vorlauf`;
  // Ein Tag, an dem es dran ist, hat keinen Vorlauf (früher stand hier „braucht etwa 0 Tage Vorlauf“)
  if (k.am_tag) {
    if (tage <= 0) return tage === 0 ? spr`Heute dran.` : spr`Dran seit ${datumKurz(k.faellig)}`;
    return k.vorziehbar ? spr`Geplant für ${datumKurz(k.faellig)}, früher ginge auch.` : spr`Geht erst ab ${datumKurz(k.faellig)}`;
  }
  if (tage < 0) return spr`Überfällig seit ${datumKurz(k.faellig)}`;
  if (tage === 0) return spr`Heute fällig.`;
  if (ab <= tag) return spr`Jetzt dran: fällig ${datumKurz(k.faellig)}, ${braucht}.`;
  return spr`${d === 2 ? spr`Bald dran` : spr`Hat Zeit`}: anfangen ab ${datumKurz(ab)} (fällig ${datumKurz(k.faellig)}, ${braucht}).`;
}

/** Was die Seite zu einer Aufgabe zeigt. */
function fuerSeite(z: Zeile, tag: string, brett: Map<number, number>) {
  const spaeter = z.stand === "offen" && !zurWahl([z], tag).length;
  return {
    id: z.id, art: z.art, titel: z.titel, faellig: z.faellig, frist: faelligText(z.faellig, tag, z), wichtig: z.wichtig, dringend: z.dringend,
    // Wie das Datum gemeint ist (auswerten.ts): 0 = Frist, 1 = geplanter Tag, 2 = frühester Tag. Kim stellt es in der Liste um
    am: ZUM_DATUM.indexOf(zumDatum(z)), wichtigkeit: stufe(z), vorlauf: vorlauf(z), geschaetzt: z.vorlauf_tage !== null && z.vorlauf_tage !== undefined && z.vorlauf_tage > 0,
    dringlichkeit: z.stand === "offen" ? dringlichkeit(z, tag) : null, dring: z.stand === "offen" ? dringText(z, tag) : "",
    warum: z.warum, schritt: z.naechster_schritt, dauer: dauerText(z.dauer_min), stand: z.stand, erstellt: z.erstellt,
    erledigt_am: z.erledigt_am, geaendert: z.geaendert, verschoben_auf: z.verschoben_auf && z.verschoben_auf > tag ? z.verschoben_auf : null,
    feld: z.stand === "offen" && !spaeter ? feld(z, tag) : null, spaeter, brett: brett.get(z.id) ?? 0,
    herkunft: herkunft(z.quelle), absender: z.absender || "", betreff: z.betreff && z.betreff !== z.titel ? z.betreff : "",
    link: z.link && /^https?:\/\//.test(z.link) ? z.link : null,
    // Was dazugehört, mit dem Grund (verbinden.ts)
    dazu: (z.dazu ?? []).slice(0, 5).map((x) => ({ titel: x.titel, was: x.was, link: x.link && /^https?:\/\//.test(x.link) ? x.link : null })),
    // Wessen Sache, wenn nicht Kims (auswerten.ts): steht in der Liste, aber nicht auf dem Brett
    fuer: z.fuer || "",
    // Wie oft sie sich wiederholt (wiederholung.ts): 0 = nie, dann die Stufen der Seite. -1 = hier nicht einstellbar
    wiederholen: darfWiederholen(z) ? WIEDERHOLUNGEN.indexOf(z.wiederholung as Wiederholung) + 1 : -1,
    // Uhrzeit und ob Alfred nachfragt, bis sie abgehakt ist (zurzeit.ts)
    um: z.um ?? "", nachhaken: !!z.nachhaken,
    // Alfred hatte es schon auf der Liste und hat es danach aussortiert (Gegenprobe), oder er hielt es gleich für Ablage
    aussortiert: z.stand === "abgelegt" && ["aufgabe", "frist", "termin"].includes(z.art),
  };
}

/** Alle Aufgaben, nach Stapeln: offen (nach Rangfolge), abgelegt, erledigt, gestrichen. */
export async function alle() {
  const tag = heute();
  const blatt = await merkerLesen<{ tag: string; dinge: number[] }>("fokus");
  const brett = new Map((blatt?.dinge ?? []).map((id, i) => [id, i + 1]));
  const [offen, abgelegt, erledigt, gestrichen, zahlen] = await Promise.all([
    db.query(`SELECT ${SPALTEN} WHERE a.stand = 'offen'`),
    db.query(`SELECT ${SPALTEN} WHERE a.stand = 'abgelegt' ORDER BY a.erstellt DESC LIMIT ${ABGELEGT}`),
    db.query(`SELECT ${SPALTEN} WHERE a.stand = 'erledigt' ORDER BY a.erledigt_am DESC NULLS LAST, a.geaendert DESC LIMIT ${ERLEDIGT}`),
    db.query(`SELECT ${SPALTEN} WHERE a.stand = 'verworfen' ORDER BY a.geaendert DESC LIMIT ${GESTRICHEN}`),
    db.query("SELECT stand, count(*)::int AS n FROM aufgabe GROUP BY stand"),
  ]);
  // Vergangene Termine sind nicht mehr offen, auch wenn niemand sie abgehakt hat (wie auf dem Brett)
  const offenJetzt = (offen.rows as Zeile[]).filter((z) => !(z.art === "termin" && z.faellig && z.faellig < tag));
  const sortiert = offenJetzt.sort((a, b) => punkte(b, tag) - punkte(a, tag) || (a.faellig ?? "9999").localeCompare(b.faellig ?? "9999") || a.id - b.id);
  const n = Object.fromEntries(zahlen.rows.map((r) => [r.stand, r.n]));
  const aufSeite = (rows: Zeile[]) => rows.map((z) => fuerSeite(z, tag, brett));
  return {
    tag, offen: aufSeite(sortiert), abgelegt: aufSeite(abgelegt.rows), erledigt: aufSeite(erledigt.rows), gestrichen: aufSeite(gestrichen.rows),
    zahlen: { offen: offenJetzt.length, abgelegt: n.abgelegt ?? 0, erledigt: n.erledigt ?? 0, gestrichen: n.verworfen ?? 0 },
  };
}

async function zeile(id: number) {
  const z = (await db.query(`SELECT a.id, a.titel, a.stand, a.art, a.wichtig, a.wichtigkeit, a.dringend, a.vorlauf_tage, a.am_tag, a.vorziehbar, a.fuer, a.dauer_min, a.faellig, a.naechster_schritt,
      a.wiederholung, to_char(a.um, 'HH24:MI') AS um, a.nachhaken, e.quelle
    FROM aufgabe a LEFT JOIN eintrag e ON e.id = a.eintrag_id WHERE a.id = $1`, [id])).rows[0];
  if (!z) throw new Hinweis(spr`Diese Aufgabe gibt es nicht mehr.`);
  return z;
}
const idAusSeite = (roh: unknown) => {
  const id = Number(roh);
  if (!Number.isInteger(id) || id <= 0) throw new Hinweis(spr`Welche Aufgabe?`);
  return id;
};

/** Titel, Frist, Wichtigkeit (Stufe), Vorlauf, „jemand wartet“ und den nächsten Schritt ändern. Was nicht mitkommt, bleibt. */
export async function aendern(b: Record<string, unknown>) {
  const id = idAusSeite(b.id);
  const alt = await zeile(id);
  const altStufe = stufe(alt);
  // Ein altes „wichtig“ (Schalter) gilt als Stufe: an = mindestens mittel, aus = niedrig
  const wichtigkeit = b.wichtigkeit !== undefined ? wichtigkeitAusSeite(b.wichtigkeit)
    : b.wichtig !== undefined ? (b.wichtig === true ? Math.max(altStufe, 2) : 1) : altStufe;
  const neu = {
    titel: b.titel === undefined ? alt.titel : titelAusSeite(b.titel),
    faellig: b.faellig === undefined ? alt.faellig : datumAusSeite(b.faellig),
    wichtigkeit,
    vorlauf_tage: b.vorlauf_tage === undefined ? alt.vorlauf_tage : vorlaufAusSeite(b.vorlauf_tage),
    dringend: b.dringend === undefined ? alt.dringend : b.dringend === true,
    schritt: b.schritt === undefined ? alt.naechster_schritt : String(b.schritt ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
    zum_datum: b.zum_datum === undefined ? zumDatum(alt) : zumDatumAusSeite(b.zum_datum),
    wiederholung: b.wiederholung === undefined ? alt.wiederholung : wiederholungAusSeite(b.wiederholung),
    um: b.um === undefined ? (alt.um as string | null) : umAusSeite(b.um),
    nachhaken: b.nachhaken === undefined ? !!alt.nachhaken : b.nachhaken === true || Number(b.nachhaken) === 1,
  };
  if (neu.wiederholung && neu.wiederholung !== alt.wiederholung && !darfWiederholen(alt)) throw new Hinweis(spr`Diese Aufgabe kommt aus einer Liste oder Mail. Wiederholen stellst du dort ein.`);
  // Eine Reihe ohne Datum fängt heute an
  if (neu.wiederholung && !neu.faellig) neu.faellig = heute();
  // Eine Uhrzeit ohne Tag meint heute (wie in auswerten.ts)
  if (neu.um && !neu.faellig) neu.faellig = heute();
  const am_tag = neu.zum_datum !== "bis", vorziehbar = neu.zum_datum === "am";
  // Ein Tag, an dem es dran ist, ist keine Frist (wie in auswerten.ts). Wird es wieder eine Frist, bleibt die Art „aufgabe“: Die Zeilen
  // unterscheiden Frist und Tag an am_tag, „frist“ als Art sagt dann nichts mehr dazu
  const art = am_tag && alt.art === "frist" ? "aufgabe" : alt.art;
  await db.query(`UPDATE aufgabe SET titel = $2, faellig = $3, wichtigkeit = $4, vorlauf_tage = $5, dringend = $6, naechster_schritt = $7, am_tag = $8, art = $9,
       vorziehbar = $10, wiederholung = $11, um = $12, nachhaken = $13, geaendert = now() WHERE id = $1`,
    [id, neu.titel, neu.faellig, neu.wichtigkeit, neu.vorlauf_tage, neu.dringend, neu.schritt, am_tag, art, vorziehbar, neu.wiederholung, neu.um, neu.nachhaken]);
  // Was Kim an Stufe und Vorlauf ändert, ist ein Beispiel fürs Schätzen (wie „war wichtig“ in Telegram)
  if (neu.wichtigkeit !== altStufe) await stufeKorrigiert(id, "wichtigkeit", altStufe, neu.wichtigkeit);
  if (b.vorlauf_tage !== undefined && neu.vorlauf_tage !== vorlauf(alt)) await stufeKorrigiert(id, "vorlauf", vorlauf(alt), neu.vorlauf_tage);
  // Auch, wie das Datum gemeint ist: Was Kim jedes Jahr wieder in der Liste hat, ordnet Alfred dann gleich richtig ein
  if (b.zum_datum !== undefined && neu.zum_datum !== zumDatum(alt)) await stufeKorrigiert(id, "zum_datum", zumDatum(alt), neu.zum_datum);
  spiegelnBald();
  return alle();
}

/** Eine Korrektur an Stufe oder Vorlauf. Je Aufgabe zählt nur eine: Alfreds erste Schätzung gegen Kims letzten Wert.
 * Stellt Kim zurück, was Alfred geschätzt hatte, war es keine Korrektur. */
async function stufeKorrigiert(id: number, was: "wichtigkeit" | "vorlauf" | "zum_datum", alt: number | string, neu: number | string) {
  const k = (await db.query("SELECT id, vorher FROM korrektur WHERE aufgabe_id = $1 AND was = $2 ORDER BY id LIMIT 1", [id, was])).rows[0];
  const schaetzung = k ? (typeof alt === "number" ? Number(k.vorher?.alt) : String(k.vorher?.alt)) : alt;
  await db.query("DELETE FROM korrektur WHERE aufgabe_id = $1 AND was = $2", [id, was]);
  if (neu !== schaetzung) await db.query("INSERT INTO korrektur (aufgabe_id, was, kanal, vorher) VALUES ($1,$2,'liste',$3)", [id, was, JSON.stringify({ alt: schaetzung, neu })]);
}

async function korrektur(id: number, was: "wichtig", vorher: unknown) {
  await db.query("INSERT INTO korrektur (aufgabe_id, was, kanal, vorher) VALUES ($1,$2,'liste',$3)", [id, was, JSON.stringify(vorher)]);
}

export const WAS = ["erledigt", "offen", "morgen", "heute", "streichen", "meins"] as const;

/** Den Stand ändern: abhaken, wieder öffnen (auch aus Ablage und Gestrichenem), auf morgen schieben, doch heute, streichen. */
export async function standSetzen(b: Record<string, unknown>) {
  const id = idAusSeite(b.id);
  const was = String(b.was ?? "") as (typeof WAS)[number];
  if (!WAS.includes(was)) throw new Hinweis(spr`Das kann ich mit einer Aufgabe nicht machen.`);
  const alt = await zeile(id);
  if (was === "erledigt") { if (alt.stand === "offen") await aufgabeAendern(id, "erledigt", "liste"); }
  else if (was === "morgen") { if (alt.stand === "offen") await aufgabeAendern(id, "morgen", "liste"); }
  else if (was === "streichen") { if (alt.stand !== "verworfen") await aufgabeAendern(id, "unwichtig", "liste"); }
  // Alfred hielt es für die Sache eines anderen, es ist aber Kims: ab jetzt wie jede seiner Aufgaben
  else if (was === "meins") await db.query("UPDATE aufgabe SET fuer = '', geaendert = now() WHERE id = $1", [id]);
  else if (was === "heute") {
    await wiederHeute(id, "liste");
    await dringendNachVorn([id], false);   // wieder heute: vor das, was weniger Punkte hat
  } else if (alt.stand === "erledigt") await hakenZurueck(id, "liste");
  else if (alt.stand === "verworfen") {
    // Verklickt: Das Streichen zählt nicht mehr als Beispiel, wichtig und dringend kommen zurück
    const k = (await db.query("SELECT id, vorher FROM korrektur WHERE aufgabe_id = $1 AND was = 'unwichtig' ORDER BY id DESC LIMIT 1", [id])).rows[0];
    const vorher = k?.vorher ?? {};
    await db.query("UPDATE aufgabe SET stand = 'offen', wichtigkeit = $2, dringend = $3, geaendert = now() WHERE id = $1",
      [id, [1, 2, 3].includes(Number(vorher.wichtigkeit)) ? Number(vorher.wichtigkeit) : vorher.wichtig === true ? 2 : 1, vorher.dringend === true]);
    if (k) await db.query("DELETE FROM korrektur WHERE id = $1", [k.id]);
    spiegelnBald();
  } else if (alt.stand === "abgelegt") {
    // Alfred hatte es aussortiert, Kim holt es zurück: Das ist ein Beispiel für „war wichtig“
    await db.query(`UPDATE aufgabe SET stand = 'offen', art = CASE WHEN art IN ('ablage','info') THEN 'aufgabe' ELSE art END, geaendert = now() WHERE id = $1`, [id]);
    await korrektur(id, "wichtig", alt);
    if (env("VORARBEIT", "aus") === "an") aufZuruf(id);
    spiegelnBald();
  }
  return alle();
}

/** Eine Aufgabe selbst eintragen. Sie steht sofort auf der Liste, so wie Kim sie schreibt; Alfred sortiert sie nicht noch einmal ein,
 * arbeitet sie aber vor wie alles, was Kim ihm sagt. */
export async function neu(b: Record<string, unknown>) {
  const titel = titelAusSeite(b.titel);
  const faellig = datumAusSeite(b.faellig);
  // Die Stufe sagt Kim selbst (sonst mittel). Den Vorlauf schätzt Alfred in der nächsten Runde nach, wenn es eine Frist gibt
  const wichtigkeit = b.wichtigkeit !== undefined ? wichtigkeitAusSeite(b.wichtigkeit) : b.wichtig === true ? 3 : 2;
  const dringend = b.dringend === true;
  // Ein Eintrag als Herkunft, damit Alfred die Aufgabe auch beim Nachsehen findet. Er gilt gleich als ausgewertet, sonst
  // käme sie beim nächsten Einsortieren ein zweites Mal auf die Liste. Die Vektoren holt Alfred in der nächsten Runde nach
  const e = await db.query(
    `INSERT INTO eintrag (quelle, quelle_id, titel, absender, text, pruefsumme, ausgewertet) VALUES ('notiz', $1, $2, $4, $2, $3, now()) RETURNING id`,
    [`liste-${Date.now()}`, titel, pruefsumme(titel + "\n" + titel), nutzerName()]);
  const a = await db.query(
    `INSERT INTO aufgabe (eintrag_id, art, titel, faellig, wichtigkeit, dringend, vorlauf_tage, warum, naechster_schritt, stand, modell)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'Hast du selbst eingetragen.', '', 'offen', 'nutzer') RETURNING id`,
    [e.rows[0].id, faellig ? "frist" : "aufgabe", titel, faellig, wichtigkeit, dringend, faellig ? null : 0]);
  if (env("VORARBEIT", "aus") === "an") aufZuruf(a.rows[0].id);
  spiegelnBald();
  return { ...(await alle()), neu: a.rows[0].id as number };
}

/** Woran die Seite merkt, dass sich etwas geändert hat (wie das Brett). */
export async function stand(): Promise<{ stand: string }> {
  const r = await db.query("SELECT concat_ws('|', (SELECT max(geaendert) FROM aufgabe), (SELECT count(*) FROM aufgabe), (SELECT max(id) FROM korrektur)) AS stand");
  return { stand: String(r.rows[0]?.stand ?? "") };
}
