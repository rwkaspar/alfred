// Fokusbrett: das Blatt für den zweiten Bildschirm. Es wird einmal am Tag gefüllt, mit der Morgennachricht. Vorn stehen drei Dinge auf
// einmal. Hakt Kim eins ab, schiebt Alfred das nächste nach (drei auf einmal, kein Tageslimit). Daneben die Eisenhower-Matrix mit allem,
// was offen ist. Sonst ändert sich nichts von selbst: Nachgeschoben wird nur, wenn eins der drei erledigt, verschoben oder gestrichen ist,
// oder wenn tagsüber etwas Wichtiges und Dringendes hereinkommt, das vor eins der drei gehört (sonst stünde ein dringender Brief nur in der
// Matrix). Und was zu einer festen Uhrzeit anfängt, rückt nach oben, je näher es kommt (verabredet.ts): Der nächste Termin steht
// immer links bei den dreien, erst darunter, in der letzten Stunde ganz oben. Er nimmt keinem der drei den Platz.
import { imPostfach } from "./vorarbeit.ts";
import { ortszeit, db, datumKurz, datumLang, heute, log, merkerLesen, merkerSetzen, plusTage, tageZwischen, uhrzeit, nutzerName, spr } from "./grundlagen.ts";
import { konfig } from "./mcp.ts";
import { istAusfall, termineVon, type Terminzeile } from "./quellen.ts";
import { dreiDinge, feld, festeZeit, punkte, sortiert, vorbei, VORHER_MIN } from "./rangfolge.ts";
import { aufgabeAendern, dauerText, dingeDesPlans, dingeMit, faelligText, hakenZurueck, abgehakteZeiten, offene, termineMit, uhrKurz, type Ding } from "./tagesplan.ts";
import { PUFFER, termineHeute, wegBekannt } from "./losgehen.ts";
import { einordnen, festeHeute, istRuf, karten, kennung, mussHin, ortText, platz, STEHT_MIN, urteile, type Fest, type Urteile } from "./verabredet.ts";
import { eintragSpeichern } from "./einlesen.ts";
import { Hinweis } from "./einrichten.ts";
import { spiegelnBald } from "./spiegel.ts";
import { vorarbeitZu } from "./vorarbeit.ts";
import { punkteFuer, tagesstand } from "./belohnung.ts";

export type Blatt = {
  tag: string; um: string;
  dinge: number[];                // die drei, die gerade dran sind
  geschafft?: number[];           // heute abgehakt, während es vorn stand (in der Reihenfolge des Abhakens)
  weitere?: number[];             // nur in alten Blättern („Wenn noch Luft ist“), wird beim Ordnen aufgelöst
  termine: string[] | null;       // null = kein Kalender eingerichtet
  termineFehlen?: number;         // gesetzt = der Kalender war nicht erreichbar, zuletzt versucht (ms)
  kalender?: Terminzeile[];       // dieselben Termine mit Uhrzeit, mit allem, was die Karte braucht
  fest?: number[];                // Aufgaben mit fester Uhrzeit, die gerade eine eigene Karte haben statt eines der drei Plätze
  jetzt?: { id: number; seit: number } | null;   // woran Kim gerade sitzt, und seit wann (ms)
  neu?: number[];                 // tagsüber nach vorn geholt, weil es wichtig und dringend hereinkam (das Brett zeigt „Neu“)
};
const DREI = 3;
/** Die Frist in der Matrix, wo wenig Platz ist: "überfällig", "heute", "morgen", "14.12.". */
const fristKurz = (f: string | null, tag: string) => {
  if (!f) return "";
  const t = tageZwischen(tag, f);
  return t < 0 ? spr`überfällig` : t === 0 ? spr`heute` : t === 1 ? spr`morgen` : datumKurz(f);
};
const IM_FELD = 5;                // so viele Dinge zeigt ein Feld der Matrix, der Rest steht dort als Zahl

type Stand = Pick<Ding, "stand" | "verschoben_auf">;
/** Nachschieben, als reine Rechnung (geprüft in fokus.test.ts).
 * Was erledigt ist, wandert zu „Geschafft“; was verschoben oder gestrichen ist, fällt heraus; die Lücken füllt das
 * Nächste nach der Rangfolge von jetzt. Wird etwas Geschafftes wieder geöffnet, kommt es nach vorn zurück, und das
 * zuletzt Nachgeschobene tritt zurück in die Matrix. */
export function neuOrdnen(blatt: Pick<Blatt, "tag" | "dinge" | "geschafft" | "weitere" | "fest">, stand: Map<number, Stand>, rangfolge: number[], fest: number[] = []) {
  const offen = (id: number) => {
    const d = stand.get(id);
    return !!d && d.stand === "offen" && !(d.verschoben_auf && d.verschoben_auf > blatt.tag);
  };
  const erledigt = (id: number) => stand.get(id)?.stand === "erledigt";
  const alt = blatt.geschafft ?? [];
  const neuGeschafft = [...blatt.dinge, ...(blatt.fest ?? []), ...(blatt.geschafft ? [] : blatt.weitere ?? [])].filter(erledigt);
  const geschafft = [...new Set([...alt.filter(erledigt), ...neuGeschafft])];
  // Was eine eigene Karte hat (fester Termin), nimmt keinen der drei Plätze
  const dinge = [...new Set([...alt.filter(offen), ...blatt.dinge.filter(offen)])].filter((id) => !fest.includes(id)).slice(0, DREI);
  const vergeben = new Set([...dinge, ...geschafft, ...fest]);
  for (const id of rangfolge) {
    if (dinge.length >= DREI) break;
    if (!vergeben.has(id)) dinge.push(id);
  }
  return { dinge, geschafft };
}
/** Wichtiges und Dringendes, das tagsüber hereinkommt, nach vorn holen (reine Rechnung, geprüft in fokus.test.ts). Es verdrängt
 * das Ding mit den wenigsten Punkten, wenn es mehr hat. Nie das, woran Kim gerade sitzt, und nie eins, das eben erst nach vorn kam.
 * Das Verdrängte geht zurück in die Matrix. */
export function vornEinreihen(dinge: number[], jetzt: number | null, neu: number[], punkteVon: Map<number, number>) {
  const vorn = [...dinge], eingereiht: number[] = [];
  const p = (id: number) => punkteVon.get(id) ?? -Infinity;
  for (const id of [...neu].sort((a, b) => p(b) - p(a))) {
    if (vorn.includes(id) || !punkteVon.has(id)) continue;
    const frei = vorn.filter((x) => x !== jetzt && !eingereiht.includes(x));
    if (vorn.length < DREI) { vorn.push(id); eingereiht.push(id); continue; }
    if (!frei.length) break;
    const schwach = frei.reduce((a, b) => (p(b) < p(a) ? b : a));
    if (p(id) <= p(schwach)) continue;
    vorn[vorn.indexOf(schwach)] = id;
    eingereiht.push(id);
  }
  return { dinge: vorn, eingereiht };
}

/** Neue wichtige und dringende Dinge auf dem Brett von heute nach vorn holen. Gibt zurück, welche vorn stehen. Auch für eine verschobene
 * Aufgabe, die heute wieder dran ist (`alsNeu` false, sie ist nicht neu): Sie verdrängt, was weniger Punkte hat. Sonst bliebe sie in der
 * Matrix, während vorn Dinge für morgen stehen. */
export async function dringendNachVorn(ids: number[], alsNeu = true): Promise<number[]> {
  const blatt = await merkerLesen<Blatt>("fokus");
  if (!blatt || blatt.tag !== brettTag()) return [];
  const jetzt = zeitAuf(blatt.tag), zurWahl = sortiert(await offene(), blatt.tag, jetzt) as Ding[];
  // Ein fester Termin verdrängt nichts, er bekommt seine eigene Karte (brett)
  const fest = zurWahl.filter((d) => ids.includes(d.id) && festeZeit(d, blatt.tag, jetzt)).map((d) => d.id);
  if (fest.length) spiegelnBald();
  const punkteVon = new Map(zurWahl.map((d) => [d.id, punkte(d, blatt.tag, jetzt)]));
  const { dinge, eingereiht } = vornEinreihen(blatt.dinge, blatt.jetzt?.id ?? null, ids.filter((id) => !fest.includes(id)), punkteVon);
  if (!eingereiht.length) return fest;
  await merkerSetzen("fokus", { ...blatt, dinge, ...(alsNeu ? { neu: [...new Set([...(blatt.neu ?? []), ...eingereiht])] } : {}) });
  spiegelnBald();
  return [...fest, ...eingereiht];
}

const gestoert = (termine: string[] | null) => !!termine?.some(istAusfall);

/** Der Tag, der auf dem Brett steht. Es wechselt mit der Morgennachricht, nicht um Mitternacht. */
const brettTag = () => (uhrzeit() >= konfig().zeiten.tagesplan ? heute() : plusTage(heute(), -1));
/** Wie spät es auf dem Blatt ist. Steht nachts noch das von gestern da, ist sein Tag um: Mit „00:30“ gerechnet kämen seine Termine wieder. */
const zeitAuf = (tag: string) => (tag < heute() ? "23:59" : uhrzeit());

/** Die Zeilen der Terminliste, die noch kommen oder gerade laufen. Was vorbei ist, geht (reine Rechnung, geprüft in verabredet.test.ts). */
export function nochOffen(termine: string[] | null, kalender: Terminzeile[], jetzt: number): string[] | null {
  const ende = (z: Terminzeile) => { const b = Date.parse(z.beginn!), e = z.ende ? Date.parse(z.ende) : b; return e > b ? e : b + STEHT_MIN * 60_000; };
  const weg = new Set(kalender.filter((z) => z.beginn && ende(z) <= jetzt).map((z) => z.zeile));
  return termine?.filter((z) => !weg.has(z)) ?? null;
}

/** Was das Blatt vom Kalender festhält: die Zeilen für die Liste und die Termine mit Uhrzeit für die Karten. */
const ausKalender = (t: Terminzeile[] | null): Pick<Blatt, "termine" | "kalender"> =>
  ({ termine: t?.map((z) => z.zeile) ?? null, kalender: (t ?? []).filter((z) => z.beginn && !z.ausfall) });
/** Zum Vergleichen: Die Datenbank gibt die Felder in anderer Reihenfolge zurück, als sie hineingingen. */
const kalenderBild = (b: Pick<Blatt, "termine" | "kalender">) =>
  JSON.stringify([b.termine, (b.kalender ?? []).map((z) => [z.beginn, z.ende, kennung(z)])]);

async function termine(tag: string): Promise<Pick<Blatt, "termine" | "termineFehlen" | "kalender">> {
  try {
    const t = ausKalender(await termineVon(tag, 1));
    return gestoert(t.termine) ? { ...t, termineFehlen: Date.now() } : t;
  } catch (e) {
    log("Fokusbrett, Termine:", (e as Error).message);
    return { termine: [], termineFehlen: Date.now() };
  }
}

/** Jede Minute (haupt.ts): Was sich im Kalender geändert hat, kommt aufs Brett. Sonst stünde ein Gespräch, das mittags dazukommt, nirgends.
 * Geschrieben wird nur, was vom Kalender kommt: Ein Haken im selben Moment bleibt. */
export async function kalenderNachziehen(jetzt = new Date()): Promise<void> {
  const liste = await termineHeute(jetzt);
  if (!liste) return;
  void einordnen(liste, jetzt.getTime());
  const blatt = await merkerLesen<Blatt>("fokus"), neu = ausKalender(liste);
  if (!blatt || blatt.tag !== heute(jetzt) || gestoert(neu.termine) || kalenderBild(blatt) === kalenderBild(neu)) return;
  await db.query("UPDATE zustand SET wert = (wert - 'termineFehlen') || $1::jsonb, geaendert = now() WHERE schluessel = 'fokus' AND wert->>'tag' = $2",
    [JSON.stringify(neu), blatt.tag]);
}

/** Die Karten der festen Termine für jetzt: Aufgaben mit fester Uhrzeit und Termine aus dem Kalender, der nächste zuerst.
 * Reine Rechnung (geprüft in verabredet.test.ts). `weg`: die Fahrzeit zu einem Ort, wenn es eine gibt. `fertig`: die Uhrzeiten der heute
 * schon abgehakten (abgehakteZeiten). */
export function terminKarten(aufgaben: Ding[], kalender: Terminzeile[], u: Urteile, weg: (ort: string | undefined) => number | null, tag: string, jetzt: number, fertig: string[] = []): (Fest & { platz: number })[] {
  const MIN = 60_000;
  const ausAufgabe = (d: Ding): Fest => {
    const beginn = ortszeit(tag, d.um!).getTime(), vorher = d.vorher_min ?? 0;
    // Muss er vorher los, zählt das Losgehen; 15 Minuten heißen nur: vorher erinnern (WARTET_MIN)
    return { id: d.id, titel: d.titel, um: uhrKurz(d.um!), beginn, ab: beginn - (vorher > 15 ? vorher : 0) * MIN, bis: beginn + STEHT_MIN * MIN, link: d.link };
  };
  const ausTermin = (t: Terminzeile): Fest => {
    const beginn = Date.parse(t.beginn!), ende = t.ende ? Date.parse(t.ende) : beginn, ruf = istRuf(t, u, weg(t.ort) !== null), minuten = ruf ? null : weg(t.ort);
    // Muss er hin, ohne dass Alfred den Weg kennt (Training), zählt dieselbe halbe Stunde wie bei der Erinnerung (zurzeit.ts)
    const ab = beginn - (minuten !== null ? minuten + PUFFER : u[kennung(t)] && mussHin(t, u, false, jetzt) ? VORHER_MIN : 0) * MIN;
    // Am Display liest auch Besuch mit: Den Titel gibt es groß nur, wenn das Modell ihn ausdrücklich für unbedenklich hält
    const offen = u[kennung(t)]?.offen === true;
    return { id: null, titel: offen ? t.titel ?? spr`Termin` : ruf ? spr`Gespräch` : spr`Termin`, um: uhrKurz(uhrzeit(new Date(beginn))), beginn, ab, bis: Math.max(beginn + 5 * MIN, Math.min(ende, beginn + STEHT_MIN * MIN)),
      ...(offen ? {} : { verdeckt: true as const }), ...(minuten === null ? {} : { los: uhrKurz(uhrzeit(new Date(ab))) }), ...(offen && ortText(t) && !ruf ? { ort: ortText(t).split(",")[0].trim().slice(0, 60) } : {}) };
  };
  const feste = festeHeute(aufgaben.map(ausAufgabe), kalender.filter((t) => t.beginn).map(ausTermin), jetzt, fertig.map((um) => ortszeit(tag, um).getTime()));
  return karten(feste, jetzt).map((f) => ({ ...f, platz: platz(f, jetzt) }));
}

/** Das Blatt für einen Tag füllen und festhalten. Die drei Dinge sind die aus der Morgennachricht.
 * Gab es keine (oder `frisch`, der Knopf „Neu füllen“), nimmt das Brett, was jetzt oben steht, und merkt es
 * als Plan des Tages: Dann zählt der Rückblick am Abend dieselben Dinge, dazu was vorher schon abgehakt war. */
export async function blattFuellen(tag: string, frisch = false): Promise<Blatt> {
  const alle = await offene();
  const ausPlan = await dingeDesPlans(tag);
  const nimmPlan = !frisch && ausPlan.length > 0;
  const dinge = nimmPlan ? ausPlan : (dreiDinge(alle, tag, DREI, uhrzeit()) as Ding[]);
  const drin = new Set(dinge.map((d) => d.id));
  // „Neu füllen“ am selben Tag: Was schon geschafft ist, bleibt stehen
  const vorher = frisch ? await merkerLesen<Blatt>("fokus") : null;
  const blatt = await ordnen({ tag, um: uhrzeit(), dinge: [...drin], geschafft: vorher?.tag === tag ? vorher.geschafft ?? [] : [], ...(await termine(tag)) }, alle, true);
  if (!nimmPlan && dinge.length) {
    const geschafft = ausPlan.filter((d) => d.stand === "erledigt").map((d) => d.id);
    await db.query("INSERT INTO tagesplan (tag, aufgaben) VALUES ($1,$2) ON CONFLICT (tag) DO UPDATE SET aufgaben = $2", [tag, [...new Set([...geschafft, ...drin])]]);
  }
  return blatt;
}

async function blattLesen(): Promise<Blatt> {
  const blatt = await merkerLesen<Blatt>("fokus");
  if (!blatt) throw new Hinweis(spr`Das Brett ist noch leer.`);
  return blatt;
}
const aufDemBlatt = (blatt: Blatt, id: number) => Number.isInteger(id) && [...blatt.dinge, ...(blatt.fest ?? []), ...(blatt.geschafft ?? []), ...(blatt.weitere ?? [])].includes(id);
/** Die Aufgaben mit fester Uhrzeit, die jetzt eine eigene Karte haben können. Auf dem Blatt von gestern (vor der Morgennachricht) keine. */
const festeAufgaben = (blatt: Pick<Blatt, "tag">, alle: Ding[]) => (blatt.tag === heute() ? (sortiert(alle, blatt.tag) as Ding[]).filter((d) => festeZeit(d, blatt.tag, uhrzeit())) : []);

/** Das Blatt nach dem Stand in der Datenbank ordnen (Haken hier, in Telegram, in Google Tasks oder per Zuruf) und speichern, wenn sich etwas geändert hat. */
async function ordnen(blatt: Blatt, alle: Ding[], speichern = false): Promise<Blatt> {
  const ids = [...new Set([...blatt.dinge, ...(blatt.fest ?? []), ...(blatt.geschafft ?? []), ...(blatt.weitere ?? [])])];
  const zeit = zeitAuf(blatt.tag);
  // Ein Termin, dessen Zeit um ist, geht vom Brett, ohne als geschafft zu zählen
  const stand = new Map((await dingeMit(ids)).filter((d) => d.stand !== "offen" || !vorbei(d, blatt.tag, zeit)).map((d) => [d.id, d]));
  const fest = festeAufgaben(blatt, alle).map((d) => d.id);
  const { dinge, geschafft } = neuOrdnen(blatt, stand, (sortiert(alle, blatt.tag, zeit) as Ding[]).map((d) => d.id), fest);
  const { weitere: _alt, ...rest } = blatt;
  const neu: Blatt = { ...rest, dinge, geschafft, fest, jetzt: blatt.jetzt && dinge.includes(blatt.jetzt.id) ? blatt.jetzt : null };
  if (speichern || JSON.stringify(neu) !== JSON.stringify(blatt)) {
    await merkerSetzen("fokus", neu);
    spiegelnBald();   // Alfreds eigene Liste bekommt das neue Blatt
  }
  return neu;
}

/** Was die Seite zeigt. Vom Blatt kommen Auswahl und Reihenfolge, aus der Datenbank der Stand (Haken) und die Matrix. */
export async function brett() {
  let blatt = await merkerLesen<Blatt>("fokus");
  if (!blatt) blatt = await blattFuellen(heute());
  else if (blatt.tag < brettTag()) blatt = await blattFuellen(brettTag());
  else if (blatt.termineFehlen && Date.now() - blatt.termineFehlen > 5 * 60_000) {
    // Nur der Kalender fehlte: nachholen, der Rest bleibt, wie er ist
    blatt = { ...blatt, termineFehlen: undefined, ...(await termine(blatt.tag)) };
    await merkerSetzen("fokus", blatt);
  }
  const tag = blatt.tag;
  const alle = await offene();
  blatt = await ordnen(blatt, alle);
  const zeile = (d: Ding) => ({
    id: d.id, titel: d.titel, schritt: d.naechster_schritt, frist: faelligText(d.faellig, tag, d), link: d.link,
    min: d.dauer_min || null, dauer: dauerText(d.dauer_min),
    stand: d.stand === "erledigt" ? "erledigt" : d.stand !== "offen" ? "weg" : d.verschoben_auf && d.verschoben_auf > tag ? "morgen" : "offen",
  });
  // Was Alfred zu den dreien schon vorbereitet hat (Vorarbeit): ein, zwei Sätze, der Handgriff, der bleibt, und ob ein Entwurf im Postfach liegt
  const vor = await vorarbeitZu(blatt.dinge);
  const dinge = (await dingeMit(blatt.dinge)).map((d) => {
    const v = vor.get(d.id);
    return { ...zeile(d), ...(blatt.neu?.includes(d.id) ? { neu: true } : {}),
      ...(v?.stand === "vorbereitet" && v.bericht ? { vorbereitet: v.bericht, fuer_dich: v.fuer_nutzer || null, entwurf: imPostfach(v.entwurf) } : {}) };
  });
  // Je geschafftem Ding seine Punkte (belohnung.ts), dazu der Stand des Tages für den Balken
  const geschafft = (await dingeMit(blatt.geschafft ?? [])).map((d) => ({ ...zeile(d), ...(d.stand === "erledigt" ? { punkte: punkteFuer({ ...d, tag }) } : {}) }));
  const belohnung = await tagesstand(tag).catch((e) => { log("Brett, Punkte:", (e as Error).message); return null; });
  // Die Matrix: alles, was heute zur Wahl steht, je Feld nach Rangfolge. Die drei stehen in ihrem Feld vorn, mit ihrer Nummer.
  const nr = new Map(blatt.dinge.map((id, i) => [id, i + 1]));
  const zeit = zeitAuf(tag), zurWahl = sortiert(alle, tag, zeit) as Ding[];
  const matrix = ([1, 2, 3, 4] as const).map((f) => {
    const hier = zurWahl.filter((d) => feld(d, tag) === f);
    const vorn = [...hier.filter((d) => nr.has(d.id)).sort((a, b) => nr.get(a.id)! - nr.get(b.id)!), ...hier.filter((d) => !nr.has(d.id))];
    return { feld: f, anzahl: hier.length, dinge: vorn.slice(0, IM_FELD).map((d) => ({ id: d.id, titel: d.titel, frist: festeZeit(d, tag, zeit) ? uhrKurz(d.um!) : fristKurz(d.faellig, tag), nr: nr.get(d.id) ?? 0 })) };
  });
  // Was als Nächstes nachrücken würde, nach der Rangfolge von jetzt
  const vergeben = new Set([...blatt.dinge, ...(blatt.fest ?? []), ...(blatt.geschafft ?? [])]);
  const naechstes = zurWahl.find((d) => !vergeben.has(d.id))?.titel ?? "";
  // Der nächste Termin, bei den dreien und je näher, desto weiter oben. In der Liste rechts steht, was heute noch kommt, auch aus
  // Mails. Das Morgengespräch bekommt den ganzen Tag (`termine_tag`): Sonst schriebe Alfred es nach jedem Termin neu
  const mitZeit = festeAufgaben(blatt, alle);
  const feste = tag === heute() ? terminKarten(mitZeit, blatt.kalender ?? [], await urteile(), await wegBekannt(), tag, Date.now(), await abgehakteZeiten(tag)) : [];
  return { tag, datum: datumLang(tag), um: blatt.um, dinge, feste, geschafft, matrix, offen: zurWahl.length, naechstes, 
    termine: termineMit(nochOffen(blatt.termine, blatt.kalender ?? [], Date.now()), zurWahl.filter((d) => festeZeit(d, tag, zeit))),
    termine_tag: termineMit(blatt.termine, (sortiert(alle, tag) as Ding[]).filter((d) => festeZeit(d, tag))), jetzt: blatt.jetzt ?? null, belohnung, uhr: Date.now() };
}

/** Woran das Brett merkt, dass sich etwas geändert hat: die letzte Änderung an einer Aufgabe, am Blatt und an der Vorarbeit.
 * Eine kleine Abfrage, die die Seite alle paar Sekunden stellt. So zeigt es einen Haken per Zuruf gleich und nicht erst eine Minute später. */
export async function stand(): Promise<{ stand: string }> {
  const r = await db.query(`SELECT concat_ws('|', (SELECT max(geaendert) FROM aufgabe), (SELECT count(*) FROM aufgabe),
    (SELECT geaendert FROM zustand WHERE schluessel = 'fokus'), (SELECT max(erstellt) FROM vorarbeit),
    (SELECT max(geaendert) FROM zustand WHERE schluessel IN ('angehalten', 'anzeige', 'anzeige_extra'))) AS stand`);
  return { stand: String(r.rows[0]?.stand ?? "") };
}

/** Einen Haken setzen oder zurücknehmen. Geht nur für das, was auf dem Brett steht. */
export async function haken(rohId: unknown, erledigt: unknown) {
  const id = Number(rohId);
  const blatt = await merkerLesen<Blatt>("fokus");
  if (!blatt || !aufDemBlatt(blatt, id)) throw new Hinweis(spr`Das steht nicht auf dem Brett.`);
  const stand = (await dingeMit([id]))[0]?.stand;
  if (erledigt === false) await hakenZurueck(id, "fokus");
  else if (stand === "offen") await aufgabeAendern(id, "erledigt", "fokus");   // schon abgehakt (z. B. in Telegram): nichts doppelt
  if (erledigt !== false && blatt.jetzt?.id === id) await merkerSetzen("fokus", { ...blatt, jetzt: null });
  return brett();   // ordnet das Blatt: Das Nächste rückt nach, oder ein wieder Geöffnetes kommt nach vorn
}

/** „Jetzt dran“: ein Ding als das markieren, woran Kim gerade sitzt. Ohne id (oder dasselbe noch einmal) ist keins mehr dran. */
export async function jetztDran(rohId: unknown) {
  const blatt = await blattLesen();
  if (rohId === null || rohId === undefined) {
    await merkerSetzen("fokus", { ...blatt, jetzt: null });
    return brett();
  }
  const id = Number(rohId);
  if (!Number.isInteger(id) || !blatt.dinge.includes(id)) throw new Hinweis(spr`Das steht nicht unter den dreien.`);
  const d = (await dingeMit([id]))[0];
  if (!d || d.stand !== "offen" || (d.verschoben_auf && d.verschoben_auf > blatt.tag)) throw new Hinweis(spr`Das ist nicht mehr offen.`);
  await merkerSetzen("fokus", { ...blatt, jetzt: blatt.jetzt?.id === id ? null : { id, seit: Date.now() } });
  return brett();
}

/** Einen Gedanken parken: Er geht an Alfred und taucht hier nicht auf. Einsortiert wird er beim nächsten Lauf. */
export async function parken(roh: unknown) {
  const text = String(roh ?? "").trim().slice(0, 2000);
  if (!text) throw new Hinweis(spr`Da steht noch nichts.`);
  await eintragSpeichern({ quelle: "notiz", quelle_id: `brett-${Date.now()}`, titel: text.split("\n")[0].slice(0, 120), absender: nutzerName(), datum: new Date(), text });
  return { ok: true };
}

/** Das Brett von Hand neu füllen: die drei neu aus dem, was jetzt offen ist. Geschafftes bleibt stehen. */
export async function neuFuellen() {
  await blattFuellen(heute(), true);
  return brett();
}
