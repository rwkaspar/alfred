// Die Rangfolge der "drei Dinge" rechnet der Code, nicht das Modell.
// Sie stützt sich auf Fälligkeit, Eisenhower-Feld, wie lange etwas schon liegt und wie oft es verschoben wurde.
// Reine Funktionen ohne Datenbank, damit sie prüfbar bleiben (rangfolge.test.ts).
import { plusTage, tageZwischen } from "./grundlagen.ts";

export type Kandidat = {
  id: number;
  art: string;
  titel: string;
  faellig: string | null;        // "JJJJ-MM-TT"
  wichtig: boolean;
  dringend: boolean;
  naechster_schritt: string;
  erstellt: string;              // Tag, an dem Alfred es angelegt hat
  verschoben: number;
  verschoben_auf: string | null;
  /** 3 hoch, 2 mittel, 1 niedrig. Fehlt sie, gilt wichtig = mittel. */
  wichtigkeit?: number | null;
  /** So viele Tage vor der Frist sollte es losgehen. Fehlt er, gilt einer aus der Dauer. */
  vorlauf_tage?: number | null;
  dauer_min?: number | null;
  /** faellig heißt „am“: an diesem Tag zu tun, vorher sinnlos (eine Frist ist etwas anderes als ein geplanter Tag). Kein Vorlauf, und vor dem
   * Tag steht es nicht zur Wahl. Sonst ist faellig eine Frist („bis“). */
  am_tag?: boolean | null;
  /** Nur mit am_tag: der geplante Tag, früher ginge auch. Sonst der früheste Tag. */
  vorziehbar?: boolean | null;
  /** Der Tag, für den Kim sie vorgezogen hat („Pack das auf heute“): An dem Tag steht sie vor allem anderen. */
  vorgezogen_auf?: string | null;
  /** Uhrzeit als HH:MM und wie viele Minuten vorher Alfred erinnert (zurzeit.ts): mehr als 0 heißt, zu dieser Zeit fängt etwas an. */
  um?: string | null;
  vorher_min?: number | null;
  /** Wessen Sache es ist, wenn nicht Kims: der Name aus der Anschrift (auswerten.ts). Leer oder fehlt = Kims. */
  fuer?: string | null;
};

/** Die Stufen des Vorlaufs, wie Alfred und Kim sie wählen. */
export const VORLAEUFE = [1, 3, 7, 14, 30];

/** Wie viele Tage vor der Frist es losgehen sollte (dauert eine Aufgabe eine Woche, darf sie nicht erst am Abgabetermin nach vorn kommen).
 * Hat Alfred nicht geschätzt: zwei Tage, bei einer langen Sache drei. Ein Termin hat keinen Vorlauf. */
export function vorlauf(k: Pick<Kandidat, "art" | "vorlauf_tage" | "dauer_min" | "am_tag">): number {
  if (k.art === "termin" || k.am_tag) return 0;
  if (k.vorlauf_tage && k.vorlauf_tage > 0) return k.vorlauf_tage;
  return (k.dauer_min ?? 0) >= 120 ? 3 : 2;
}

/** Ab welchem Tag es losgehen sollte. null = keine Frist. */
export const anfangen = (k: Pick<Kandidat, "art" | "faellig" | "vorlauf_tage" | "dauer_min" | "am_tag">): string | null =>
  k.faellig ? plusTage(k.faellig, -vorlauf(k)) : null;

/** Wie sehr es eilt. Das rechnet der Code aus Frist und Vorlauf, nicht das Modell (Daten rechnet es unzuverlässig):
 * 3 = jetzt dran (überfällig, heute fällig oder der Tag zum Anfangen ist da), 2 = bald (Anfangen in den nächsten drei Tagen,
 * oder jemand wartet auf Kim), 1 = hat Zeit. */
export function dringlichkeit(k: Kandidat, heute: string): 1 | 2 | 3 {
  if (k.faellig) {
    const tage = tageZwischen(heute, k.faellig), bisAnfang = tage - vorlauf(k);
    if (tage <= 0 || bisAnfang <= 0) return 3;
    if (bisAnfang <= 3) return 2;
  }
  return k.dringend ? 2 : 1;
}

/** Dringend im Sinn der Matrix: ab „bald“. */
export const istDringend = (k: Kandidat, heute: string): boolean => dringlichkeit(k, heute) >= 2;

/** Die Stufe der Wichtigkeit, auch für Aufgaben von vor den Stufen. */
export const stufe = (k: Pick<Kandidat, "wichtig" | "wichtigkeit">): number => k.wichtigkeit ?? (k.wichtig ? 2 : 1);

/** Eisenhower-Feld: 1 = wichtig und dringend, 2 = wichtig, 3 = dringend, 4 = weder noch. */
export function feld(k: Kandidat, heute: string): 1 | 2 | 3 | 4 {
  const d = istDringend(k, heute);
  return stufe(k) >= 2 ? (d ? 1 : 2) : (d ? 3 : 4);
}

/** Rechnet jemand zu der Uhrzeit mit Kim, ohne dass er dafür los muss (Telefonat, Videogespräch): So viele Minuten vorher erinnert
 * Alfred, und zur Uhrzeit noch einmal (auswerten.ts, ZEIT_FRAGE, und zurzeit.ts). */
export const WARTET_MIN = 15;
/** So viele Minuten vorher erinnert Alfred, wenn Kim zu etwas hin muss und keine Fahrzeit bekannt ist (Training, abholen). */
export const VORHER_MIN = 30;
/** Was das Modell zu etwas mit Uhrzeit sagt: Muss Kim dafür aus dem Haus, und rechnet jemand genau dann mit ihm? Beides kann
 * zugleich stimmen (Essen bei Oma), deshalb zwei Fragen statt einer Auswahl. Muss er los, geht das vor. */
export type Wo = { unterwegs?: boolean; wartet?: boolean };
export const artVon = (w: Wo): "ruf" | "weg" | "eigen" => (w.unterwegs ? "weg" : w.wartet ? "ruf" : "eigen");
export const VORHER = { weg: VORHER_MIN, ruf: WARTET_MIN, eigen: 0 };

/** Heute zu einer festen Uhrzeit, und jemand oder etwas wartet dann (Telefonat, Arzt, Kinder abholen). Das lässt sich nicht schieben,
 * alles andere schon. Sonst stünde ein Telefonat hinter drei überfälligen Dingen und nicht vorn auf dem Brett.
 * `jetzt` (HH:MM): Eine halbe Stunde nach der Uhrzeit ist ein Termin vorbei, eine Aufgabe („abholen“) wieder eine wie jede andere. */
export const festeZeit = (k: Pick<Kandidat, "art" | "faellig" | "verschoben_auf" | "um" | "vorher_min">, heute: string, jetzt = "00:00"): boolean =>
  !!k.um && (k.verschoben_auf ?? k.faellig) === heute && (k.art === "termin" || (k.vorher_min ?? 0) > 0) && minuten(jetzt) < minuten(k.um) + 30;
const minuten = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Ein Termin von heute, dessen Zeit um ist. Er lässt sich nicht mehr erledigen, also steht er nirgends mehr zur Wahl. Gälte das erst am
 * nächsten Tag, stünde er abends noch als Aufgabe unter den dreien. */
export const vorbei = (k: Pick<Kandidat, "art" | "faellig" | "verschoben_auf" | "um">, heute: string, jetzt = "00:00"): boolean =>
  k.art === "termin" && !!k.um && (k.verschoben_auf ?? k.faellig) === heute && minuten(jetzt) >= minuten(k.um) + 30;

const FELD_PUNKTE = { 1: 100, 2: 60, 3: 40, 4: 10 } as const;

export function punkte(k: Kandidat, heute: string, jetzt?: string): number {
  let p: number = FELD_PUNKTE[feld(k, heute)];
  // Was Kim selbst für heute vorgezogen hat, kommt vor allem, was Alfred nur schätzt
  if (k.vorgezogen_auf === heute) p += 300;
  // Was heute zu einer festen Uhrzeit anfängt, kommt vor allem, was auch eine Stunde später ginge, auch vor Überfälligem
  if (festeZeit(k, heute, jetzt)) p += 200;
  // Im selben Feld kommt das sehr Wichtige zuerst, vor dem nur Wichtigen
  if (stufe(k) >= 3) p += 20;
  if (k.faellig) {
    const tage = tageZwischen(heute, k.faellig), bisAnfang = tage - vorlauf(k);
    if (tage < 0) p += 80;            // überfällig
    else if (tage === 0) p += 70;     // heute
    else if (bisAnfang <= 0) p += 50; // der Tag zum Anfangen ist da
    else if (bisAnfang <= 3) p += 25;
  }
  // Was liegt, rutscht langsam nach oben (höchstens zwei Wochen zählen)
  p += Math.min(Math.max(tageZwischen(k.erstellt, heute), 0), 14) * 1.5;
  // Verschobenes kommt mit etwas Nachdruck zurück, aber nicht endlos
  p += Math.min(k.verschoben, 3) * 5;
  return p;
}

/** Was heute überhaupt zur Wahl steht: Aufgaben, Fristen und Termine, nicht auf später verschoben. Ohne `jetzt` zählt der ganze Tag
 * (die Morgennachricht, oder wenn Kim einen Termin hinterher noch abhaken will). */
export function zurWahl(liste: Kandidat[], heute: string, jetzt?: string): Kandidat[] {
  return liste.filter((k) =>
    !vorbei(k, heute, jetzt) &&
    ["aufgabe", "frist", "termin"].includes(k.art) &&
    !(k.verschoben_auf && k.verschoben_auf > heute) &&
    // „am“ einem Tag: erst an diesem Tag (danach bleibt es, bis es erledigt ist). Es sei denn, Kim hat sie selbst auf einen früheren
    // gelegt („Schieb die Kalibrierung auf Dienstag“, geplant war der Montag danach: Sie wäre am Dienstag nicht erschienen)
    !(k.am_tag && k.faellig !== null && k.faellig > heute && !(k.vorziehbar && (k.vorgezogen_auf === heute || (k.verschoben_auf !== null && k.verschoben_auf <= heute)))) &&
    // Die Sache eines anderen (ein Brief nur an die Partnerin): nicht auf Kims Brett
    !k.fuer &&
    // Termine erst am Tag selbst und am Tag davor zeigen, und nicht mehr, wenn ihr Tag vorbei ist (ein Termin ist nie „überfällig“)
    !(k.art === "termin" && k.faellig !== null && (tageZwischen(heute, k.faellig) > 1 || k.faellig < heute)));
}

/** Nach Punkten sortiert; bei Gleichstand das früher Fällige, dann das Ältere. */
export function sortiert(liste: Kandidat[], heute: string, jetzt?: string): Kandidat[] {
  return [...zurWahl(liste, heute, jetzt)].sort((a, b) =>
    punkte(b, heute, jetzt) - punkte(a, heute, jetzt) ||
    (a.faellig ?? "9999").localeCompare(b.faellig ?? "9999") ||
    a.id - b.id);
}

/** Höchstens drei Dinge für heute. Was zu einer festen Uhrzeit anfängt, zählt nicht dazu: Es hat auf dem Brett seine eigene Karte, die
 * mit der Zeit nach oben rückt (fokus.ts). Sonst stünden an einem Tag mit drei Terminen morgens nur Dinge vorn, die noch nicht gehen. */
export const dreiDinge = (liste: Kandidat[], heute: string, max = 3, jetzt?: string) =>
  sortiert(liste, heute, jetzt).filter((k) => !festeZeit(k, heute, jetzt)).slice(0, max);
