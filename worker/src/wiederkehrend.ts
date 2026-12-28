// Wiederkehrendes im Blick. Alfred sieht in Kims Kalendern nach, welche Termine regelmäßig wiederkommen und die man selbst ausmacht
// (Friseur, Zahnarzt-Kontrolle, Werkstatt …). Ist der übliche Abstand fast um und steht noch kein neuer im Kalender, legt er eine kleine
// Aufgabe aufs Brett, „Friseurtermin ausmachen“, mit dem Grund dazu. Das Anstupsen erinnert dann daran.
//
// Das Modell sagt nur, welcher Art ein Termin ist, je Titel einmal (Alfred merkt es sich). Abstände, Fälligkeit und die Aufgabe rechnet der
// Code. Aus dem Kalender geht nichts hinaus: Die Titel liest nur das Modell im Heimnetz, ins Protokoll kommen nur Zahlen.
import { datumKurz, db, env, heute, log, merkerLesen, merkerSetzen, plusTage, tageZwischen, fest, spr } from "./grundlagen.ts";
import { denkenImHintergrund } from "./denker.ts";
import { termineVon, type Terminzeile } from "./quellen.ts";
import { spiegelnBald } from "./spiegel.ts";
import { pruefsumme } from "./text.ts";

const ZURUECK = 540;           // so viele Tage schaut Alfred zurück (anderthalb Jahre: auch Jährliches kommt zweimal vor)
const VORAUS = 180;            // und so weit nach vorn, ob schon ein neuer Termin drinsteht
const STUECK = 60;             // Tage je Abfrage beim Kalender
const JE_LAUF = 200;           // so viele neue Titel liest das Modell höchstens je Lauf
const GLEICH = 7;              // Besuche derselben Art innerhalb einer Woche zählen als einer
const MIN_ABSTAND = 21;        // was öfter als alle drei Wochen kommt, ist eine Serie (Physio, Training), nichts zum Ausmachen
const MAX_ABSTAND = 800;
const FRUEH = 0.85;            // erinnern, wenn 85 % des üblichen Abstands um sind: Dann bleibt Zeit, einen Termin zu bekommen

export type Besuch = { art: string; tag: string; titel: string; ort?: string };
export type Faellig = { art: string; schluessel: string; letzter: string; abstand: number; seit: number; ort?: string };

/** Was das Modell schreibt, als Schlüssel: „Zahnarzt.“ → „zahnarzt“, „keine“ und Leeres → "". */
export function artSchluessel(roh: unknown): string {
  const w = String(roh ?? "").trim().toLowerCase().replace(/[^a-zäöüß -]/g, "").replace(/\s+/g, " ").trim();
  return !w || w === "keine" || w === "kein" || w.length > 30 ? "" : w;
}

/** Der Name für den Titel der Aufgabe: „zahnarzt“ → „Zahnarzt“. */
const gross = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const median = (z: number[]) => {
  const s = [...z].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

/** Welche Arten jetzt dran sind: genug Abstand seit dem letzten Mal, und kein Termin dieser Art von heute an im Kalender. */
export function faellige(besuche: Besuch[], tag: string): Faellig[] {
  const arten = new Map<string, Besuch[]>();
  for (const b of besuche) if (b.art) arten.set(b.art, [...(arten.get(b.art) ?? []), b]);
  const aus: Faellig[] = [];
  for (const [art, liste] of arten) {
    if (liste.some((b) => b.tag >= tag)) continue;                    // schon ausgemacht
    const sortiert = [...liste].sort((a, b) => a.tag.localeCompare(b.tag));
    const besucht: Besuch[] = [];
    for (const b of sortiert) if (!besucht.length || tageZwischen(besucht[besucht.length - 1].tag, b.tag) > GLEICH) besucht.push(b);
    if (besucht.length < 2) continue;                                  // einmal ist noch keine Gewohnheit
    const abstaende = besucht.slice(1).map((b, i) => tageZwischen(besucht[i].tag, b.tag));
    const abstand = median(abstaende);
    if (abstand < MIN_ABSTAND || abstand > MAX_ABSTAND) continue;
    const letzter = besucht[besucht.length - 1];
    const seit = tageZwischen(letzter.tag, tag);
    if (seit < abstand * FRUEH) continue;
    // Ist es weit über die Zeit (mehr als doppelt so lange her), hat sich wohl etwas geändert (umgezogen, anderer Kalender): still
    if (seit > abstand * 2 + 30) continue;
    aus.push({ art, schluessel: art, letzter: letzter.tag, abstand, seit, ...(letzter.ort ? { ort: letzter.ort } : {}) });
  }
  return aus.sort((a, b) => b.seit / b.abstand - a.seit / a.abstand);
}

/** „etwa alle 6 Wochen“, „etwa alle 3 Monate“, „etwa einmal im Jahr“. */
export function abstandText(tage: number): string {
  if (tage < 60) return spr`etwa alle ${Math.round(tage / 7)} Wochen`;
  if (tage < 330) return spr`etwa alle ${Math.round(tage / 30.4)} Monate`;
  return tage < 420 ? spr`etwa einmal im Jahr` : spr`etwa alle ${Math.round(tage / 30.4)} Monate`;
}

/** Die Aufgabe, die aufs Brett kommt. */
export function aufgabeFuer(f: Faellig, tag: string) {
  const name = gross(f.art);
  const vor = f.seit < 14 ? spr`vor ${f.seit} Tagen` : f.seit < 60 ? spr`vor ${Math.round(f.seit / 7)} Wochen` : spr`vor ${Math.round(f.seit / 30.4)} Monaten`;
  const ort = f.ort ? f.ort.split(",")[0].trim().slice(0, 60) : "";
  return {
    // „Friseurtermin ausmachen“; aus zwei Wörtern wird kein Wortungetüm („Hausarzt check-uptermin“)
    titel: /[\s-]/.test(f.art) ? spr`Termin ausmachen: ${name}` : spr`${name}termin ausmachen`,
    warum: spr`Letzter Termin (${name}) am ${datumKurz(f.letzter)}, ${vor}. Sonst ${abstandText(f.abstand)}. Im Kalender steht noch keiner.`,
    naechster_schritt: ort ? spr`Bei ${ort} anrufen oder online buchen` : spr`Anrufen oder online buchen`,
    faellig: [plusTage(f.letzter, f.abstand), plusTage(tag, 3)].sort()[1],
    quelle_id: `${f.schluessel}:${f.letzter}`,
  };
}

// Zwei Fragen statt einer: Mit nur „Art oder keine“ schrieb das Modell bei „Training“, „Urlaub“ und „Müllabfuhr“ die Art
// hin statt „keine“. Jetzt nennt es immer die Art und sagt danach (das Feld steht im Alphabet dahinter), ob man so etwas selbst ausmacht.
const SYSTEM = fest`Du ordnest Termine aus Kims Kalender ein.
art: ein Wort dafür, was das für ein Termin ist, so wie man es nennt (zum Beispiel Friseur, Zahnarzt, Werkstatt, Training, Reise, Arbeit).
selbst_ausmachen: true, wenn man so einen Termin von Zeit zu Zeit selbst vereinbaren muss, etwa beim Friseur, beim Arzt zur Kontrolle oder in der Werkstatt. Sonst false.
vertraulich: true, wenn andere im Haushalt oder Besuch davon besser nichts sehen oder hören sollten, etwa eine Therapie oder eine Beratung. Sonst false.
Steht unter BISHER eine Art, die passt, nimm genau dieses Wort.
Antworte als JSON in einer Zeile: {"art":"…","selbst_ausmachen":true,"vertraulich":false}`;
const SCHEMA = { type: "object", properties: { art: { type: "string" }, selbst_ausmachen: { type: "boolean" }, vertraulich: { type: "boolean" } },
  required: ["art", "selbst_ausmachen", "vertraulich"] };

/** Die Art eines Termins, über das Modell. "" = nichts, das man selbst wieder ausmachen müsste, oder etwas Vertrauliches. `bisher`:
 * schon gefundene Arten, damit derselbe Besuch nicht unter zwei Namen läuft („Barbier“ und „Friseur“ zählen sonst getrennt).
 * Vertrauliches (etwa eine Therapie oder Beratung) kommt nicht aufs Brett: Das hängt an der Wand, und die Erinnerung spricht Alfred
 * laut im Raum. */
export async function artVon(titel: string, ort = "", bisher: string[] = []): Promise<string> {
  const eingabe = `${bisher.length ? `BISHER: ${bisher.join(", ")}\n` : ""}TERMIN: ${titel}${ort ? `\nORT: ${ort}` : ""}`;
  const r = await denkenImHintergrund<{ art?: string; selbst_ausmachen?: boolean; vertraulich?: boolean }>(SYSTEM, eingabe, SCHEMA, 60, 48);
  return r?.selbst_ausmachen === true && r.vertraulich === false ? artSchluessel(r.art) : "";
}

const titelSchluessel = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 160);

/** Alle Termine im Zeitraum, in Stücken, damit kein Kalender eine lange Liste abschneidet. null = kein Kalender. */
async function alleTermine(tag: string): Promise<Terminzeile[] | null> {
  const aus: Terminzeile[] = [];
  let da = false;
  for (let ab = -ZURUECK; ab < VORAUS; ab += STUECK) {
    const teil = await termineVon(plusTage(tag, ab), Math.min(STUECK, VORAUS - ab));
    if (teil === null) return null;
    da = true;
    // War ein Kalender gerade nicht erreichbar, fehlt ein Stück: Dann rechnet Alfred lieber nicht
    if (teil.some((z) => z.ausfall)) throw new Error(spr`Ein Kalender war gerade nicht erreichbar.`);
    aus.push(...teil);
  }
  return da ? aus : null;
}

/** Ein Lauf: Termine holen, neue Titel einordnen, fällige Arten als Aufgabe aufs Brett, Erledigtes wegräumen. */
export async function wiederkehrendLauf() {
  const tag = heute();
  const termine = await alleTermine(tag);
  if (!termine) return { kalender: false };
  const arten = (await merkerLesen<Record<string, string>>("wiederkehrend_arten")) ?? {};
  const neu = [...new Map(termine.filter((t) => t.titel && !(titelSchluessel(t.titel!) in arten)).map((t) => [titelSchluessel(t.titel!), t])).values()];
  let gelesen = 0;
  for (const t of neu.slice(0, JE_LAUF)) {
    try { arten[titelSchluessel(t.titel!)] = await artVon(t.titel!, t.ort, [...new Set(Object.values(arten).filter(Boolean))]); gelesen++; }
    catch (e) { log("Wiederkehrendes, ein Titel ging nicht:", (e as Error).message.slice(0, 120)); break; }
    if (gelesen % 20 === 0) await merkerSetzen("wiederkehrend_arten", arten);
  }
  await merkerSetzen("wiederkehrend_arten", arten);
  const offen = neu.length - gelesen;

  const besuche: Besuch[] = termine.filter((t) => t.titel && arten[titelSchluessel(t.titel)])
    .map((t) => ({ art: arten[titelSchluessel(t.titel!)], tag: t.tag, titel: t.titel!, ...(t.ort ? { ort: t.ort } : {}) }));
  // Steht inzwischen ein Termin dieser Art im Kalender, ist die Aufgabe erledigt: Kim hat ihn ausgemacht
  const gebucht = new Set(besuche.filter((b) => b.tag >= tag).map((b) => b.art));
  let erledigt = 0;
  for (const r of (await db.query(`SELECT a.id, e.quelle_id FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id
      WHERE e.quelle = 'wiederkehrend' AND a.stand = 'offen'`)).rows) {
    if (!gebucht.has(String(r.quelle_id).split(":")[0])) continue;
    await db.query("UPDATE aufgabe SET stand = 'erledigt', erledigt_am = now(), geaendert = now() WHERE id = $1", [r.id]);
    erledigt++;
  }
  // Erst wenn alle Titel gelesen sind: Sonst fehlen Besuche, und ein Abstand sähe länger aus, als er ist
  let aufsBrett = 0;
  if (!offen) {
    for (const f of faellige(besuche, tag)) {
      const a = aufgabeFuer(f, tag);
      const e = await db.query(
        `INSERT INTO eintrag (quelle, quelle_id, titel, absender, text, pruefsumme, ausgewertet, vorfilter)
         VALUES ('wiederkehrend', $1, $2, '', $3, $4, now(), 'wiederkehrend') ON CONFLICT (quelle, quelle_id) DO NOTHING RETURNING id`,
        [a.quelle_id, a.titel, a.warum, pruefsumme(a.titel + "\n" + a.warum)]);
      if (!e.rows[0]) continue;
      await db.query(
        `INSERT INTO aufgabe (eintrag_id, art, titel, faellig, wichtigkeit, dringend, vorlauf_tage, warum, naechster_schritt, dauer_min, stand, modell)
         VALUES ($1, 'aufgabe', $2, $3, 2, false, 3, $4, $5, 5, 'offen', 'wiederkehrend')`,
        [e.rows[0].id, a.titel, a.faellig, a.warum, a.naechster_schritt]);
      aufsBrett++;
    }
  }
  if (aufsBrett || erledigt) spiegelnBald();
  return { termine: termine.length, titel_neu: gelesen, titel_offen: offen, arten: new Set(besuche.map((b) => b.art)).size, aufs_brett: aufsBrett, erledigt };
}

export const wiederkehrendAn = () => env("WIEDERKEHREND", "an") === "an";
