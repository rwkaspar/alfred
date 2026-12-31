// Aus jedem neuen Eintrag macht der Denker einen festen Datensatz (art, titel, faellig, wichtigkeit, dringend, vorlauf_tage, warum,
// naechster_schritt, dauer_min). Kims letzte Korrekturen gehen als Beispiele mit, auch an Stufe und Vorlauf: Alfred schätzt beides vor und
// lernt, wenn jemand anders priorisiert. Wann etwas eilt, rechnet der Code aus Frist und Vorlauf (rangfolge.ts), nicht das Modell. Steckt
// im Eingang ein Termin, auf den Kim sich vorbereiten muss, legt Alfred dazu eine zweite Aufgabe an. Will der Denker aus einer
// Mail oder einem Dokument eine Aufgabe machen, fragt Alfred ihn noch einmal eng, ob sie auf die Liste gehört (sonst wird zu viel zur
// Aufgabe, etwa die Meldung über eine neue Anmeldung).
import { TZ, db, datumLang, heute, kalenderBlock, wochentageIn, log, nutzerName, plusTage, fest, uhrzeit, spr } from "./grundlagen.ts";
import { tagGeprueft } from "./tagpruefung.ts";
import { denken, gespraechRunde, denkerAntwortet, entladen, MODELL, vortritt } from "./denker.ts";
import { artVon, VORHER, VORHER_MIN, VORLAEUFE, type Wo } from "./rangfolge.ts";
import { haushaltZeile } from "./vorstellung.ts";
import { regelBlock, regeln } from "./gedaechtnis.ts";
import { EIGENE_QUELLEN, istWiederholung, WIE_OFT, WIEDERHOLUNGEN } from "./wiederholung.ts";

export type Datensatz = {
  art: "aufgabe" | "frist" | "termin" | "info" | "ablage";
  titel: string; faellig: string; wichtig: boolean; dringend: boolean; warum: string; naechster_schritt: string;
  /** 3 hoch, 2 mittel, 1 niedrig. wichtig folgt daraus (ab 2). */
  wichtigkeit: number;
  /** So viele Tage vor der Frist anfangen, 0 = ohne Frist oder kein Vorlauf nötig */
  vorlauf_tage: number;
  /** Geschätzte Dauer in Minuten, 0 = keine Schätzung */
  dauer_min: number;
  /** Was für einen Termin im Eingang vorzubereiten ist, leer = nichts. Daraus wird eine zweite Aufgabe. */
  vorbereitung: string;
  /** Datum dieses Termins (JJJJ-MM-TT), leer = unbekannt */
  termin_am: string;
  /** Wie faellig gemeint ist, so wie das Modell es sagt: "bis" Frist, "am" an diesem Tag. */
  zum_datum?: string;
  /** true: faellig ist der Tag, an dem es zu tun ist, nicht eine Frist (kein Vorlauf, vorher nicht zur Wahl). */
  am_tag?: boolean;
  /** Nur mit am_tag: Es ist der geplante Tag, früher ginge auch („am“). Sonst geht es vorher nicht („erst“). */
  vorziehbar?: boolean;
  /** An wen der Eingang gerichtet ist (Name aus Anschrift oder Anrede), leer = steht nicht da. */
  an?: string;
  /** Wessen Sache es ist: "ich" (die des Menschen, für den Alfred arbeitet; das Modell nennt dafür seinen Namen), "gemeinsam" oder "andere". */
  fuer?: string;
  /** Wie oft sie sich wiederholt (wiederholung.ts), "" = einmalig. Gilt nur für Kims eigene Notizen (eintragAuswerten). */
  wiederholung?: string;
  /** Uhrzeit als HH:MM, "" = keine. Bei termin die Anfangszeit (zurzeit.ts erinnert daran). */
  uhrzeit?: string;
  /** Nur mit uhrzeit: nachfragen, bis Kim abgehakt hat (ZEIT_FRAGE). */
  nachhaken?: boolean;
  /** Nur mit uhrzeit: so viele Minuten vorher erinnern (0 = zur Uhrzeit, 30 = es beginnt dann, Kim muss vorher los). */
  vorher_min?: number;
};

const ARTEN = ["aufgabe", "frist", "termin", "info", "ablage"];
/** `tags`: "an_alfred", wenn Kim die Mail Alfred gegeben hat (analfred.ts). */
type Eintrag = { id: number; quelle: string; titel: string; absender: string; datum: Date; text: string; tags?: string[] | null };
/** Hat Kim diese Mail Alfred gegeben (weitergeleitet oder mit dem Label „Alfred“)? Dann ist es sein Auftrag (analfred.ts). */
export const anAlfred = (e: { tags?: string[] | null }) => !!e.tags?.includes("an_alfred");
/** Die Stufen der Schätzung. Grob reicht: Es geht darum, das Kurze vom Langen zu trennen. */
export const DAUERN = [5, 15, 30, 60, 120];
const SCHEMA = {
  type: "object",
  // "an" und "fuer": Bis dahin hatte das Formular kein Feld dafür, wessen Sache ein Brief ist. Ein Brief nur an die Partnerin
  // käme sonst als Frist auf Kims Brett. "an" steht im Alphabet vorn (erst lesen, an wen), "fuer" vor "titel" und "wichtigkeit"
  properties: {
    an: { type: "string" },
    art: { type: "string", enum: ARTEN },
    titel: { type: "string" },
    faellig: { type: "string" },
    wichtigkeit: { type: "integer", enum: [1, 2, 3] },
    dringend: { type: "boolean" },
    vorlauf_tage: { type: "integer", enum: [0, ...VORLAEUFE] },
    // Steht im Alphabet hinter "faellig": Erst das Datum, dann wie es gemeint ist
    // „bis“ oder „am“ heißt zum_datum und nicht faellig_ist: Ollama schreibt die Felder in der Reihenfolge des Alphabets,
    // und davor entschied das Modell, bevor es in "warum" den Grund aufgeschrieben hatte. In der Probe hielt es dann „Rechnung
    // überweisen“ und ein Geburtstagsgeschenk für einen Tag, an dem es dran ist, statt für eine Frist
    zum_datum: { type: "string", enum: ["bis", "am"] },
    // Der erste Wert ist der Name aus der Vorstellung (schema()), so wie er in den Regeln steht
    fuer: { type: "string", enum: ["Nutzer", "gemeinsam", "andere"] },
    warum: { type: "string" },
    naechster_schritt: { type: "string" },
    dauer_min: { type: "integer", enum: [0, ...DAUERN] },
    vorbereitung: { type: "string" },
    termin_am: { type: "string" },
    // Wiederholte Aufgaben auf Zuruf. Steht im Alphabet hinter "faellig" (das erste Mal) und "warum"
    wiederholung: { type: "string", enum: ["keine", ...WIEDERHOLUNGEN] },
    // Für die Erinnerung zur Uhrzeit (zurzeit.ts). Ohne das Feld ginge eine Uhrzeit verloren: Aufgaben hätten nur einen Tag
    uhrzeit: { type: "string" },
  },
  required: ["an", "art", "titel", "faellig", "zum_datum", "fuer", "wichtigkeit", "dringend", "vorlauf_tage", "warum", "naechster_schritt", "dauer_min", "vorbereitung", "termin_am", "wiederholung", "uhrzeit"],
};
/** Die Antwortform mit dem Namen aus der Vorstellung bei fuer: In den Regeln steht er, also muss das Modell ihn auch schreiben dürfen. */
const schema = () => ({ ...SCHEMA, properties: { ...SCHEMA.properties, fuer: { type: "string", enum: [nutzerName(), "gemeinsam", "andere"] } } });

const STUFEN_REGEL = fest`wichtigkeit: wie wichtig die Sache für Kim ist. Nur diese Werte:
3 = hoch: Bleibt es liegen, hat es spürbare Folgen: Geld (Rechnung, Mahnung, Vertrag, Steuer), Behörden, Gesundheit, die Kinder (Schule, Betreuung), Kunden.
2 = mittel: Sollte erledigt werden, die Folgen sind klein oder kommen später: Familie und Haushalt organisieren, Antworten an Bekannte, Besorgungen, Termine absprechen.
1 = niedrig: Kann, muss aber nicht: Angebote, Ideen, Vorschläge, Lesestoff.
Im Zweifel 2.`;

const VORLAUF_REGEL = fest`vorlauf_tage: nur wenn es eine Frist gibt und art aufgabe oder frist ist: wie viele Tage vorher Kim anfangen sollte, damit es ohne Hetze fertig wird. Arbeit, die sich über mehrere Tage zieht, und Wartezeiten (Lieferung, Antwort von anderen, einen Termin bekommen) zählen mit. Nur diese Werte:
1 = ein Handgriff, am Tag davor reicht (überweisen, kurz antworten, bestätigen).
3 = ein paar Tage Puffer (etwas bestellen, Unterlagen heraussuchen, ein Formular mit Nachweisen).
7 = etwa eine Woche (Arbeit über mehrere Tage, auf andere warten).
14 = zwei Wochen (größere Arbeit wie eine Steuererklärung oder einen Vortrag vorbereiten).
30 = ein Monat (Reisepass, Umzug, Anträge mit langer Bearbeitung).
Ohne Frist und bei termin, info und ablage 0.`;

const DAUER_REGEL = fest`dauer_min: wie lange Kim für die ganze Sache etwa braucht, in Minuten. Nur diese Werte:
5 = ein Handgriff (kurz antworten, überweisen, Termin bestätigen, etwas nachsehen).
15 = ein Anruf, ein Formular, eine Mail mit etwas Nachdenken.
30 = mehrere Schritte oder etwas heraussuchen und dann erledigen.
60 = eine Arbeit, für die man sich hinsetzen muss.
120 = ein halber Tag oder mehr.
Im Zweifel den kleineren Wert.`;

export const REGELN = fest`Du bist Alfred und sortierst Kims Eingang: Mails, Dokumente und seine eigenen Notizen.
Mach aus dem Eingang genau einen Datensatz als JSON.

art:
- aufgabe: Kim muss etwas tun (antworten, zahlen, anrufen, entscheiden, besorgen).
- frist: Es gibt ein festes Datum, bis zu dem etwas passieren muss (Zahlung, Kündigung, Anmeldung, Widerspruch).
- termin: Ein Ereignis mit Datum, bei dem Kim oder die Familie dabei ist.
- info: Wissenswert, aber es ist nichts zu tun.
- ablage: Belege, Bestätigungen, Versandmeldungen, Newsletter, Werbung, automatische Meldungen.

an: an wen der Eingang gerichtet ist: der Name aus Anschrift oder Anrede, so wie er dort steht. Steht keiner da, "".
fuer: wessen Sache es ist. "Kim": an Kim gerichtet, oder er muss etwas tun. "gemeinsam": betrifft den Haushalt, die Wohnung, gemeinsame Verträge oder ein Kind (Schule, Kita, Verein, Kinderarzt), auch wenn es nur an eine Person gerichtet ist. "andere": nur an eine andere erwachsene Person gerichtet und nur ihre eigene Sache (ihre Arbeit, ihre Versicherung, ihre Steuer, ihre Gesundheit, ihr Konto); Kim muss nichts tun. Bei Kims eigenen Notizen und seiner Aufgabenliste immer "Kim".
titel: höchstens 60 Zeichen. Sagt, was zu tun ist oder worum es geht. Ohne "Re:" und ohne Floskeln.
faellig: Datum als JJJJ-MM-TT, wenn im Text ein Datum oder eine Frist steht oder sich klar ergibt ("morgen", "bis Freitag", "am Dienstag"). Bei termin ist das der Tag des Termins. Sonst "".
${STUFEN_REGEL} Bei info und ablage 1.
dringend: true nur, wenn jemand auf eine Antwort oder Entscheidung von Kim wartet oder es ohne Datum sofort sein muss (etwas ist kaputt, jemand ist krank). Ein Datum allein macht nichts dringend: Wann es eilt, rechnet Alfred selbst aus faellig und vorlauf_tage. Sonst false.
${VORLAUF_REGEL}
warum: ein Satz mit dem konkreten Grund (Betrag, Datum, wer wartet).
zum_datum: wie das Datum gemeint ist. "bis": Es ist der späteste Tag, vorher erledigen geht und ist oft gut (zahlen, antworten, kündigen, abgeben, besorgen bis). "am": Es gehört an diesen Tag: Vorher ist es sinnlos (Müll rausstellen, jemanden abholen), oder es ist der Tag, den sich jemand dafür vorgenommen hat, und danach passiert nichts (an dem Tag einkaufen, am Samstag Rasen mähen, ein Vorhaben, das Kim in seiner eigenen Liste auf einen Tag gelegt hat). "bis" nur, wenn nach dem Tag etwas passiert (Mahnung, Gebühr, Frist verpasst, jemand wartet vergeblich, das Geschenk kommt zu spät). Ohne Datum "bis".
wiederholung: nur bei Kims eigenen Notizen (QUELLE: telegram oder notiz) und nur, wenn er sagt, dass sich die Sache wiederholt: "täglich" (jeden Tag), "wöchentlich" (jeden Montag, jede Woche, einmal die Woche), "zweiwöchentlich" (alle zwei Wochen, jeden zweiten Freitag), "monatlich" (jeden Monat, an jedem Ersten), "vierteljährlich" (alle drei Monate, jedes Quartal), "jährlich" (jedes Jahr). faellig ist dann das nächste Mal. Sonst und bei Mails und Dokumenten immer "keine".
uhrzeit: die Uhrzeit als HH:MM, wenn im Text steht, um wie viel Uhr es ist oder getan werden soll ("um 8" = 08:00, "15 Uhr" = 15:00, "halb drei" am Nachmittag = 14:30). Bei termin die Anfangszeit. Ohne Uhrzeit, bei info und ablage "".
naechster_schritt: der kleinste erste Handgriff, höchstens 8 Wörter, beginnt mit einem Verb. Bei info und ablage "".
${DAUER_REGEL} Bei termin, info und ablage 0.
vorbereitung: Steckt im Eingang ein Termin, auf den Kim sich vorbereiten muss, damit er gut läuft, steht hier in höchstens 60 Zeichen, was vorzubereiten ist ("Vorstellungsgespräch bei Firma X vorbereiten", "Unterlagen für den Steuerberater zusammenstellen"). Das gilt für: Vorstellungsgespräch, Prüfung, Vortrag, Präsentation, Verhandlung, Beratung oder Behördentermin mit Unterlagen. Es gilt auch, wenn die eigentliche Aufgabe etwas anderes ist, zum Beispiel den Termin zu bestätigen. Bei allen anderen Terminen (Arzt, Feier, Elternabend, Abholen, Sport, Lieferung) und wenn kein Termin im Eingang steckt: "". Im Zweifel "".
termin_am: nur wenn vorbereitung gefüllt ist: der Tag dieses Termins als JJJJ-MM-TT (bei art termin derselbe Tag wie faellig). Sonst "".

Im Zweifel zwischen aufgabe und ablage nimm ablage. Kim soll wenige, echte Dinge sehen.
Eine Notiz von Kim selbst (QUELLE: telegram oder notiz) ist fast immer aufgabe oder termin.
Eine Mail, die Kim an Alfred gegeben hat (QUELLE: mail, von Kim an Alfred gegeben), will er erledigt haben: aufgabe, frist oder termin, außer er schreibt selbst dazu, dass sie nur zur Info ist. Was er beim Weiterleiten über die Mail geschrieben hat, sind seine Worte an Alfred: Sie sagen, was zu tun ist und bis wann.
Ein Eintrag aus Kims eigener Aufgabenliste (QUELLE: aufgaben) ist immer aufgabe oder frist, nie ablage oder info.
Erfinde nichts. Was nicht im Text steht, lässt du weg.`;

/** Regeln, Kims eigene Regeln aus dem Gedächtnis und seine letzten Korrekturen. Das Datum steht am Ende, damit der Anfang gleich bleibt. */
async function system(): Promise<string> {
  const k = (await db.query(
    `SELECT k.was, k.vorher, a.titel, e.absender, e.quelle FROM korrektur k
     JOIN aufgabe a ON a.id = k.aufgabe_id LEFT JOIN eintrag e ON e.id = a.eintrag_id
     WHERE k.was IN ('unwichtig','wichtig','wichtigkeit','vorlauf','zum_datum') ORDER BY k.erstellt DESC LIMIT 10`)).rows;
  const beispiele = k.length
    ? fest`\n\nKim hat zuletzt korrigiert. Richte dich bei ähnlichen Eingängen danach:\n` +
      k.map((x) => `- „${x.titel}“${x.absender ? ` (von ${x.absender})` : ""}: ${korrekturText(x.was, x.vorher)}`).join("\n")
    : "";
  const tag = heute();
  // Wer im Haushalt lebt (Vorstellung): Daran erkennt das Modell, ob ein Brief an ein Kind (gemeinsam) oder an einen anderen
  // Erwachsenen (andere) geht. Ändert sich selten, steht also vorn, wo die Eingabe sich wiederholt
  const haushalt = await haushaltZeile();
  // Kims Regeln, sie haben immer Vorrang. Sie ändern sich selten und stehen deshalb vor den Korrekturen
  const eigene = regelBlock(await regeln());
  return `${REGELN}${haushalt ? `\n\n${haushalt}` : ""}${eigene ? `\n\n${eigene}` : ""}${beispiele}\n\nHeute ist ${datumLang(tag)} (${tag}).`;
}

/** Eine Korrektur als Beispiel fürs Modell, in seinen eigenen Feldern. */
export function korrekturText(was: string, vorher: { alt?: unknown; neu?: unknown } | null): string {
  if (was === "unwichtig") return "war unwichtig, gehört in die ablage";
  if (was === "wichtigkeit") return `du hattest wichtigkeit ${Number(vorher?.alt) || 2}, richtig war ${Number(vorher?.neu) || 2}`;
  if (was === "vorlauf") return `du hattest vorlauf_tage ${Number(vorher?.alt) || 0}, richtig war ${Number(vorher?.neu) || 0}`;
  if (was === "zum_datum") return `du hattest ${zumDatumFelder(vorher?.alt)}, richtig war ${zumDatumFelder(vorher?.neu)}`;
  return "war wichtig";
}

/** Wie ein gespeichertes Datum gemeint ist: "bis" (Frist), "am" (geplanter Tag, früher ginge auch) oder "erst" (frühester Tag). */
export const zumDatum = (a: { am_tag?: boolean | null; vorziehbar?: boolean | null }) => (!a.am_tag ? "bis" : a.vorziehbar ? "am" : "erst");
/** Dasselbe in den Worten des Modells. */
export const zumDatumFelder = (w: unknown) =>
  w === "am" ? `zum_datum "am" (früher ginge auch)` : w === "erst" ? `zum_datum "am" (früher geht es nicht)` : `zum_datum "bis"`;

/** Woher Kim selbst schreibt. Daraus wird immer eine Aufgabe, ohne Gegenprobe. */
const EIGENE = new Set(["notiz", "telegram", "aufgaben"]);

/** Welcher Nachteil Kim droht, wenn er den Eingang liegen lässt. Das Modell nennt nur die Art, der Code entscheidet daraus.
 * Ein Ja oder Nein direkt vom Modell reichte nicht: „Verpasst die Chance“ (Werbung für einen Workshop, Newsletter) galt ihm als Nachteil. */
export const NACHTEILE = ["geld", "frist", "termin", "wartet", "sicherheit", "dienst", "chance", "keiner"] as const;
/** Damit gehört etwas immer auf die Liste, auch wenn ein Link zum Bestätigen darin steht (eine Einladung „bitte bestätige den Termin“). */
const ECHT = new Set(["geld", "frist", "termin", "wartet"]);
/** Damit nur, wenn es kein Code oder Bestätigungslink ist, den Kim gerade selbst ausgelöst hat. */
const SONST = new Set(["sicherheit", "dienst"]);
/** `code`: Die Mail bringt nur einen Code, einen Bestätigungslink oder die Meldung über eine Anmeldung, die Kim gerade selbst ausgelöst
 * hat. Als eigene Frage, weil das Modell bei „Bestätige deine Adresse“ sonst „dann geht das Konto nicht“ dachte und es für einen Nachteil hielt.
 * Sie zählt aber nicht gegen Geld, Fristen, Termine und Menschen, die warten: Bei einer Einladung, die über einen Link zu bestätigen ist,
 * sagt das Modell auch „code“. */
export type Gegenprobe = { absender: string; code: boolean; folge: string; nachteil: (typeof NACHTEILE)[number] };
export const aufDieListe = (g: Gegenprobe) => ECHT.has(g.nachteil) || (SONST.has(g.nachteil) && g.code !== true);

/** Die enge Frage, ob ein Punkt auf Kims Liste gehört. Felder in der Reihenfolge des Alphabets: Erst überlegt das Modell, wer schreibt und
 * was passiert, wenn Kim den Eingang liegen lässt, dann nennt es die Art des Nachteils. Die allgemeine Regel „Im Zweifel ablage“ reichte
 * nicht: Anmeldemeldungen, Einmal-Codes, Bestätigungslinks und Werbung wurden trotzdem zu Aufgaben. Gelten Fristen nur bei „Behörde,
 * Vertrag, Versicherung, Bank oder Arbeit“, wird eine Anmeldung mit Stichtag als verpasste Gelegenheit abgelegt.
 * 14 erfundene Mails: vorher 11, jetzt 13 richtig, Werbung mit Stichtag bleibt draußen. */
export const LISTE_FRAGE = (titel: string) => fest`RÜCKFRAGE: Alfred will daraus diesen Punkt für Kims Liste machen: „${titel}“. Auf die Liste gehört nur, was Kim wirklich etwas angeht. Antworte als JSON in einer Zeile:
"absender": wer das geschrieben hat, in höchstens fünf Wörtern ("ein Mensch persönlich", "Behörde", "Firma mit Rechnung", "automatische Meldung", "Newsletter", "Werbung").
"code": true, wenn der Eingang nur kommt, weil Kim gerade selbst etwas angestoßen hat, und nur einen Code, einen Link zum Bestätigen (seiner Adresse, eines Kontos, eines Abos oder Alarms) oder die Meldung über eine Anmeldung bringt. Das erledigt Kim gleich selbst. Sonst false.
"folge": was Kim passiert, wenn er den Eingang einfach liegen lässt, in höchstens zwölf Wörtern.
"nachteil": die Art dieser Folge, genau eins:
geld = er zahlt drauf oder verliert Geld (Rechnung, Mahnung, Gebühr, Guthaben).
frist = eine Frist läuft ab bei jemandem, mit dem Kim schon zu tun hat (Behörde, Vertrag, Versicherung, Bank, Arbeit, Schule oder Betreuung der Kinder, Verein, Hausverwaltung). Auch eine Anmeldung oder ein Formular, das sie von ihm bis dahin brauchen.
termin = ein Termin, zu dem Kim geht oder persönlich eingeladen ist.
wartet = ein Mensch wartet auf Kims Antwort oder Zuarbeit.
sicherheit = seine Geräte, Konten oder Daten sind in Gefahr (fremder Zugriff, Sicherheitslücke).
dienst = etwas, das Kim betreibt oder nutzt, funktioniert dann nicht mehr.
chance = er verpasst nur eine Gelegenheit, die jemand vielen anbietet: ein Angebot, ein Rabatt mit Stichtag, eine Stelle aus einem Alarm, Newsletter oder von Fremden, eine Veranstaltung, für die er nicht angemeldet ist, eine Umfrage, Benachrichtigungen, ein Profil.
keiner = es passiert nichts.`;
const LISTE_SCHEMA = {
  type: "object",
  properties: { absender: { type: "string" }, code: { type: "boolean" }, folge: { type: "string" }, nachteil: { type: "string", enum: NACHTEILE } },
  required: ["absender", "code", "folge", "nachteil"],
};

/** Ginge es auch vor dem Tag? Eine eigene, enge Frage nach dem Einordnen, nur bei „am“: Was jedes Jahr für Januar in der Liste steht, geht
 * im Dezember oft noch gar nicht. Im großen Formular sagte das Modell dazu fast immer dasselbe: als drittes Wort neben „bis“ und „am“ immer
 * „am“ (es hatte in "warum" schon „am Montag“ geschrieben), als Ja-Nein-Feld immer nein, auch mit einem Feld für den Grund davor. Erst der
 * Grund, dann die Antwort (Alphabet). */
export const FRUEHER_FRAGE = (titel: string, tag: string) => fest`RÜCKFRAGE: Alfred hat daraus „${titel}“ gemacht, für ${datumLang(tag)}. Ginge das auch schon vor diesem Tag? Antworte als JSON in einer Zeile:
"bindet": in höchstens zwölf Wörtern, was die Sache an genau diesen Tag bindet. Bindet sie nichts: "nichts, der Tag ist nur dafür vorgesehen".
"frueher": "ja", wenn man es auch vorher erledigen könnte, weil nichts es an den Tag bindet (ein Vorhaben, das jemand auf den Tag gelegt hat). "nein", wenn es vorher nicht geht oder sinnlos ist (Müll rausstellen, jemanden abholen, etwas kommt erst an dem Tag an, beginnt oder wird freigeschaltet, Unterlagen eines Jahres gibt es erst nach seinem Ende).`;
const FRUEHER_SCHEMA = {
  type: "object", properties: { bindet: { type: "string" }, frueher: { type: "string", enum: ["ja", "nein"] } }, required: ["bindet", "frueher"],
};
/** Wiederholt es sich wirklich? Eine eigene, enge Frage, nur wenn das Modell im großen Formular eine Wiederholung sah. In der Probe wurde
 * aus „Nächste Woche wieder zum Friseur gehen“ „wöchentlich“: „wieder“ heißt dort „noch einmal“. Erst der Beleg aus
 * Kims Worten, dann die Antwort (Alphabet). */
export const WIEDER_FRAGE = (titel: string, wie: string) => fest`RÜCKFRAGE: Alfred will daraus „${titel}“ machen und es ${wie} wiederkommen lassen. Antworte als JSON in einer Zeile:
"beleg": die Wörter aus Kims Notiz, die sagen, wie oft er es tun will, wörtlich und höchstens acht Wörter. Steht dort nichts dazu: "".
"haeufigkeit": "regelmaessig", wenn Kim es immer wieder tun will (jeden Montag, alle zwei Wochen, jeden Monat, immer mittwochs). "einmal", wenn es um ein einziges Mal geht, auch wenn er es schon früher getan hat (wieder, nochmal, mal wieder, nächste Woche).`;
const WIEDER_SCHEMA = {
  type: "object", properties: { beleg: { type: "string" }, haeufigkeit: { type: "string", enum: ["einmal", "regelmaessig"] } }, required: ["beleg", "haeufigkeit"],
};
/** Ohne Antwort gilt „einmal“: Eine Aufgabe, die nicht wiederkommt, schadet weniger als eine, die jede Woche ungefragt wiederkommt. */
async function wiederholtSich(sys: string, eingabe: string, d: Datensatz): Promise<boolean> {
  if (!istWiederholung(d.wiederholung)) return false;
  try { return (await denken<{ haeufigkeit?: string }>(sys, `${eingabe}\n\n${WIEDER_FRAGE(d.titel, WIE_OFT[d.wiederholung])}`, WIEDER_SCHEMA, 60, 80)).haeufigkeit === "regelmaessig"; }
  catch (f) { log("Rückfrage Wiederholung:", (f as Error).message); return false; }
}

/** Erinnerung zur Uhrzeit (zurzeit.ts): Soll Alfred nachfragen, bis Kim abgehakt hat, und erinnert er zur Uhrzeit oder vorher?
 * Bei wichtigen Routinen wie Tabletten fragt Alfred nach, ob sie erledigt sind, statt nur einmal zu erinnern. */
// Probe mit 12 erfundenen Notizen: „Vergessen hat Folgen“ gab „Oma anrufen“ und „Pflanzen gießen“ Nachfragen, „nicht mehr
// gutzumachen, nachholen?“ nahm sie der Tablette (später nachholbar). Gefragt wird, was passiert, wenn es heute ganz ausfällt: 24 von 24
// „jemand_wartet“ kam dazu (ein verabredetes Telefonat galt als „zur_zeit“). Erst der Ort, dann der Zeitpunkt (Alphabet):
// Ohne „ort“ hielt das Modell einen Elternabend in der Schule für etwas, zu dem Kim nicht hin muss
// Darum zwei Fragen (unterwegs, wartet) statt „vorher / jemand_wartet / zur_zeit“, und beim Ort keine Beispiele mehr. Klausur, Stammtisch
// und Gottesdienst galten als „jemand wartet“ oder „zur Zeit“, dieselbe Schwäche wie bei den Kalenderterminen (verabredet.ts)
export const ZEIT_FRAGE = (titel: string, um: string) => fest`RÜCKFRAGE: Alfred erinnert Kim an „${titel}“, Uhrzeit ${um}. Antworte als JSON in einer Zeile:
"folge": was passiert, wenn es an diesem Tag ganz ausfällt, höchstens zwölf Wörter.
"nachfragen": "bis_erledigt", wenn es an diesem Tag auf jeden Fall geschehen muss: für Kims Gesundheit (ein Medikament), weil ein Kind, ein Tier oder ein Mensch darauf angewiesen ist, weil an diesem Tag eine Frist abläuft oder etwas verfällt, oder weil Kim ausdrücklich will, dass Alfred dranbleibt. "einmal", wenn es ohne Schaden auch später oder am nächsten Tag geht (eine Nachricht schreiben, etwas besorgen, aufräumen).
"ort": wo das stattfindet, höchstens fünf Wörter. Steht es nicht da, überleg, wo so etwas normalerweise stattfindet.
"unterwegs": true, wenn Kim für diesen Ort aus dem Haus muss. false, wenn es bei ihm zu Hause, vor der Haustür, am Telefon oder am Bildschirm ist.
"wartet": true, wenn jemand zu genau dieser Uhrzeit mit ihm rechnet (ein verabredetes Telefonat, ein Videogespräch, jemand ruft ihn an oder kommt zu ihm). false, wenn niemand auf die Uhrzeit wartet (eine Tablette nehmen, von sich aus jemanden anrufen, etwas rausstellen).`;
const ZEIT_SCHEMA = {
  type: "object",
  properties: { folge: { type: "string" }, nachfragen: { type: "string", enum: ["bis_erledigt", "einmal"] }, ort: { type: "string" }, unterwegs: { type: "boolean" }, wartet: { type: "boolean" } },
  required: ["folge", "nachfragen", "ort", "unterwegs", "wartet"],
};
/** Wie viele Minuten vorher Alfred erinnert (VORHER in rangfolge.ts). Den Weg rechnet das Losgehen (losgehen.ts) nur bei Kalenderterminen
 * mit Adresse; hier gibt es keine, also eine feste halbe Stunde. Wartet jemand, sagt er es zur Uhrzeit noch einmal (zurzeit.ts). Ohne Antwort: einmal erinnern, zur Uhrzeit. Bei termin nie nachfragen: Einen Termin hakt niemand ab. */
export async function zeitArt(sys: string, eingabe: string, d: Datensatz): Promise<{ nachhaken: boolean; vorher_min: number }> {
  if (!d.uhrzeit) return { nachhaken: false, vorher_min: 0 };
  try {
    const w = await denken<Wo & { nachfragen?: string }>(sys, `${eingabe}\n\n${ZEIT_FRAGE(d.titel, d.uhrzeit)}`, ZEIT_SCHEMA, 60, 140);
    return { nachhaken: d.art !== "termin" && w.nachfragen === "bis_erledigt", vorher_min: VORHER[artVon(w)] };
  } catch (f) { log("Rückfrage Uhrzeit:", (f as Error).message); return { nachhaken: false, vorher_min: d.art === "termin" ? VORHER_MIN : 0 }; }
}

/** Ohne Antwort gilt „geht nicht früher“: Alfred bietet den Tag dann nie zum Vorziehen an. */
async function frueherGinge(sys: string, eingabe: string, d: Datensatz): Promise<boolean> {
  try { return (await denken<{ frueher?: string }>(sys, `${eingabe}\n\n${FRUEHER_FRAGE(d.titel, d.faellig)}`, FRUEHER_SCHEMA, 60, 80)).frueher === "ja"; }
  catch (f) { log("Rückfrage früher:", (f as Error).message); return false; }
}

/** Kein Nachteil heißt: kein Punkt für die Liste, nur abgelegt. Keine Antwort heißt: Es bleibt, wie der Denker es sortiert hat. */
export function gegenprobeAnwenden(d: Datensatz, g: Gegenprobe | null): Datensatz {
  if (!g || aufDieListe(g)) return d;
  return { ...d, art: "ablage", wichtig: false, wichtigkeit: 1, dringend: false, vorlauf_tage: 0, naechster_schritt: "", dauer_min: 0, vorbereitung: "", termin_am: "" };
}

/** Braucht dieser Datensatz die Gegenprobe? Nur Aufgaben, Fristen und Termine aus Mails und Dokumenten, die Kims Sache sind. */
export const brauchtGegenprobe = (quelle: string, d: Datensatz) => !EIGENE.has(quelle) && ["aufgabe", "frist", "termin"].includes(d.art)
  && !fuerAndere(quelle, d);

/** Wessen Sache es ist, wenn nicht Kims: der Name, an den es gerichtet ist (oder „jemand anderes“). Leer = Kims oder gemeinsam.
 * Was Kim selbst notiert hat, ist immer seins. */
export function fuerAndere(quelle: string, d: Datensatz): string {
  if (EIGENE.has(quelle) || d.fuer !== "andere") return "";
  return d.an || "jemand anderes";
}

async function listeGegenprobe(sys: string, eingabe: string, titel: string): Promise<Gegenprobe | null> {
  try { return await denken<Gegenprobe>(sys, `${eingabe}\n\n${LISTE_FRAGE(titel)}`, LISTE_SCHEMA, 60, 120); }
  catch (f) { log("Gegenprobe zur Liste:", (f as Error).message); return null; }
}

// Bei Paperless ist das Feld der Korrespondent, nicht unbedingt der Absender: Manche tragen dort die Person ein, die das Dokument betrifft.
// Bis dahin stand es als „VON“ da
const vonZeile = (e: Eintrag) => e.quelle === "paperless"
  ? `KORRESPONDENT (in Paperless eingetragen, oft der Absender, manchmal die Person, die es betrifft): ${e.absender || "-"}`
  : `VON: ${e.absender || "-"}`;
// Bei Kims eigenen Notizen und Mails, die er Alfred gegeben hat, steht ein Kalender dabei: Aus „Jeden zweiten Freitag“ machte das Modell in
// der Probe einen
// Donnerstag, und bei einer Wiederholung bliebe der falsche Tag für immer. Den Tag nennt es so selbst. Bei allem anderen steht der Kalender
// dabei, sobald ein Wochentag vorkommt: Ohne ihn wurde aus „am Dienstag“ in einer Mail oft der Tag davor
const mitKalender = (e: Eintrag) => EIGENE_QUELLEN.includes(e.quelle) || anAlfred(e) || wochentageIn(`${e.titel} ${e.text.slice(0, 6000)}`).length > 0;
const eingabeZu = (e: Eintrag, frueher = "") => `QUELLE: ${e.quelle}${anAlfred(e) ? fest`, von Kim an Alfred gegeben` : ""}\n${vonZeile(e)}\nDATUM: ${heute(e.datum)}\nBETREFF: ${e.titel}\n\n${e.text.slice(0, 6000)}`
  + `${frueher ? `\n\n${frueher}` : ""}${mitKalender(e) ? `\n\n${kalenderBlock(heute(e.datum))}` : ""}`;

/** Derselbe Punkt stand schon einmal in Kims Liste, etwa jedes Jahr im Januar. Wie das Datum damals gemeint war, sieht das Modell sonst
 * nicht, und Kims Umstellen von damals wäre bis zum nächsten Mal aus den Beispielen gerutscht (es gehen nur die letzten zehn mit). Nur aus
 * der eigenen Liste: Dort kommt Wiederkehrendes so wieder. */
export function frueherText(f: { faellig: string; zum_datum: string; erledigt: string | null; vom_nutzer: boolean } | null): string {
  if (!f) return "";
  return `FRÜHER SCHON IN DER LISTE: derselbe Punkt, damals mit Datum ${f.faellig}${f.erledigt ? `, erledigt am ${f.erledigt}` : ""}. `
    + `Damals: ${zumDatumFelder(f.zum_datum)}${f.vom_nutzer ? fest` (so hat Kim es selbst eingestellt)` : ""}.`;
}
async function frueher(e: Eintrag): Promise<{ text: string; nutzer: string | null }> {
  if (e.quelle !== "aufgaben" || !e.titel.trim()) return { text: "", nutzer: null };
  const r = (await db.query(
    `SELECT to_char(a.faellig, 'YYYY-MM-DD') AS faellig, a.am_tag, a.vorziehbar, to_char(a.erledigt_am AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS erledigt,
            EXISTS (SELECT 1 FROM korrektur k WHERE k.aufgabe_id = a.id AND k.was = 'zum_datum') AS vom_nutzer
     FROM aufgabe a JOIN eintrag x ON x.id = a.eintrag_id
     WHERE x.quelle = 'aufgaben' AND x.id <> $1 AND lower(btrim(x.titel)) = lower(btrim($2)) AND a.faellig IS NOT NULL
     ORDER BY a.faellig DESC LIMIT 1`, [e.id, e.titel]).catch((f) => { log("Früher in der Liste:", (f as Error).message); return { rows: [] }; })).rows[0];
  if (!r) return { text: "", nutzer: null };
  return { text: frueherText({ faellig: r.faellig, zum_datum: zumDatum(r), erledigt: r.erledigt, vom_nutzer: r.vom_nutzer }), nutzer: r.vom_nutzer ? zumDatum(r) : null };
}

/** Wie das Datum gemeint ist, so wie Kim es beim selben Punkt früher selbst eingestellt hat: Sein Wort gilt. In der Probe
 * las das Modell „so hat Kim es selbst eingestellt: früher geht es nicht“ und sagte trotzdem, früher ginge es (0 von 2). */
export function mitZumDatum(d: Datensatz, wie: string): Datensatz {
  if (!d.faellig || (d.art !== "aufgabe" && d.art !== "frist")) return d;
  const am_tag = wie === "am" || wie === "erst";
  return { ...d, am_tag, vorziehbar: wie === "am", art: am_tag && d.art === "frist" ? "aufgabe" : d.art, vorlauf_tage: am_tag ? 0 : d.vorlauf_tage };
}

/** War die Uhrzeit schon vorbei, als die Mail kam? Kims eigene Worte zählen nicht dazu: Sie gelten, wie sie sind. */
export const schonVorbei = (d: Datensatz, e: Pick<Eintrag, "quelle" | "datum">): boolean =>
  !!d.uhrzeit && !!d.faellig && !EIGENE.has(e.quelle) && `${d.faellig} ${d.uhrzeit}` <= `${heute(e.datum)} ${uhrzeit(e.datum)}`;

/** Dann ist entweder zu dieser Zeit etwas geschehen („Anmeldung um 02:08 bemerkt“), oder jemand schreibt abends „ruf mich um 8 an“ und meint
 * den nächsten Morgen. Das Modell sieht beim Einordnen nur den Tag der Mail und kann es nicht wissen. Eine eigene Frage nur für diesen Fall
 * lässt die Einordnung aller anderen Mails, wie sie ist. */
export const DANACH_FRAGE = (titel: string, um: string, kam: string, danach: string) => fest`Eine Mail an Kim kam um ${kam} Uhr an. Darin steht die Uhrzeit ${um} Uhr, es geht um „${titel}“. Als die Mail kam, war ${um} Uhr an diesem Tag schon vorbei.
Bittet die Mail Kim, am nächsten Tag (${danach}) um ${um} Uhr etwas zu tun oder irgendwo zu sein?
JA, wenn jemand mit ${um} Uhr den nächsten Tag meint, auch wenn er den Tag nicht dazuschreibt.
NEIN, wenn um ${um} Uhr schon etwas geschehen ist (bemerkt, begonnen, fehlgeschlagen, geliefert, erstellt), wenn es um einen vergangenen Tag geht oder wenn du es nicht erkennst.
Antworte mit genau einem Wort: JA oder NEIN.`;
async function meintDanach(d: Datensatz, e: Eintrag): Promise<boolean> {
  if (d.faellig !== heute(e.datum)) return false;
  try {
    const r = await gespraechRunde([{ role: "system", content: DANACH_FRAGE(d.titel, d.uhrzeit!, uhrzeit(e.datum), datumLang(plusTage(d.faellig, 1))) },
      { role: "user", content: `VON: ${e.absender || "-"}\nBETREFF: ${e.titel}\n\n${e.text.slice(0, 3000)}` }], [], 30, 6, () => {}, 0);
    return /^\W*ja\b/i.test(r.text);
  } catch (f) { log("Rückfrage nächster Tag:", (f as Error).message); return false; }
}
/** Was mit einer vergangenen Uhrzeit geschieht: am nächsten Tag, oder sie fällt weg, sonst würde Alfred sofort erinnern und stundenlang
 * nachfragen. Der Anfang eines vergangenen Termins bleibt stehen. */
export const uhrzeitDanach = (d: Datensatz, danach: boolean): Datensatz =>
  danach ? { ...d, faellig: plusTage(d.faellig, 1) } : d.art === "termin" ? d : { ...d, uhrzeit: "" };

/** Einen Eintrag einordnen, ohne etwas zu speichern: der Datensatz und, falls gefragt, die Gegenprobe. */
export async function einordnen(e: Eintrag, sys?: string): Promise<{ d: Datensatz; g: Gegenprobe | null }> {
  const s = sys ?? await system();
  const vorher = await frueher(e);
  const eingabe = eingabeZu(e, vorher.text);
  const gelesen = await denken<Datensatz>(s, eingabe, schema()), satz = `${e.titel} ${e.text.slice(0, 6000)}`;
  for (const feld of ["faellig", "termin_am"] as const) if (typeof gelesen[feld] === "string") gelesen[feld] = await tagGeprueft(gelesen[feld], satz, feld === "termin_am" ? "der Termin" : String(gelesen.titel || e.titel), 60);
  const erst = pruefen(mitTitel(gelesen, e));
  // Eine Wiederholung nur aus Kims eigenen Worten (wiederholung.ts), und nur, wenn die enge Rückfrage sie bestätigt
  const bestaetigt = !!erst.wiederholung && EIGENE_QUELLEN.includes(e.quelle) && await wiederholtSich(s, eingabe, erst);
  // Einen Termin hakt niemand ab, also käme nach ihm nie der nächste. Das Modell nannte „Am Samstag Rasen mähen“ einen Termin. Was Kim
  // regelmäßig selbst tut, wird deshalb eine Aufgabe an dem Tag
  const roh: Datensatz = !bestaetigt ? { ...erst, wiederholung: "" }
    : erst.art === "termin" ? { ...erst, art: "aufgabe", am_tag: !!erst.faellig, vorziehbar: false, vorlauf_tage: 0, vorbereitung: "", termin_am: "" } : erst;
  const mitTag = vorher.nutzer ? mitZumDatum(roh, vorher.nutzer) : roh.am_tag ? { ...roh, vorziehbar: await frueherGinge(s, eingabe, roh) } : roh;
  const mitUhr = schonVorbei(mitTag, e) ? uhrzeitDanach(mitTag, await meintDanach(mitTag, e)) : mitTag;
  const d: Datensatz = mitUhr.uhrzeit ? { ...mitUhr, ...(await zeitArt(s, eingabe, mitUhr)) } : mitUhr;
  // Eine Mail, die Kim Alfred gegeben hat, geht ihn an: Das hat er damit gesagt
  if (anAlfred(e) || !brauchtGegenprobe(e.quelle, d)) return { d, g: null };
  const g = await listeGegenprobe(s, eingabe, d.titel);
  if (g && !aufDieListe(g)) log(`Eintrag ${e.id}: keine Aufgabe für die Liste (Gegenprobe)`);
  return { d: gegenprobeAnwenden(d, g), g };
}

/** Offene Aufgaben aus Mails und Dokumenten noch einmal gegenprüfen (für die, die vor der Gegenprobe kamen). Was nicht auf die Liste
 * gehört, wird abgelegt, nicht gelöscht. Ausgenommen: was Kim selbst als wichtig markiert hat, und Vorbereitungen auf Termine. */
export async function listeNachpruefen(max = 80): Promise<{ id: number; titel: string; g: Gegenprobe }[]> {
  const offen = (await db.query(
    `SELECT a.id, a.titel, e.id AS eid, e.quelle, e.titel AS betreff, e.absender, e.datum, e.text FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id
     WHERE a.stand = 'offen' AND a.art IN ('aufgabe','frist','termin') AND NOT (e.quelle = ANY($2::text[]))
       AND NOT ('an_alfred' = ANY(e.tags))
       AND a.warum NOT LIKE 'Vorbereitung für:%'
       AND NOT EXISTS (SELECT 1 FROM korrektur k WHERE k.aufgabe_id = a.id AND k.was IN ('wichtig','wichtigkeit','vorlauf'))
     ORDER BY a.id DESC LIMIT $1`, [max, [...EIGENE]])).rows;
  const sys = await system();
  const weg: { id: number; titel: string; g: Gegenprobe }[] = [];
  for (const a of offen) {
    await vortritt();
    const g = await listeGegenprobe(sys, eingabeZu({ id: a.eid, quelle: a.quelle, titel: a.betreff, absender: a.absender, datum: a.datum, text: a.text }), a.titel);
    if (!g || aufDieListe(g)) continue;
    if ((await db.query("UPDATE aufgabe SET stand = 'abgelegt', geaendert = now() WHERE id = $1 AND stand = 'offen'", [a.id])).rowCount) weg.push({ id: a.id, titel: a.titel, g });
  }
  return weg;
}

/** Nur die festen Stufen gelten. Alles andere heißt: keine Schätzung. */
export const dauerStufe = (wert: unknown): number => (DAUERN.includes(Number(wert)) ? Number(wert) : 0);
/** Die Stufe der Wichtigkeit. Fehlt sie oder stimmt sie nicht: aus dem alten wichtig (mittel oder niedrig). */
export const wichtigkeitStufe = (wert: unknown, wichtig = false): number => ([1, 2, 3].includes(Number(wert)) ? Number(wert) : wichtig ? 2 : 1);
/** Lässt das Modell den Titel leer, gilt der des Eintrags: An einem fehlenden Titel soll nichts scheitern, was sonst eingeordnet ist. */
export const mitTitel = (d: Datensatz, e: Pick<Eintrag, "titel" | "text">): Datensatz =>
  (String(d.titel ?? "").trim() ? d : { ...d, titel: (e.titel || e.text).replace(/\s+/g, " ").trim() });

/** Nur die festen Stufen des Vorlaufs gelten, sonst keiner. */
export const vorlaufStufe = (wert: unknown): number => (VORLAEUFE.includes(Number(wert)) ? Number(wert) : 0);

export function pruefen(d: Datensatz): Datensatz {
  if (!ARTEN.includes(d.art)) throw new Error("unbekannte art " + d.art);
  const titel = String(d.titel ?? "").trim().slice(0, 120);
  if (!titel) throw new Error("kein titel");
  const datum = (wert: unknown) => (typeof wert === "string" && /^\d{4}-\d{2}-\d{2}$/.test(wert) && !Number.isNaN(Date.parse(wert)) ? wert : "");
  // Dasselbe noch einmal ist keine Vorbereitung ("Termin bestätigen" und dazu "Termin bestätigen")
  const gleich = (s: string) => s.toLowerCase().replace(/[^a-zäöüß0-9]+/g, " ").trim();
  const roh = String(d.vorbereitung ?? "").trim().slice(0, 120);
  const vorbereitung = d.art === "info" || d.art === "ablage" || gleich(roh) === gleich(titel) ? "" : roh;
  const tun = d.art === "aufgabe" || d.art === "frist";
  const faellig = datum(d.faellig);
  // „am“: an diesem Tag zu tun, also kein Vorlauf. Ob es auch vorher ginge, fragt einordnen() eigens (FRUEHER_FRAGE)
  const am_tag = tun && !!faellig && d.zum_datum === "am";
  const vorziehbar = am_tag && !!d.vorziehbar;
  // Ein Tag, an dem es dran ist, ist keine Frist. Das Modell sagte bei einem Datum oft art "frist" und erst danach, wie es gemeint ist
  // (die Felder kommen in der Reihenfolge des Alphabets). Der Code macht beides stimmig, sonst sprach Alfred von einer Frist
  const art = am_tag && d.art === "frist" ? "aufgabe" : d.art;
  const wichtigkeit = d.art === "info" || d.art === "ablage" ? 1 : wichtigkeitStufe(d.wichtigkeit, !!d.wichtig);
  const an = String(d.an ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const fuer = d.fuer === "andere" ? "andere" : d.fuer === "gemeinsam" ? "gemeinsam" : "ich";
  return { art, titel, faellig, wichtig: wichtigkeit >= 2, wichtigkeit, dringend: !!d.dringend, an, fuer,
    vorlauf_tage: tun && faellig && !am_tag ? vorlaufStufe(d.vorlauf_tage) : 0, am_tag, vorziehbar,
    warum: String(d.warum ?? "").trim().slice(0, 300), naechster_schritt: String(d.naechster_schritt ?? "").trim().slice(0, 120),
    dauer_min: tun ? dauerStufe(d.dauer_min) : 0,
    vorbereitung, termin_am: vorbereitung ? datum(d.termin_am) : "",
    // Auch bei einem Termin: Was Kim regelmäßig selbst tut, macht einordnen() zur Aufgabe an dem Tag
    wiederholung: (tun || d.art === "termin") && istWiederholung(d.wiederholung) ? d.wiederholung : "",
    uhrzeit: tun || d.art === "termin" ? uhrzeitAus(d.uhrzeit) : "" };
}

/** Eine Uhrzeit als HH:MM, oder "", wenn es keine gültige ist ("8:00" wird "08:00", "24:00" und "8 Uhr" gelten nicht). */
export function uhrzeitAus(wert: unknown): string {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(String(wert ?? ""));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return "";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

/** Bis wann die Vorbereitung fertig sein soll: am Tag vor dem Termin, frühestens heute. Ohne Datum hat sie keine Frist.
 * null heißt: Der Termin ist schon vorbei, eine Vorbereitung braucht es nicht mehr. */
export function vorbereitungBis(termin: string, tag: string): string | null {
  if (!termin) return "";
  if (termin < tag) return null;
  const davor = plusTage(termin, -1);
  return davor < tag ? tag : davor;
}

/** Einen Eintrag auswerten und als Aufgabe speichern. Gibt die neue Aufgabe zurück.
 * `vorbereitung_id` ist die zweite Aufgabe, falls Alfred eine Vorbereitung angelegt hat, und `vorbereitung_bis` ihre Frist. */
export async function eintragAuswerten(e: Eintrag, sys?: string): Promise<Datensatz & { id: number; vorbereitung_id: number | null; vorbereitung_bis: string }> {
  let { d } = await einordnen(e, sys);
  // Eine Wiederholung nur aus Kims eigenen Worten (wiederholung.ts). Ohne Datum fängt die Reihe heute an
  const wiederholung = EIGENE_QUELLEN.includes(e.quelle) && istWiederholung(d.wiederholung) ? d.wiederholung : "";
  d = { ...d, wiederholung, ...(wiederholung && !d.faellig ? { faellig: heute(), am_tag: true, vorlauf_tage: 0 } : {}) };
  // Eine Uhrzeit ohne Tag („um 15 Uhr Paket abholen“) meint heute, und wenn die Zeit schon vorbei ist, morgen
  if (d.uhrzeit && !d.faellig && d.art !== "info" && d.art !== "ablage") {
    d = { ...d, faellig: d.uhrzeit > uhrzeit() ? heute() : plusTage(heute(), 1), am_tag: d.art !== "termin", vorlauf_tage: 0 };
  }
  const abgelegt = d.art === "info" || d.art === "ablage";
  const fuer = anAlfred(e) ? "" : fuerAndere(e.quelle, d);
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    // Neu ausgewertet (geänderter Eintrag): den alten offenen Datensatz ersetzen, Erledigtes bleibt
    await c.query("DELETE FROM aufgabe WHERE eintrag_id = $1 AND stand IN ('offen','abgelegt')", [e.id]);
    const r = await c.query(
      `INSERT INTO aufgabe (eintrag_id, art, titel, faellig, wichtigkeit, dringend, vorlauf_tage, warum, naechster_schritt, dauer_min, stand, modell, am_tag, fuer, vorziehbar, wiederholung,
         um, nachhaken, vorher_min)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
      [e.id, d.art, d.titel, d.faellig || null, d.wichtigkeit, d.dringend, d.vorlauf_tage, d.warum, d.naechster_schritt, d.dauer_min || null, abgelegt ? "abgelegt" : "offen", MODELL, !!d.am_tag, fuer, !!d.vorziehbar,
        abgelegt ? null : d.wiederholung || null, !abgelegt && d.uhrzeit ? d.uhrzeit : null, !abgelegt && !!d.nachhaken, !abgelegt ? d.vorher_min ?? 0 : 0]);
    // Die Vorbereitung auf einen Termin als zweite Aufgabe. Nicht bei Punkten aus Kims eigener Aufgabenliste (ein Haken dort gilt
    // dem Punkt selbst), nicht für vergangene Termine, und nicht noch einmal, wenn Kim sie schon abgehakt oder gestrichen hat.
    let vorbereitung_id: number | null = null;
    const bis = vorbereitungBis(d.termin_am || (d.art === "termin" ? d.faellig : ""), heute());
    if (d.vorbereitung && !abgelegt && !fuer && e.quelle !== "aufgaben" && bis !== null) {
      const schon = await c.query("SELECT 1 FROM aufgabe WHERE eintrag_id = $1 AND stand IN ('erledigt','verworfen') AND warum LIKE 'Vorbereitung für:%'", [e.id]);
      if (!schon.rowCount) {
        vorbereitung_id = (await c.query(
          `INSERT INTO aufgabe (eintrag_id, art, titel, faellig, wichtigkeit, dringend, warum, naechster_schritt, stand, modell)
           VALUES ($1,'aufgabe',$2,$3,$4,false,$5,'','offen',$6) RETURNING id`,
          [e.id, d.vorbereitung, bis || null, Math.max(d.wichtigkeit, 2), `Vorbereitung für: ${d.titel}`.slice(0, 300), MODELL])).rows[0].id;
      }
    }
    await c.query("UPDATE eintrag SET ausgewertet = now() WHERE id = $1", [e.id]);
    await c.query("COMMIT");
    return { ...d, id: r.rows[0].id, vorbereitung_id, vorbereitung_bis: bis ?? "" };
  } catch (f) {
    await c.query("ROLLBACK");
    throw f;
  } finally {
    c.release();
  }
}

/** Offene Aufgaben, die noch keine Schätzung haben (von vor der Einführung), in einem Rutsch nachschätzen.
 * Das Modell bekommt nur Titel, nächsten Schritt und Grund, nicht das Original. */
export async function dauerNachschaetzen(max = 40): Promise<number> {
  const ohne = (await db.query(
    `SELECT id, titel, naechster_schritt, warum FROM aufgabe
     WHERE stand = 'offen' AND art IN ('aufgabe','frist') AND dauer_min IS NULL ORDER BY id DESC LIMIT $1`, [max])).rows;
  let n = 0;
  for (let i = 0; i < ohne.length; i += 10) {
    const teil = ohne.slice(i, i + 10);
    const eingabe = teil.map((a) => `id ${a.id}: ${a.titel}${a.naechster_schritt ? ` | erster Schritt: ${a.naechster_schritt}` : ""}${a.warum ? ` | ${a.warum}` : ""}`).join("\n");
    const r = await denken<{ schaetzungen: { id: number; dauer_min: number }[] }>(
      fest`Du bist Alfred und schätzt für Kims offene Aufgaben, wie lange jede dauert.\n${DAUER_REGEL}\nGib für jede id genau eine Schätzung zurück.`,
      eingabe,
      { type: "object", required: ["schaetzungen"], properties: { schaetzungen: { type: "array", items: {
        type: "object", required: ["id", "dauer_min"], properties: { id: { type: "integer" }, dauer_min: { type: "integer", enum: DAUERN } } } } } },
      180, 600);
    for (const s of r.schaetzungen ?? []) {
      if (!teil.some((a) => a.id === s.id) || !dauerStufe(s.dauer_min)) continue;
      n += (await db.query("UPDATE aufgabe SET dauer_min = $2 WHERE id = $1 AND dauer_min IS NULL", [s.id, dauerStufe(s.dauer_min)])).rowCount ?? 0;
    }
  }
  return n;
}

/** Offene Aufgaben ohne Vorlauf (von vor den Stufen, oder selbst eingetragen) nachschätzen: Stufe und Vorlauf.
 * Die Stufe bleibt, wo Kim selbst etwas gesagt hat (eigener Eintrag oder Korrektur): Sein Wort zählt. */
export async function stufenNachschaetzen(max = 40): Promise<number> {
  const ohne = (await db.query(
    `SELECT a.id, a.titel, a.naechster_schritt, a.warum, a.faellig::text AS faellig,
       (a.modell = 'nutzer' OR EXISTS (SELECT 1 FROM korrektur k WHERE k.aufgabe_id = a.id AND k.was IN ('wichtig','unwichtig','wichtigkeit'))) AS nutzer
     FROM aufgabe a WHERE a.stand = 'offen' AND a.art IN ('aufgabe','frist') AND a.vorlauf_tage IS NULL ORDER BY a.id DESC LIMIT $1`, [max])).rows;
  let n = 0;
  for (let i = 0; i < ohne.length; i += 8) {
    const teil = ohne.slice(i, i + 8);
    await vortritt();
    const eingabe = teil.map((a) => `id ${a.id}: ${a.titel}${a.naechster_schritt ? ` | erster Schritt: ${a.naechster_schritt}` : ""}${a.warum ? ` | ${a.warum}` : ""} | ${a.faellig ? `Frist ${a.faellig}` : "ohne Frist"}`).join("\n");
    const r = await denken<{ schaetzungen: { id: number; vorlauf_tage: number; wichtigkeit: number }[] }>(
      fest`Du bist Alfred und schätzt für Kims offene Aufgaben, wie wichtig jede ist und wie viel Vorlauf sie vor ihrer Frist braucht.\n${STUFEN_REGEL}\n${VORLAUF_REGEL}\nGib für jede id genau eine Schätzung zurück, als JSON in einer Zeile.`,
      eingabe,
      { type: "object", required: ["schaetzungen"], properties: { schaetzungen: { type: "array", items: {
        type: "object", required: ["id", "vorlauf_tage", "wichtigkeit"],
        properties: { id: { type: "integer" }, vorlauf_tage: { type: "integer", enum: [0, ...VORLAEUFE] }, wichtigkeit: { type: "integer", enum: [1, 2, 3] } } } } } },
      180, 600);
    for (const s of r.schaetzungen ?? []) {
      const a = teil.find((x) => x.id === s.id);
      if (!a) continue;
      const vorlauf = a.faellig ? vorlaufStufe(s.vorlauf_tage) : 0;
      n += (await db.query(
        `UPDATE aufgabe SET vorlauf_tage = $2, wichtigkeit = CASE WHEN $3 THEN wichtigkeit ELSE $4 END WHERE id = $1 AND vorlauf_tage IS NULL`,
        [a.id, vorlauf, a.nutzer, wichtigkeitStufe(s.wichtigkeit, true)])).rowCount ?? 0;
    }
  }
  if (n) log(`Stufen nachgeschätzt: ${n}`);
  return n;
}

/** So oft versucht Alfred, einen Eintrag einzuordnen. */
const VERSUCHE = 3;

/** Was auf die Liste kommt, wenn Alfred einen Eintrag nicht einordnen kann. Den Betreff nennt er nicht: Ob die Sache vertraulich ist, weiß
 * er ja gerade nicht, und die Liste steht auch auf dem Brett. Was Kim selbst notiert hat, steht mit den eigenen Worten da. */
export function selbstAnsehen(e: Pick<Eintrag, "quelle" | "titel" | "text">): string {
  const eigen = (e.titel || e.text).replace(/\s+/g, " ").trim().slice(0, 200);
  if (EIGENE.has(e.quelle) && eigen) return eigen;
  return e.quelle === "paperless" ? spr`Ein Dokument ansehen, das ich nicht einordnen konnte` : spr`Eine Mail ansehen, die ich nicht einordnen konnte`;
}

/** Alfred gibt nie still auf: Was er nicht einordnen kann, legt er Kim hin. */
async function hinlegen(e: Eintrag): Promise<void> {
  await db.query(
    `INSERT INTO aufgabe (eintrag_id, art, titel, wichtigkeit, warum, stand, modell)
     SELECT $1, 'aufgabe', $2, 2, $3, 'offen', $4 WHERE NOT EXISTS (SELECT 1 FROM aufgabe WHERE eintrag_id = $1)`,
    [e.id, selbstAnsehen(e), "Ich habe es dreimal versucht und weiß nicht, was hier zu tun ist.", MODELL]);
  log(`Eintrag ${e.id}: nicht einzuordnen, liegt jetzt auf der Liste`);
}

/** Liegt etwas Neues, das noch nicht einsortiert ist? */
export async function neuesDa(): Promise<boolean> {
  return !!(await db.query("SELECT 1 FROM eintrag WHERE ausgewertet IS NULL AND vorfilter IS NULL AND versuche < $1 LIMIT 1", [VERSUCHE])).rowCount;
}

/** Alle neuen Einträge auswerten, Neuestes zuerst. Antwortet der Denker nicht, hört der Lauf auf, und es zählt nicht als Versuch: Sonst gälte
 * eine Mail nach drei Ausfällen des KI-Rechners als erledigt, ohne dass jemand sie gelesen hat. */
export async function auswerten(max = 150, minuten = 40) {
  const offen: Eintrag[] = (await db.query(
    `SELECT id, quelle, titel, absender, datum, text, tags FROM eintrag
     WHERE ausgewertet IS NULL AND vorfilter IS NULL AND versuche < $2 ORDER BY datum DESC LIMIT $1`, [max, VERSUCHE])).rows;
  // `neu`: die Nummern der neuen Aufgaben (auch die Vorbereitungen), damit Alfred Dringendes gleich melden kann
  const zahlen = { offen: offen.length, ausgewertet: 0, aufgaben: 0, abgelegt: 0, fehler: 0, sekunden: 0, geschaetzt: 0, neu: [] as number[] };
  /** Fehlende Schätzungen nachholen. Nur wenn es welche gibt, wird der Denker dafür geweckt. */
  const schaetzen = async () => {
    try { zahlen.geschaetzt = await dauerNachschaetzen(); }
    catch (f) { log("Dauer nachschätzen:", (f as Error).message); }
    try { zahlen.geschaetzt += await stufenNachschaetzen(); }
    catch (f) { log("Stufen nachschätzen:", (f as Error).message); }
  };
  if (!offen.length) {
    await schaetzen();
    if (zahlen.geschaetzt) await entladen();
    return zahlen;
  }
  const sys = await system();
  const start = Date.now();
  let inFolge = 0;
  for (const e of offen) {
    if (Date.now() - start > minuten * 60_000) break;
    await vortritt();      // spricht gerade jemand mit Alfred, wartet das Einsortieren
    try {
      const d = await eintragAuswerten(e, sys);
      zahlen.ausgewertet++;
      if (d.art === "info" || d.art === "ablage") zahlen.abgelegt++; else { zahlen.aufgaben++; zahlen.neu.push(d.id); }
      if (d.vorbereitung_id) zahlen.neu.push(d.vorbereitung_id);
      inFolge = 0;
    } catch (f) {
      zahlen.fehler++;
      log(`Auswertung Eintrag ${e.id}:`, (f as Error).message);
      const da = await denkerAntwortet();
      if (da) {
        const n = (await db.query("UPDATE eintrag SET versuche = versuche + 1 WHERE id = $1 RETURNING versuche", [e.id])).rows[0]?.versuche ?? 0;
        if (n >= VERSUCHE) await hinlegen(e);
      }
      if (!da || ++inFolge >= 3) { await entladen(); throw new Error(`Denker antwortet nicht (${zahlen.ausgewertet} von ${offen.length} geschafft)`); }
    }
  }
  await schaetzen();
  zahlen.sekunden = Math.round((Date.now() - start) / 1000);
  await entladen();
  return zahlen;
}
