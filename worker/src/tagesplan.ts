// Morgens der Tagesplan mit höchstens drei Dingen, abends der Rückblick. Dazu das Abhaken.
import { TZ, db, datumKurz, datumLang, heute, log, plusTage, tageZwischen, uhrzeit, fest, nameBekannt, spr, gebiet, uhrText } from "./grundlagen.ts";
import { istAusfall, termineAm, zurueckmelden } from "./quellen.ts";
import { dreiDinge, festeZeit, sortiert, feld, type Kandidat } from "./rangfolge.ts";
import { h, senden, type Taste } from "./telegram.ts";
import { spiegelnBald } from "./spiegel.ts";
import { aenderungSatz, festhalten } from "./geschehen.ts";
import { abendText } from "./belohnung.ts";
import { istWiederholung, naechsteAnlegen, naechsteZuruecknehmen, WIE_OFT } from "./wiederholung.ts";
import { mitAbhaken } from "./zwilling.ts";

export type Ding = Kandidat & { link: string | null; stand: string; dauer_min: number | null; warum?: string | null; wiederholung?: string | null;
  /** Uhrzeit als HH:MM (zurzeit.ts), null = keine. */
  um?: string | null; nachhaken?: boolean; vorher_min?: number };

const SPALTEN = `a.id, a.art, a.titel, a.faellig, a.wichtig, a.wichtigkeit, a.dringend, a.vorlauf_tage, a.am_tag, a.vorziehbar, a.fuer, a.naechster_schritt, a.dauer_min, a.verschoben, a.verschoben_auf, a.vorgezogen_auf, a.stand, a.warum, a.wiederholung,
  to_char(a.um, 'HH24:MI') AS um, a.nachhaken, a.vorher_min, (a.erstellt AT TIME ZONE '${TZ}')::date AS erstellt, e.link`;

/** Was offen ist. Ein Termin, dessen Tag vorbei ist, ist es nicht mehr: Sonst stünde ein Termin von gestern als überfällig ganz oben, und
 * Alfred erzählte von ihm, als käme er noch. */
export async function offene(): Promise<Ding[]> {
  return (await db.query(`SELECT ${SPALTEN} FROM aufgabe a LEFT JOIN eintrag e ON e.id = a.eintrag_id WHERE a.stand = 'offen'
    AND NOT (a.art = 'termin' AND a.faellig < (now() AT TIME ZONE '${TZ}')::date)`)).rows;
}

/** Die Uhrzeiten (HH:MM) der festen Termine von heute, die schon abgehakt oder gestrichen sind: Steht derselbe im Kalender, ist er damit
 * auch dort erledigt, für das Brett und für die Erinnerung (zurzeit.ts). */
export async function abgehakteZeiten(tag: string): Promise<string[]> {
  return (await db.query(`SELECT DISTINCT to_char(um, 'HH24:MI') AS um FROM aufgabe WHERE stand IN ('erledigt', 'verworfen') AND um IS NOT NULL
    AND (art = 'termin' OR vorher_min > 0) AND COALESCE(verschoben_auf, faellig) = $1`, [tag])).rows.map((r) => r.um as string);
}

/** Aufgaben nach ihren Nummern, in dieser Reihenfolge, egal in welchem Stand. */
export async function dingeMit(ids: number[]): Promise<Ding[]> {
  if (!ids.length) return [];
  const r = (await db.query(`SELECT ${SPALTEN} FROM aufgabe a LEFT JOIN eintrag e ON e.id = a.eintrag_id WHERE a.id = ANY($1)`, [ids])).rows as Ding[];
  return ids.map((id) => r.find((x) => x.id === id)).filter(Boolean) as Ding[];
}

/** Woraus eine Aufgabe stammt (Mail, Dokument, Notiz), mit Text. */
export async function quelleZu(id: number): Promise<{ quelle: string | null; absender: string | null; datum: string | null; betreff: string | null; text: string | null } | null> {
  return (await db.query("SELECT e.quelle, e.absender, e.datum::text AS datum, e.titel AS betreff, e.text FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id WHERE a.id = $1", [id])).rows[0] ?? null;
}

export async function dingeDesPlans(tag: string): Promise<Ding[]> {
  const plan = (await db.query("SELECT aufgaben FROM tagesplan WHERE tag = $1", [tag])).rows[0];
  return dingeMit(plan?.aufgaben ?? []);
}

// ── Texte (reine Funktionen) ────────────────────────────────────────────────

/** Wie das Datum gemeint ist (auswerten.ts, zum_datum): ohne am_tag eine Frist, mit am_tag der geplante Tag (vorziehbar) oder der früheste. */
export type DatumArt = { am_tag?: boolean | null; vorziehbar?: boolean | null; wiederholung?: string | null; um?: string | null };
/** Wann etwas dran oder fällig ist, in Worten. Mit Uhrzeit steht sie dahinter, wiederholt es sich, wie oft
 * ("heute dran, 8:00 Uhr, jeden Tag"). */
export function faelligText(faellig: string | null, tag: string, wie?: DatumArt | null): string {
  const text = faelligNur(faellig, tag, wie), w = wie?.wiederholung;
  const mitZeit = text && wie?.um ? spr`${text}, ${uhrKurz(wie.um)} Uhr` : text;
  return mitZeit && istWiederholung(w) ? `${mitZeit}, ${WIE_OFT[w]}` : mitZeit;
}
/** "08:00" als "8:00", für die USA "8:00 AM". */
export const uhrKurz = (um: string) => (gebiet() === "en-US" ? uhrText(um.slice(0, 5)) : um.slice(0, 5).replace(/^0(\d)/, "$1"));
function faelligNur(faellig: string | null, tag: string, wie?: DatumArt | null): string {
  if (!faellig) return "";
  const tage = tageZwischen(tag, faellig);
  // Ein Tag, an dem es dran ist, ist keine Frist. „fällig“ las sich wie eine Frist, auch für das Modell, das dann so davon sprach, obwohl
  // es nur geplant war. Geplant oder frühestens: Was nicht vorher geht, darf Alfred auch nicht zum Vorziehen anbieten
  if (wie?.am_tag) {
    if (tage === 0) return spr`heute dran`;
    if (wie.vorziehbar) return tage < 0 ? spr`war für ${datumKurz(faellig)} geplant` : tage === 1 ? spr`für morgen geplant` : spr`geplant für ${datumKurz(faellig)}`;
    return tage < 0 ? spr`seit ${datumKurz(faellig)} dran` : tage === 1 ? spr`erst ab morgen` : spr`erst ab ${datumKurz(faellig)}`;
  }
  if (tage < 0) return spr`überfällig seit ${datumKurz(faellig)}`;
  if (tage === 0) return spr`heute fällig`;
  if (tage === 1) return spr`morgen fällig`;
  return spr`fällig ${datumKurz(faellig)}`;
}

/** Alfreds Schätzung in Worten: "5 Min", "1 Std", "2 Std und mehr". Ohne Schätzung leer. */
export function dauerText(minuten: number | null | undefined): string {
  if (!minuten) return "";
  return minuten >= 120 ? spr`2 Std und mehr` : minuten >= 60 ? spr`1 Std` : spr`${minuten} Min`;
}

function dingZeilen(d: Ding, nr: number, tag: string): string {
  const titel = d.link ? `<a href="${h(d.link)}">${h(d.titel)}</a>` : h(d.titel);
  const dazu = [faelligText(d.faellig, tag, d), d.dauer_min ? spr`etwa ${dauerText(d.dauer_min)}` : ""].filter(Boolean).map((t) => ` · ${t}`).join("");
  return `${nr}. <b>${titel}</b>${dazu}${d.naechster_schritt ? `\n    → ${h(d.naechster_schritt)}` : ""}`;
}

/** Die Termine des Tages mit dem, was nicht im Kalender steht, sondern aus einer Mail oder Notiz kam (ein Telefonat). Es zählt
 * nicht zu den dreien, also muss es hier stehen. Ganztägiges zuerst, dann nach der Uhrzeit. */
export function termineMit(termine: string[] | null, feste: Pick<Ding, "um" | "titel">[]): string[] | null {
  const dazu = feste.filter((d) => d.um).map((d) => `${d.um} ${d.titel}`).filter((z) => !termine?.includes(z));
  if (!dazu.length) return termine;
  const zeit = (z: string) => z.match(/^\d{2}:\d{2}/)?.[0] ?? "";
  return [...(termine ?? []), ...dazu].map((z, i) => ({ z, i })).sort((a, b) => zeit(a.z).localeCompare(zeit(b.z)) || a.i - b.i).map((x) => x.z);
}

export function morgenText(tag: string, termine: string[] | null, dinge: Ding[], sonstOffen: number): string {
  const teile = [nameBekannt() ? spr`<b>Guten Morgen, Kim.</b> ${datumLang(tag)}` : spr`<b>Guten Morgen.</b> ${datumLang(tag)}`];
  if (termine?.length) teile.push(`<b>${spr`Termine`}</b>\n` + termine.map(h).join("\n"));
  else if (termine) teile.push(spr`Heute stehen keine Termine im Kalender.`);
  if (dinge.length) {
    const kopf = dinge.length === 1 ? spr`Eine Sache für heute` : dinge.length === 2 ? spr`Zwei Dinge für heute` : spr`Drei Dinge für heute`;
    teile.push(`<b>${kopf}</b>\n` + dinge.map((d, i) => dingZeilen(d, i + 1, tag)).join("\n"));
  } else {
    teile.push(spr`Für heute liegt nichts an. Wenn dir etwas einfällt, schreib es mir einfach.`);
  }
  if (sonstOffen > 0) teile.push(spr`Sonst offen: ${sonstOffen}. Alles zeigt dir /offen.`);
  return teile.join("\n\n");
}

/** Was morgen ansteht, für den Abend: Termine mit Uhrzeit und was morgen fällig
 * ist, damit nichts davon morgens überrascht. Höchstens fünf Zeilen. "" = morgen steht nichts an. */
export function morgenBlock(termine: string[] | null, faellig: Ding[]): string {
  const zeilen = [...(termine ?? []).filter((t) => !istAusfall(t)).map((t) => `📅 ${h(t)}`),
    ...faellig.map((d) => `⏳ ${h(d.titel)}${d.dauer_min ? spr` · etwa ${dauerText(d.dauer_min)}` : ""}`)];
  if (!zeilen.length) return "";
  const mehr = zeilen.length > 5 ? spr`\n… und ${zeilen.length - 4} weitere` : "";
  return spr`<b>Morgen</b>\n${zeilen.slice(0, zeilen.length > 5 ? 4 : 5).join("\n")}${mehr}`;
}

const KOPF_FREI = spr`Geht dir noch etwas im Kopf herum? Schreib es mir, ich sortiere es ein.`;

/** `dazu` = was heute außer dem Plan noch erledigt wurde (z. B. was auf dem Fokusbrett nachgeschoben wurde). `morgen`: siehe morgenBlock.
 * `punkte`: der Satz mit den Punkten des Tages (belohnung.ts), leer = keiner. `rechner`: die Zeit am Rechner mit Alfreds Urteil
 * (amrechner.ts), leer = kein Fühler oder heute nichts gemeldet. */
export function rueckblickText(dinge: Ding[], dazu = 0, morgen = "", punkte = "", rechner = ""): string {
  punkte = [punkte, rechner].filter(Boolean).join("\n\n");
  const obendrauf = [dazu === 1 ? spr`Dazu hast du noch eine weitere Sache erledigt.` : dazu > 1 ? spr`Dazu hast du noch ${dazu} weitere Dinge erledigt.` : "", punkte]
    .filter(Boolean).join("\n\n");
  const ende = `${morgen ? morgen + "\n\n" : ""}${KOPF_FREI}`;
  if (!dinge.length) {
    const trotzdem = dazu === 1 ? spr` Eine Sache hast du trotzdem erledigt.` : dazu > 1 ? spr` ${dazu} Dinge hast du trotzdem erledigt.` : "";
    return spr`<b>Rückblick</b>\n\nHeute stand nichts auf dem Plan.${trotzdem}\n\n${punkte ? punkte + "\n\n" : ""}${ende}`;
  }
  const erledigt = dinge.filter((d) => d.stand === "erledigt").length;
  const zeilen = dinge.map((d) => `${d.stand === "erledigt" ? "✅" : d.stand === "verworfen" ? "✖️" : "⬜"} ${h(d.titel)}`);
  const schluss = dinge.every((d) => d.stand !== "offen")
    ? spr`Alles geklärt. Schönen Abend!`
    : spr`Was offen bleibt, kommt morgen wieder. Tipp es an, wenn es schon erledigt ist.`;
  return spr`<b>Rückblick</b> · ${erledigt} von ${dinge.length} erledigt\n\n${zeilen.join("\n")}\n\n${obendrauf ? obendrauf + "\n\n" : ""}${schluss}\n\n${ende}`;
}

/** Je offenem Ding eine Zeile mit Tasten. Die Nummer passt zur Nachricht. */
export function tasten(dinge: Ding[], tag: string): Taste[][] {
  return dinge.map((d, i) => ({ d, nr: i + 1 }))
    .filter(({ d }) => d.stand === "offen" && !(d.verschoben_auf && d.verschoben_auf > tag))
    .map(({ d, nr }) => [
      { text: spr`✅ ${nr} erledigt`, callback_data: `e:${d.id}` },
      { text: spr`➡️ morgen`, callback_data: `m:${d.id}` },
      { text: "✖️ unwichtig", callback_data: `u:${d.id}` },
    ]);
}

// ── Senden ──────────────────────────────────────────────────────────────────

export async function planRechnen(tag: string) {
  const alle = await offene();
  const dinge = dreiDinge(alle, tag) as Ding[], rang = sortiert(alle, tag) as Ding[];
  const feste = rang.filter((d) => festeZeit(d, tag));
  return { dinge, termine: termineMit(await termineAm(tag), feste), sonst: rang.length - feste.length - dinge.length };
}

/** Die Morgennachricht nur als Text, ohne zu senden und ohne zu speichern. */
export async function vorschau(): Promise<string> {
  const tag = heute();
  const { dinge, termine, sonst } = await planRechnen(tag);
  return morgenText(tag, termine, dinge, sonst) + "\n\n" + tasten(dinge, tag).map((z) => z.map((t) => `[${t.text}]`).join(" ")).join("\n")
    + "\n\n────────\n\n" + await offenText();
}

/** Plan für heute rechnen, speichern und schicken. */
export async function tagesplanSenden() {
  const tag = heute();
  const { dinge, termine, sonst } = await planRechnen(tag);
  const nachricht = await senden(morgenText(tag, termine, dinge, sonst), tasten(dinge, tag));
  await db.query(
    `INSERT INTO tagesplan (tag, aufgaben, nachricht_id) VALUES ($1,$2,$3)
     ON CONFLICT (tag) DO UPDATE SET aufgaben = $2, nachricht_id = $3`, [tag, dinge.map((d) => d.id), nachricht]);
  return { dinge: dinge.length, termine: termine?.length ?? 0, sonst_offen: sonst };
}

export async function rueckblickSenden() {
  const tag = heute();
  const dinge = await dingeDesPlans(tag);
  const offen = dinge.filter((d) => d.stand === "offen" && !(d.verschoben_auf && d.verschoben_auf > tag));
  const dazu: number = (await db.query(
    `SELECT count(*)::int AS n FROM aufgabe WHERE stand = 'erledigt' AND (erledigt_am AT TIME ZONE '${TZ}')::date = $1 AND NOT (id = ANY($2::int[]))`,
    [tag, dinge.map((d) => d.id)])).rows[0].n;
  // Was morgen ansteht: Termine mit Uhrzeit und was morgen fällig ist (nicht, was schon auf dem Plan von heute steht)
  const morgen = plusTage(tag, 1);
  const imPlan = new Set(dinge.map((d) => d.id));
  const faelligMorgen = (await offene()).filter((d) => d.art !== "termin" && d.faellig === morgen && !imPlan.has(d.id));
  const block = morgenBlock(await termineAm(morgen).catch(() => null), faelligMorgen);
  // Die Zeit am Rechner (amrechner.ts), erst hier geladen: Die Datei hängt über anstupsen.ts an dieser
  const rechner = await import("./amrechner.ts").then((m) => m.abendText(tag)).catch(() => "");
  const nachricht = await senden(rueckblickText(dinge, dazu, block, await abendText(tag), rechner), offen.map((d) => [
    { text: spr`✅ ${dinge.indexOf(d) + 1} erledigt`, callback_data: `e:${d.id}` },
    { text: "✖️ unwichtig", callback_data: `u:${d.id}` },
  ]));
  await db.query(
    `INSERT INTO tagesplan (tag, rueckblick_id) VALUES ($1,$2) ON CONFLICT (tag) DO UPDATE SET rueckblick_id = $2`, [tag, nachricht]);
  return { dinge: dinge.length, erledigt: dinge.filter((d) => d.stand === "erledigt").length, offen: offen.length, dazu, morgen_zeilen: block ? block.split("\n").length - 1 : 0 };
}

/** Alles Offene nach Rangfolge, mit Eisenhower-Feld. */
export async function offenText(): Promise<string> {
  const tag = heute();
  const liste = sortiert(await offene(), tag, uhrzeit()) as Ding[];
  if (!liste.length) return spr`Es ist nichts offen.`;
  const NAME = { 1: spr`Wichtig und dringend`, 2: spr`Wichtig, hat Zeit`, 3: spr`Dringend, weniger wichtig`, 4: spr`Kann warten` } as const;
  const teile: string[] = [];
  for (const f of [1, 2, 3, 4] as const) {
    const im = liste.filter((d) => feld(d, tag) === f).slice(0, 8);
    if (im.length) teile.push(`<b>${NAME[f]}</b>\n` + im.map((d) => `• ${h(d.titel)}${d.faellig ? ` · ${faelligText(d.faellig, tag, d)}` : ""}`).join("\n"));
  }
  return teile.join("\n\n");
}

// ── Abhaken ─────────────────────────────────────────────────────────────────

export type Was = "erledigt" | "morgen" | "unwichtig";

/** Kims Antwort auf eine Aufgabe anwenden und als Korrektur merken. Gibt den Titel zurück. */
/** `reihe` (wiederholte Aufgaben, wiederholung.ts): Ist sie erledigt, kommt die nächste, außer die Reihe „endet“. Gestrichen endet sie,
 * außer sie „bleibt“ (nur dieses Mal fällt aus). Per Zuruf sagt das Modell, was gemeint ist (abhaken.ts); Tasten und Haken nehmen
 * die Regel. */
/** `zwillinge`: Beim Abhaken nachsehen, ob dieselbe Sache noch an anderer Stelle offen steht (zwilling.ts). Aus für das, was Alfred
 * dabei selbst mit abhakt. */
export async function aufgabeAendern(id: number, was: Was, kanal = "telegram", bis?: string, reihe?: "bleibt" | "endet", zwillinge = true): Promise<string | null> {
  const alt = (await db.query("SELECT titel, stand, wichtig, wichtigkeit, dringend, faellig, verschoben_auf FROM aufgabe WHERE id = $1", [id])).rows[0];
  if (!alt) return null;
  if (was === "erledigt") await db.query("UPDATE aufgabe SET stand = 'erledigt', erledigt_am = now(), geaendert = now() WHERE id = $1", [id]);
  const auf = bis && bis > heute() ? bis : plusTage(heute(), 1);
  if (was === "morgen") await db.query("UPDATE aufgabe SET verschoben_auf = $2, verschoben = verschoben + 1, geaendert = now() WHERE id = $1", [id, auf]);
  if (was === "unwichtig") await db.query("UPDATE aufgabe SET stand = 'verworfen', wichtig = false, dringend = false, geaendert = now() WHERE id = $1", [id]);
  await db.query("INSERT INTO korrektur (aufgabe_id, was, kanal, vorher) VALUES ($1,$2,$3,$4)", [id, was, kanal, JSON.stringify(alt)]);
  // Gleichlauf (geschehen.ts): Was hier geändert wurde, wissen danach auch die anderen Wege
  void festhalten(kanal, aenderungSatz(was, alt.titel, was === "morgen" ? auf : undefined), id);
  // Kommt das Ding aus einer Aufgabenliste (z. B. Google Tasks), hakt Alfred es auch dort ab. Darauf wartet hier niemand
  if (was === "erledigt" && alt.stand === "offen") void zurueckmelden(id, "erledigen");
  // Wiederholt sich die Aufgabe, kommt die nächste der Reihe
  if (alt.stand === "offen" && ((was === "erledigt" && reihe !== "endet") || (was === "unwichtig" && reihe === "bleibt"))) {
    await naechsteAnlegen(id).catch((e) => log("Wiederholung:", (e as Error).message));
  }
  // Steht dieselbe Sache noch an anderer Stelle offen (Einkaufen in der Aufgabenliste und in der Haushaltsaufteilung), hakt Alfred
  // sie mit ab und sagt es in Telegram. Das fragt das Modell, darauf wartet hier niemand
  if (was === "erledigt" && alt.stand === "offen" && zwillinge) void zwillingeAbhaken(id);
  spiegelnBald();   // Alfreds eigene Liste zieht nach
  return alt.titel;
}

/** Was dieselbe Sache meint wie die eben abgehakte Aufgabe, hakt Alfred mit ab (zwilling.ts). */
export const zwillingeAbhaken = (id: number) =>
  mitAbhaken(id, (z) => aufgabeAendern(z, "erledigt", "alfred", undefined, undefined, false)).catch((e) => { log("Zwilling:", (e as Error).message); return []; });

/** Eine verschobene Aufgabe ist heute wieder dran. `kanal`: woher der Wunsch kam (für den Gleichlauf, geschehen.ts). */
/** Eine Aufgabe für einen Tag vorziehen („Pack alles Wichtige auf heute“): An dem Tag steht sie ganz vorn (rangfolge.ts). Eine verschobene
 * ist damit auch wieder da. */
export async function vorziehen(id: number, tag: string, kanal = ""): Promise<void> {
  const r = await db.query("UPDATE aufgabe SET verschoben_auf = NULL, vorgezogen_auf = $2, geaendert = now() WHERE id = $1 AND stand = 'offen' RETURNING titel", [id, tag]);
  if (r.rowCount) void festhalten(kanal, aenderungSatz("vorgezogen", r.rows[0].titel), id);
  spiegelnBald();
}

export async function wiederHeute(id: number, kanal = ""): Promise<void> {
  const r = await db.query("UPDATE aufgabe SET verschoben_auf = NULL, geaendert = now() WHERE id = $1 AND stand = 'offen' RETURNING titel", [id]);
  if (r.rowCount) void festhalten(kanal, aenderungSatz("heute", r.rows[0].titel), id);
  spiegelnBald();
}

/** Einen Haken zurücknehmen (verklickt): Die Aufgabe ist wieder offen, und der Haken zählt nicht als Korrektur.
 * `kanal`: woher der Wunsch kam (für den Gleichlauf, geschehen.ts). */
export async function hakenZurueck(id: number, kanal = ""): Promise<void> {
  const r = await db.query("UPDATE aufgabe SET stand = 'offen', erledigt_am = NULL, geaendert = now() WHERE id = $1 AND stand = 'erledigt' RETURNING titel", [id]);
  if (!r.rowCount) return;
  void festhalten(kanal, aenderungSatz("zurueck", r.rows[0].titel), id);
  await db.query("DELETE FROM korrektur WHERE id = (SELECT max(id) FROM korrektur WHERE aufgabe_id = $1 AND was = 'erledigt')", [id]);
  // War es eine wiederholte Aufgabe, fällt die schon angelegte nächste wieder weg (wiederholung.ts)
  await naechsteZuruecknehmen(id).catch((e) => log("Wiederholung zurück:", (e as Error).message));
  void zurueckmelden(id, "oeffnen");
  spiegelnBald();
}

/** Die Aufgabe mit der Nummer n aus dem heutigen Plan. */
export async function dingNr(n: number): Promise<Ding | null> {
  return (await dingeDesPlans(heute()))[n - 1] ?? null;
}
