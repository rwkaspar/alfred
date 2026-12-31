// Was Alfred aus einer Nachricht macht, unabhängig vom Kanal (Telegram oder die eigene Chat-Seite).
// Dazu die Schnittstelle der Chat-Seite: Verlauf lesen, schreiben, eine Taste drücken.
import { anfangen, spaeter } from "./anstupsen.ts";
import { schonLos } from "./losgehen.ts";
import { anhalten, angehaltenSatz, haltTaste, haltTasten, morgens, naechsterMorgen, weiter, weiterSatz } from "./anhalten.ts";
import { wartendErledigen } from "./abschicken.ts";
import { bauTaste, istBauTaste } from "./selbstbau.ts";
import { db, env, heute, log, nutzerName, spr } from "./grundlagen.ts";
import { eintragSpeichern } from "./einlesen.ts";
import { eintragAuswerten } from "./auswerten.ts";
import { aufgabeAendern, dingNr, hakenZurueck, faelligText, morgenText, offenText, planRechnen, tasten, type Was } from "./tagesplan.ts";
import { Hinweis } from "./einrichten.ts";
import { letzte, merken, tastenWeg, type Taste } from "./verlauf.ts";
import { ABHAKEN, befehl, fragtModell, fuersOhr, ganzeSaetze, istFrage, passtZu, stichworte, wartetAufAntwort } from "./sprechweise.ts";
import { morgenErzaehlen, QUELLEN_ZEILE, WARTESAETZE, type Wechsel } from "./auskunft.ts";
import { antworten, vorwaermen } from "./kern.ts";
import { beiLautstaerke, musikGleich } from "./satellit.ts";
import { vortritt } from "./denker.ts";
import { aufZuruf } from "./vorarbeit.ts";
import { standSetzen } from "./uebersicht.ts";
import { trennen } from "./zwilling.ts";
import { pause, PAUSE_MIN } from "./zurzeit.ts";
import * as sprache from "./sprache.ts";
import { beenden as auftragBeenden } from "./dauerauftrag.ts";
import * as gedaechtnis from "./gedaechtnis.ts";

export const HILFE = spr`Ich bin Alfred. Morgens um 6 schicke ich dir höchstens drei Dinge für heute, abends um 8 den Rückblick.

• Schreib mir einfach, was dir einfällt („Morgen Oma anrufen“). Ich mache eine Aufgabe daraus.
• Frag mich etwas („Wann ist der Elternabend?“). Ich antworte aus deinen Aufgaben und Unterlagen.
• Was du mir über dich erzählst, merke ich mir. Sag mir einfach, wenn ich etwas wieder vergessen soll.
• Abhaken: Taste unter der Nachricht oder „1 erledigt“, „2 morgen“, „3 unwichtig“.
• /heute zeigt den Plan noch einmal, /offen alles Offene.
• Mails an mich: Leite sie an deine Gmail-Adresse mit „+alfred“ vor dem @ weiter, oder gib ihnen in Gmail das Label „Alfred“. Ich kümmere mich dann darum.
• /anhalten: Ich melde mich bis morgen früh nicht von selbst und erledige nichts von selbst. /weiter hebt das auf.`;

export const NICHT_VERSTANDEN = spr`Das habe ich nicht verstanden. Sag es bitte noch einmal, oder schreib es mir.`;

const h = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const WAS: Record<string, Was> = { e: "erledigt", m: "morgen", u: "unwichtig" };
const QUITTUNG: Record<Was, string> = { erledigt: "Erledigt ✅", morgen: spr`Kommt morgen wieder ➡️`, unwichtig: "Ist raus ✖️" };

export type Antwort = (text: string, tasten?: Taste[][]) => Promise<unknown>;
/** Woher eine Nachricht kommt: unter welcher Kennung sie gespeichert wird und wie dieser Kanal den Plan von heute zeigt. */
export type Woher = {
  quelle: string; quelle_id: string; datum?: Date; kanal: string; heute?: () => Promise<unknown>;
  /** Für Kanäle, die sprechen: bekommt jeden Satz, sobald er feststeht. `antwort` sagt, ob Alfred damit auf eine Frage antwortet
   * (dann bleibt das Gespräch offen) oder nur eine Notiz bestätigt. */
  satz?: (satz: string, antwort: boolean) => void;
  /** Die Zeile im Verlauf, in der dieser Satz steht. */
  zeile?: number | null;
};

/** Eine Taste unter einer Nachricht ("e:12"). Gibt die Quittung zurück, oder null, wenn es die Aufgabe nicht mehr gibt.
 * Was nur einmal gilt (eine Mail senden, einspielen), verliert danach seine Taste auf allen Wegen. */
export async function tasteDruecken(daten: string, kanal: string): Promise<{ id: string; quittung: string } | null> {
  const r = await druecken(daten, kanal);
  if (r?.id || !r) await tastenWeg(daten);
  return r;
}

async function druecken(daten: string, kanal: string): Promise<{ id: string; quittung: string } | null> {
  const [kuerzel, id] = daten.split(":");
  // „später“ unter einer Erinnerung (anstupsen.ts): zwei Stunden Ruhe für diese Sache, sonst bleibt alles, wie es ist
  if (kuerzel === "s" && /^\d+$/.test(id ?? "")) {
    const titel = await spaeter(Number(id));
    return titel ? { id, quittung: spr`Kommt in zwei Stunden wieder ⏰ ${titel}` } : null;
  }
  // Eine Antwort, die Alfred in Telegram bereitgelegt hat (abschicken.ts): „senden“ oder „in Entwürfe“
  if ((kuerzel === "v" || kuerzel === "w") && /^\d+-[0-9a-z]+$/.test(id ?? "")) {
    try {
      const q = await wartendErledigen(id, kuerzel === "v" ? "senden" : "entwurf");
      return q ? { id, quittung: q } : null;
    } catch (e) {
      log("Abschicken:", (e as Error).message);
      return { id, quittung: spr`Das ging gerade nicht. Der Text liegt weiter bereit, versuch es gleich noch einmal.` };
    }
  }
  // „bin schon los“ unter einer Losgeh-Erinnerung (losgehen.ts): keine zweite für diesen Termin
  if (kuerzel === "l" && /^[0-9a-f]{10}$/.test(id ?? "")) {
    return (await schonLos(id)) ? { id, quittung: spr`Gute Fahrt 🚗` } : null;
  }
  // Bauen, Einspielen, Zurücknehmen unter einem Bauwunsch (selbstbau.ts). Ging es nicht (der Baumeister läuft nicht), bleiben die Tasten
  if (istBauTaste(kuerzel) && /^\d+$/.test(id ?? "")) {
    const r = await bauTaste(kuerzel, Number(id));
    return r ? { id: r.ok ? id : "", quittung: r.quittung } : null;
  }
  // „Weiter“ oder „Bis ich Bescheid sage“ unter der Antwort aufs Anhalten (anhalten.ts)
  if (kuerzel === "h") {
    const q = await haltTaste(id ?? "", kanal);
    return q ? { id: id!, quittung: q } : null;
  }
  // „Doch auf die Liste“ unter der Bestätigung einer Mail an Alfred, die er abgelegt hat (analfred.ts). Wie „Auf die Liste“ in der
  // Aufgabenliste: Es zählt als Beispiel für „war wichtig“
  if (kuerzel === "o" && /^\d+$/.test(id ?? "")) {
    const z = (await db.query("SELECT titel, stand FROM aufgabe WHERE id = $1", [Number(id)])).rows[0];
    if (!z) return null;
    if (z.stand !== "abgelegt") return { id, quittung: spr`Steht schon auf der Liste 📋 ${z.titel}` };
    await standSetzen({ id: Number(id), was: "offen" });
    return { id, quittung: spr`Steht jetzt auf der Liste 📋 ${z.titel}` };
  }
  // „Nicht mehr nötig“ unter der Nachricht zu einem Dauerauftrag (dauerauftrag.ts)
  if (kuerzel === "x" && /^\d+$/.test(id ?? "")) {
    const text = await auftragBeenden(id);
    return text ? { id, quittung: spr`Gut, das lasse ich ab jetzt` } : null;
  }
  // „in 15 Min“ unter einer Erinnerung zur Uhrzeit (zurzeit.ts): Sie kommt in einer Viertelstunde wieder
  if (kuerzel === "n" && /^\d+$/.test(id ?? "")) {
    const titel = await pause(Number(id));
    return titel ? { id, quittung: spr`Kommt in ${PAUSE_MIN} Minuten wieder ⏰ ${titel}` } : null;
  }
  // „war etwas anderes“ unter „Auch abgehakt“ (zwilling.ts): wieder offen, und dieses Paar fragt Alfred nicht mehr
  if (kuerzel === "z" && /^\d+-\d+$/.test(id ?? "")) {
    const [offen, fertig] = id.split("-").map(Number);
    const titel = await trennen(offen, fertig);
    if (!titel) return null;
    await hakenZurueck(offen, kanal);
    return { id, quittung: spr`Wieder offen ↩️ ${titel}` };
  }
  // „fang an“ oder „mach weiter“: Alfred fragt in 15 Minuten nach und hält bis dahin still
  if (kuerzel === "a" && /^\d+$/.test(id ?? "")) {
    const titel = await anfangen(Number(id));
    return titel ? { id, quittung: spr`Los geht's ▶️ Ich frag in 15 Minuten nach: ${titel}` } : null;
  }
  const was = WAS[kuerzel];
  const titel = was && /^\d+$/.test(id ?? "") ? await aufgabeAendern(Number(id), was, kanal) : null;
  return titel ? { id, quittung: `${QUITTUNG[was]} ${titel}` } : null;
}

/** Der Plan von heute als Nachricht, ohne ihn neu festzuschreiben. */
export async function planZeigen(antwort: Antwort) {
  const tag = heute();
  const { dinge, termine, sonst } = await planRechnen(tag);
  await antwort(morgenText(tag, termine, dinge, sonst), tasten(dinge, tag));
}

const EINSORTIEREN_NACH_MS = 6000;

/** Ein freier Satz wird eine Notiz. Alfred sortiert sie gleich ein und sagt, was er daraus gemacht hat. */
async function brainDump(text: string, antwort: Antwort, woher: Woher) {
  const { id } = await eintragSpeichern({
    quelle: woher.quelle, quelle_id: woher.quelle_id, titel: text.split("\n")[0].slice(0, 120), absender: nutzerName(), datum: woher.datum ?? new Date(), text,
  });
  try {
    // Wer gesprochen hat, hat „Notiert“ schon gehört. Sagt er gleich noch etwas, geht das vor: Das Einsortieren belegt das Modell
    // sonst für einige Sekunden, und die nächste Antwort müsste dahinter warten
    if (woher.satz) { await new Promise((r) => setTimeout(r, EINSORTIEREN_NACH_MS)); await vortritt(); }
    const e = (await db.query("SELECT id, quelle, titel, absender, datum, text FROM eintrag WHERE id = $1", [id])).rows[0];
    if (!e) return;   // Kim hat die Notiz inzwischen zurückgenommen („Lösch das wieder“)
    const d = await eintragAuswerten(e);
    // Alfred arbeitet die neue Aufgabe gleich vor (bei der nächsten Runde) und schreibt in Telegram, wenn er etwas vorbereitet hat
    if (env("VORARBEIT", "aus") === "an" && (d.art === "aufgabe" || d.art === "frist")) aufZuruf(d.id);
    const frist = faelligText(d.faellig || null, heute(), d);
    // Braucht ein Termin Vorbereitung, hat Alfred dazu eine zweite Aufgabe angelegt und sagt das gleich
    const fristDazu = d.vorbereitung_id ? faelligText(d.vorbereitung_bis || null, heute()) : "";
    const dazu = d.vorbereitung_id ? `\nDazu: <b>${h(d.vorbereitung)}</b>${fristDazu ? ` · ${fristDazu}` : ""}` : "";
    if (d.art === "info" || d.art === "ablage") await antwort(spr`Notiert, ohne Aufgabe: <b>${h(d.titel)}</b>`);
    else await antwort(`Notiert: <b>${h(d.titel)}</b>${frist ? ` · ${frist}` : ""}${dazu}`, [[
      { text: "✅ erledigt", callback_data: `e:${d.id}` }, { text: spr`✖️ doch nicht`, callback_data: `u:${d.id}` }]]);
  } catch (e) {
    log("Brain Dump später auswerten:", (e as Error).message);
    await antwort(spr`Notiert. Einsortieren kann ich es gerade nicht, das hole ich beim nächsten Lauf nach.`);
  }
  // Das Einsortieren hat dem Modell etwas anderes zu lesen gegeben. Kommt gleich die nächste Frage, soll es seinen Anfang schon wieder kennen
  void vorwaermen();
}

// Das laufende Gespräch je Kanal, wenn Alfred eine Frage beantwortet hat. Was Kim kurz danach sagt, gehört zum Gespräch: Alfred geht darauf
// ein, statt blind eine Notiz daraus zu machen. Nach zwei Minuten oder nach etwas anderem ist das vorbei. Alfred behält die letzten Wechsel
// des Gesprächs, nicht nur den letzten: Worum es geht, steht oft im ersten: „Wann kommt der Sperrmüll?“, dann „Erinnere mich dran“, Alfred
// fragt nach der Uhrzeit, und bei „Am Abend vorher.“ muss er noch wissen, dass es um den Sperrmüll geht
const NACHFRAGE_MS = 120_000;
const GESPRAECH_WECHSEL = 4;
const zuletzt = new Map<string, { wechsel: Wechsel[]; um: number }>();

/** Läuft auf diesem Kanal gerade ein Gespräch, auf das sich der nächste Satz beziehen kann? Zurück kommt der letzte Wechsel,
 * die davor stehen in `frueher`. */
export function imGespraech(kanal: string): Wechsel | null {
  const w = zuletzt.get(kanal);
  if (!w || Date.now() - w.um >= NACHFRAGE_MS || !w.wechsel.length) return null;
  const letzter = w.wechsel[w.wechsel.length - 1];
  return { frage: letzter.frage, antwort: letzter.antwort, frueher: w.wechsel.slice(0, -1) };
}

/** Alfred hat geantwortet: Das Gespräch geht weiter, mit dem, was davor schon war. */
export function gespraechWeiter(kanal: string, davor: Wechsel | null, frage: string, antwort: string, jetzt = Date.now()) {
  const bisher = davor ? [...(davor.frueher ?? []), { frage: davor.frage, antwort: davor.antwort }] : [];
  zuletzt.set(kanal, { wechsel: [...bisher, { frage, antwort }].slice(-GESPRAECH_WECHSEL), um: jetzt });
}

/** Die Fragen des Gesprächs bis hierher, für eine Notiz mitten im Gespräch: Sie ist ohne das Gespräch nicht zu verstehen. */
const fragenBisher = (davor: Wechsel) => [...(davor.frueher ?? []), davor].map((w) => w.frage).join(" / ");

/** Hat Alfred aus einem Satz gerade eine Notiz gemacht, nimmt „Vergiss das“ auch die zurück: Eine Aufgabe ist raus (wie „doch nicht“),
 * eine Notiz ohne Aufgabe wird gelöscht. Nur für Notizen der letzten zehn Minuten mit genau diesem Wortlaut. */
async function notizZurueck(satz: string, kanal: string): Promise<string> {
  const e = (await db.query(
    `SELECT id FROM eintrag WHERE quelle IN ('notiz','telegram') AND erstellt > now() - interval '10 minutes'
       AND position($1 in regexp_replace(text, '\\s+', ' ', 'g')) > 0 ORDER BY id DESC LIMIT 1`, [satz])).rows[0];
  if (!e) return "";
  const offen = (await db.query("SELECT id FROM aufgabe WHERE eintrag_id = $1 AND stand = 'offen' ORDER BY id", [e.id])).rows;
  if (!offen.length) {
    await db.query("DELETE FROM eintrag WHERE id = $1", [e.id]);
    return spr`Die Notiz dazu ist gelöscht.`;
  }
  const titel: string[] = [];
  for (const a of offen) {
    const t = await aufgabeAendern(a.id, "unwichtig", kanal);
    if (t) titel.push(t);
  }
  return titel.length ? spr`Ist raus: ${titel.map(h).join(", ")}` : "";
}

const GEDAECHTNIS_ORT = spr`Was ich mir gemerkt habe, steht in der Einrichtung unter Gedächtnis. Dort kannst du jeden Satz einzeln löschen.`;

/** Kim möchte, dass Alfred etwas nicht mehr weiß. Dass er das will, hat das Modell aus dem Satz gelesen: Er meint das, was er
 * gerade eben gesagt hat (`eben`, dann geht auch die Notiz zurück, die Alfred daraus gemacht hat), oder bestimmte Tatsachen aus dem
 * Gedächtnis (`ids`, von Alfred selbst gesucht). Ist nicht eindeutig, was gemeint ist, löscht Alfred nichts und sagt das. */
async function vergissAntwort(ids: number[] | null, eben: boolean, woher: Woher, satz = ""): Promise<string> {
  await gedaechtnis.zaehltNicht(woher.zeile);
  // Steht dazu nichts im Gedächtnis, meint Kim vielleicht, was er eben gesagt hat: Aus einem verhörten Satz wurde eine Notiz, und „Lösche
  // die Notiz wieder“ suchte nur im Gedächtnis. Das Modell hat entschieden, dass etwas weg soll; welcher Satz, sucht der Code: der letzte,
  // wenn er ein tragendes Wort mit der Bitte teilt
  if (!eben && ids !== null && !ids.length && satz) {
    const letzter = await gedaechtnis.letzterSatz(woher.zeile);
    if (letzter && passtZu(letzter, stichworte(satz))) eben = true;
  }
  if (eben) {
    const l = await gedaechtnis.vergissLetztes(woher.zeile);
    if (!l) return spr`Da gibt es gerade nichts zurückzunehmen.`;
    const teile = l.wissen.map((w) => `Vergessen: ${h(w)}`);
    const notiz = await notizZurueck(l.satz, woher.kanal);
    if (notiz) teile.push(notiz);
    return teile.length ? teile.join("\n") : spr`In Ordnung, das merke ich mir nicht.`;
  }
  if (ids === null) return spr`Dazu passen mehrere Sätze, da lösche ich lieber nichts auf Verdacht. ${GEDAECHTNIS_ORT}`;
  const weg: string[] = [];
  for (const id of ids) {
    const text = await gedaechtnis.vergessen(id);
    if (text) weg.push(`Vergessen: ${h(text)}`);
  }
  return weg.length ? weg.join("\n") : spr`Dazu finde ich in meinem Gedächtnis nichts. ${GEDAECHTNIS_ORT}`;
}

export { wartetAufAntwort };

/** Eine Nachricht verstehen und beantworten, getippt oder gesprochen.
 * Ganze Sätze wie „Was ist heute dran?“ oder „Eins ist erledigt“ sind Abkürzungen und sofort erledigt. Bei allem anderen liest das
 * Modell am Sinn des Satzes ab, was Kim will: eine Antwort, etwas festhalten oder etwas vergessen. */
export async function verstehen(text: string, antwort: Antwort, woher: Woher) {
  text = befehl(text);
  const davor = imGespraech(woher.kanal);
  zuletzt.delete(woher.kanal);   // gilt nur weiter, wenn Alfred unten wieder antwortet
  if (/^\/(start|hilfe|help)\b/i.test(text)) { await antwort(HILFE); return; }
  if (/^\/heute\b/i.test(text)) {
    // Am Sprachgerät erzählt Alfred den Tag (Morgengespräch). Im Chat bleibt es die Liste, dort lässt sie sich abhaken
    if ((woher.kanal === "geraet" || woher.kanal === "sprache") && !woher.heute) {
      const satz = woher.satz;
      const t = await morgenErzaehlen(satz && ((s) => satz(s, true)));
      gespraechWeiter(woher.kanal, davor, text, fuersOhr(t, 400));
      await antwort(t);
      return;
    }
    await (woher.heute ? woher.heute() : planZeigen(antwort));
    return;
  }
  if (/^\/offen\b/i.test(text)) { await antwort(await offenText()); return; }
  // Alles anhalten als Abkürzung (anhalten.ts). Mit Worten („Lass mich heute in Ruhe“) erkennt es das Modell (absicht "ruhe")
  if (/^\/anhalten\b/i.test(text)) { const halt = await anhalten(woher.kanal, naechsterMorgen(morgens())); await antwort(angehaltenSatz(halt), haltTasten(halt)); return; }
  if (/^\/weiter\b/i.test(text)) { await antwort(weiterSatz(await weiter(woher.kanal))); return; }

  const abhaken = text.match(ABHAKEN);
  if (abhaken) {
    const wort = (abhaken[2] ?? "erledigt").toLowerCase();
    const was: Was = /morgen|später|tomorrow|later/.test(wort) ? "morgen" : /unwichtig|weg|unimportant|drop/.test(wort) ? "unwichtig" : "erledigt";
    const ding = await dingNr(Number(abhaken[1]));
    if (!ding) { await antwort(spr`Für heute habe ich keine Nummer ` + abhaken[1] + "."); return; }
    await aufgabeAendern(ding.id, was, woher.kanal);
    await antwort(`${QUITTUNG[was]} ${h(ding.titel)}`);
    return;
  }

  // Lange und mehrzeilige Texte sind immer eine Notiz. Antwortet der Denker nicht, geht kein Einfall verloren:
  // Nur eine echte Frage bekommt dann die Entschuldigung, alles andere wird notiert.
  if (fragtModell(text)) {
    const satz = woher.satz;
    const a = await antworten(text, davor, satz && ((s) => satz(s, true)), woher.kanal, await gedaechtnis.darfLernen(woher.zeile));
    if (a.weitere?.length) {
      // Mehrere Bitten in einem Satz (kern.ts). Die Antworten hat Alfred schon gesprochen, hier kommen das Vergessen und die Notiz dazu.
      // Erst alles sprechen, dann schreiben: Mit der ersten geschriebenen Antwort gilt am Gerät alles als gesagt
      const teile = [a, ...a.weitere], notiz = teile.find((t) => t.art === "auftrag"), weg = teile.find((t) => t.art === "vergessen"), gesagt = teile.find((t) => t.art === "antwort");
      const vergessen = weg ? await vergissAntwort(weg.ids, weg.eben, woher, text) : "";
      if (vergessen) satz?.(vergessen, true);
      const merk = notiz ? notiz.notiz.trim() || text : "";
      if (merk) satz?.(merk.length <= 160 ? `Notiert: ${merk}` : spr`Notiert. Den Wortlaut findest du im Chat.`, false);
      if (gesagt) { gespraechWeiter(woher.kanal, davor, text, fuersOhr(gesagt.text, 400)); await antwort(gesagt.text, gesagt.tasten); }
      if (vergessen) await antwort(vergessen);
      // Notiert wird nur, was das Modell dafür herausgeschrieben hat: Der ganze Satz machte aus dem Wecker gleich noch eine Aufgabe
      if (merk) await brainDump(merk, antwort, woher); else if (!vergessen) await gedaechtnis.zaehltNicht(woher.zeile);
      return;
    }
    if (a.art === "antwort" || (a.art === "stumm" && istFrage(text))) {
      if (a.art === "antwort") gespraechWeiter(woher.kanal, davor, text, fuersOhr(a.text, 400));
      // Ein Befehl (eine Aufgabe abhaken) ist nichts, was Alfred über Kim wissen muss. Sonst lernt er aus „Hak die Steuer ab, das ist eine
      // meiner Aufgaben für heute“ den Satz, die Steuer sei eine Aufgabe für heute
      if (a.art === "antwort" && a.lernen === false) await gedaechtnis.zaehltNicht(woher.zeile);
      await antwort(a.text, a.art === "antwort" ? a.tasten : undefined);
      return;
    }
    if (a.art === "vergessen") { await antwort(await vergissAntwort(a.ids, a.eben, woher, text)); return; }
    if (a.art === "auftrag") {
      // Ein Auftrag mitten im Gespräch („Dann nimm das für heute auf“) ist ohne das Gespräch nicht zu verstehen:
      // Alfred notiert ihn als ganzen Satz und hält dazu fest, was wörtlich gesagt wurde und worum es davor ging.
      // Ein neuer Einfall, der nichts mit dem Gespräch zu tun hat, bleibt, wie er gesagt wurde
      const gleich = (s: string) => s.toLowerCase().replace(/[^a-zäöüß0-9]+/g, " ").trim();
      // Wer zuhört, erfährt gleich, dass es notiert ist. Das Einsortieren braucht das Modell noch einmal und läuft danach
      const kurz = davor && a.notiz ? a.notiz : text;
      satz?.(kurz.length <= 160 ? `Notiert: ${kurz}` : spr`Notiert. Den Wortlaut findest du im Chat.`, false);
      if (davor && a.notiz && gleich(a.notiz) !== gleich(text)) text = `${a.notiz}\n\nWörtlich: ${text}\nDavor gefragt: ${fragenBisher(davor)}`;
      // Ohne ausgeschriebene Notiz (das Modell hat "habe ich notiert" geantwortet) helfen die Fragen davor, den Satz zu verstehen
      else if (davor && !a.notiz) text = `${text}\n\nDavor gefragt: ${fragenBisher(davor)}`;
    }
  }
  await brainDump(text, antwort, woher);
}

// ── Die Chat-Seite ──────────────────────────────────────────────────────────

let inArbeit = 0;   // so viele Nachrichten bearbeitet Alfred gerade: Die Seite zeigt dann „schreibt …“

// Das Gedächtnis lernt erst, wenn niemand auf eine Antwort wartet und kein Gespräch mehr offen ist
gedaechtnis.ruheFrage(() => inArbeit === 0 && ![...zuletzt.values()].some((w) => Date.now() - w.um < NACHFRAGE_MS));

gedaechtnis.sagenMit((t) => merken("alfred", h(t), null, "seite", false));

/** Am Sprachgerät lernt Alfred nur aus dem, was nach dem Weckwort gesagt wurde. Was er im
 * Gespräch ohne Weckwort hört, kann auch jemand anderes im Raum gesagt haben. `GEDAECHTNIS_NACHFRAGEN=1` nimmt auch das dazu. */
const lerntDaraus = (mitWeckwort: boolean) => mitWeckwort || env("GEDAECHTNIS_NACHFRAGEN") === "1";

export async function verlauf() {
  const l = await sprache.lage();
  return { nachrichten: await letzte(), schreibt: inArbeit > 0, sprache: { hoeren: l.hoeren, sprechen: l.sprechen } };
}

/** Eine Nachricht von der Chat-Seite. Die Antwort kommt nach: Die Seite fragt den Verlauf ab, bis sie da ist.
 * `zeichen` steht im Verlauf vor dem Text (das Mikrofon bei Gesprochenem). */
export async function schreiben(roh: unknown, zeichen = "") {
  const text = String(roh ?? "").trim();
  if (!text) throw new Hinweis(spr`Da steht noch nichts.`);
  if (text.length > 2000) throw new Hinweis(spr`Das ist zu lang für eine Nachricht. Bitte kürzer, oder in mehreren Teilen.`);
  const zeile = await merken("du", zeichen + text, null, "seite");
  const antwort: Antwort = (t, tasten) => merken("alfred", t, tasten, "seite");
  inArbeit++;
  void verstehen(text, antwort, { quelle: "notiz", quelle_id: `chat-${Date.now()}`, kanal: "chat", zeile })
    .catch(async (e) => { log("Chat-Seite:", (e as Error).message); await antwort(spr`Das hat gerade nicht geklappt. Versuch es bitte gleich noch einmal.`); })
    .finally(() => { inArbeit--; });
  return verlauf();
}

export async function taste(roh: unknown) {
  const r = await tasteDruecken(String(roh ?? ""), "chat");
  return { quittung: r?.quittung ?? spr`Das finde ich nicht mehr.`, ...(await verlauf()) };
}

// ── Sprechen und Hören auf der Chat-Seite ───────────────────────────────────

/** Eine gesprochene Nachricht von der Chat-Seite (WAV). Was Alfred verstanden hat, steht danach als Nachricht im Verlauf. */
export async function sprachnachricht(datei: Buffer) {
  const ton = sprache.wavLesen(datei);
  const text = await sprache.hoeren(sprache.auf16k(sprache.alsWerte(ton), ton.rate));
  if (!text) throw new Hinweis(NICHT_VERSTANDEN);
  return schreiben(text, "🎤 ");
}

/** Ein Satz von einem Sprachgerät im Haus (WAV). Zurück kommt, was Alfred verstanden hat und was er dazu sagt, als Text und als Ton (WAV).
 * Niemand wartet gern vor einem stummen Lautsprecher. Befehle sind sofort beantwortet. Bei jedem freien Satz liest das Modell ab, was
 * gemeint ist: Darauf wartet Alfred bis zu `wartenFrage`. Dauert es länger, sagt er das, und was daraus wurde, steht im Chat. Eine Notiz
 * muss das Modell danach noch einsortieren: Darauf wartet er nicht, sondern sagt gleich „Notiert“ und wiederholt den Satz, damit du hörst,
 * ob er dich richtig verstanden hat. Hat er nichts verstanden, bleibt alles leer und das Gerät schweigt. */
export async function gesprochen(datei: Buffer, warten = 1500, wartenFrage = 30_000, mitWeckwort = true) {
  const start = Date.now();
  const ton = sprache.wavLesen(datei);
  const text = await sprache.hoeren(sprache.auf16k(sprache.alsWerte(ton), ton.rate));
  if (!text) return { verstanden: "", antwort: "", ton: "" };
  let lautstaerke = "";
  const ab = beiLautstaerke((w) => { lautstaerke = w; });
  try { return { ...(await gesprochenGanz(text, start, warten, wartenFrage, mitWeckwort)), ...(lautstaerke ? { lautstaerke } : {}) }; } finally { ab(); }
}

async function gesprochenGanz(text: string, start: number, warten: number, wartenFrage: number, mitWeckwort: boolean) {
  const gehoert = Date.now();
  const frage = wartetAufAntwort(text);
  const zeile = await merken("du", "🎤 " + text.slice(0, 2000), null, "geraet", lerntDaraus(mitWeckwort));
  let erste = (_t: string) => {};
  const kommt = new Promise<string>((r) => { erste = r; });
  const antwort: Antwort = async (t, tasten) => { await merken("alfred", t, tasten, "geraet"); erste(t); };
  // Ist es eine Notiz, sagt Alfred gleich „Notiert“. Das Einsortieren läuft weiter, darauf wartet am Gerät niemand
  const notiert = (s: string, weiter: boolean) => { if (!weiter) erste(s); };
  inArbeit++;
  void verstehen(text.slice(0, 2000), antwort, { quelle: "notiz", quelle_id: `geraet-${Date.now()}`, kanal: "geraet", zeile, satz: notiert })
    .catch(async (e) => { log("Sprachgerät:", (e as Error).message); await antwort(spr`Das hat gerade nicht geklappt. Versuch es bitte gleich noch einmal.`); })
    .finally(() => { inArbeit--; });
  const gesagt = await Promise.race([kommt, new Promise<string>((r) => setTimeout(() => r(""), frage ? wartenFrage : warten))]);
  // Woher eine Antwort stammt, steht im Chat. Vorgelesen wird nur die Antwort
  const satz = (gesagt && fuersOhr(gesagt.replace(QUELLEN_ZEILE, "")))
    || (frage ? spr`Das dauert noch einen Moment. Es steht gleich im Chat.`
      : (text.length <= 120 && fuersOhr(`Notiert: ${text}`)) || spr`Notiert. Den Wortlaut findest du im Chat.`);
  const bedacht = Date.now();
  const wav = sprache.wav(await sprache.sprechen(satz));
  // Nur Zeiten, nie der Wortlaut
  log(`Sprachgerät: hören ${gehoert - start} ms, ${frage ? "antworten" : "einordnen"} ${bedacht - gehoert} ms, sprechen ${Date.now() - bedacht} ms`);
  // Hat Alfred auf eine Frage geantwortet, bleibt das Gespräch offen: Das Gerät darf dann ohne Weckwort weiter zuhören
  return { verstanden: text, antwort: satz, ton: wav.toString("base64"), weiter: !!gesagt && !!imGespraech("geraet") && !musikGleich() };
}

// Was Alfred von einem Satz schon verstanden hat, während noch gesprochen wird. Die Brücke schickt jedes Stück bis zur nächsten Sprechpause
// (satellit/sprechpause.py). Am Ende des Satzes fehlt dann nichts mehr: Früher hörte er sich erst danach alles an, sechs Sekunden bei zehn
// Sekunden Ton. Gemessen an erfundenen Sätzen versteht er in Stücken so gut wie im Ganzen (8 statt 7 falsche Wörter von 114)
const stuecke = new Map<string, { um: number; teile: Promise<string | null>[] }>();
export function stueckHoeren(satz: string, nr: number, datei: Buffer): void {
  for (const [k, v] of stuecke) if (Date.now() - v.um > 120_000) stuecke.delete(k);
  if (!/^[\w-]{8,40}$/.test(satz) || !Number.isInteger(nr) || nr < 1 || nr > 40) return;
  const ton = sprache.wavLesen(datei), s = stuecke.get(satz) ?? { um: Date.now(), teile: [] };
  stuecke.set(satz, s);
  s.teile[nr - 1] = sprache.hoeren(sprache.auf16k(sprache.alsWerte(ton), ton.rate)).catch(() => null);
}
/** Die Stücke eines Satzes als ein Text. Die Erkennung schließt jedes Stück mit einem Punkt ab, auch mitten im Satz: Daraus wird ein Komma. */
export const stueckeVerbinden = (teile: string[]): string =>
  teile.map((t) => t.trim()).filter(Boolean).map((t, i, alle) => (i < alle.length - 1 ? t.replace(/[.,…]+$/u, "") + (/[?!]$/.test(t) ? "" : ",") : t)).join(" ");
/** Der ganze Satz aus seinen Stücken. null: Etwas fehlt, dann hört Alfred den Satz im Ganzen an. */
export async function ausStuecken(satz: string, anzahl: number): Promise<string | null> {
  const s = stuecke.get(satz);
  stuecke.delete(satz);
  if (!s || !anzahl || s.teile.length !== anzahl) return null;
  const teile = await Promise.all(Array.from(s.teile, (t) => t ?? null));
  return teile.some((t) => t === null) ? null : stueckeVerbinden(teile as string[]) || null;
}

/** Wo gesprochen wird: am Sprachgerät im Raum oder in der App auf dem Handy (Gesprächsmodus). */
type Ort = { kanal: string; verlauf: string; name: string };
const AM_GERAET: Ort = { kanal: "geraet", verlauf: "geraet", name: "Sprachgerät" };
export const IN_DER_APP: Ort = { kanal: "sprache", verlauf: "seite", name: "Gespräch in der App" };

/** Wie `gesprochen`, aber Alfred spricht Satz für Satz, während das Modell noch schreibt.
 * `schon`: was er davon schon verstanden hat (ausStuecken). `melde` bekommt der Reihe nach: was verstanden wurde, jeden Satz mit seinem Ton (WAV, base64), und am Ende eine Zeile mit `ende`.
 * Der erste Satz ist so da, sobald er geschrieben und gesprochen ist. Kommt vom Modell kein einzelner Satz (Befehl, Notiz,
 * "nichts gefunden", Fehler), wird die Antwort wie bisher im Ganzen gesprochen. */
export async function gesprochenStrom(datei: Buffer, melde: (e: Record<string, unknown>) => void, warten = 1500, wartenFrage = 30_000, mitWeckwort = true, ort: Ort = AM_GERAET, schon: Promise<string | null> = Promise.resolve(null)) {
  const start = Date.now();
  const ton = sprache.wavLesen(datei);
  const text = (await schon) ?? await sprache.hoeren(sprache.auf16k(sprache.alsWerte(ton), ton.rate));
  melde({ verstanden: text });
  if (!text) return;
  const ab = beiLautstaerke((w) => melde({ lautstaerke: w }));
  try { await gesprochenWeiter(text, melde, start, warten, wartenFrage, mitWeckwort, ort); } finally { ab(); }
}

async function gesprochenWeiter(text: string, melde: (e: Record<string, unknown>) => void, start: number, warten: number, wartenFrage: number, mitWeckwort: boolean, ort: Ort) {
  const gehoert = Date.now();
  const frage = wartetAufAntwort(text);
  const zeile = await merken("du", "🎤 " + text.slice(0, 2000), null, ort.verlauf, lerntDaraus(mitWeckwort));
  // Die Sätze werden der Reihe nach gesprochen und geschickt. Das Modell schreibt währenddessen weiter
  let reihe: Promise<unknown> = Promise.resolve();
  // inhalt: Sätze der Antwort selbst. "Einen Moment, ich sehe nach" zählt nicht: Einmal kam danach "Dazu finde ich nichts" im
  // Ganzen statt Satz für Satz, und weil schon ein Satz gesprochen war, blieb die Antwort ungesagt
  let saetze = 0, inhalt = 0, erster = 0, antwortet = false, notizGesagt = false;
  let bestaetigt = () => {};
  const notiert = new Promise<string>((r) => { bestaetigt = () => r(""); });
  const sprich = (roh: string, weiter: boolean) => {
    // Ein Stück, das an einem Komma endet, geht gleich weiter: Das Komma bleibt, damit die Stimme oben bleibt und die Pause kurz ist
    const satz = /[,;]$/.test(roh.trim()) ? fuersOhr(roh).replace(/[,;]?\.$/, ",") : fuersOhr(roh);
    if (!satz) return;
    saetze++;
    if (!WARTESAETZE.has(roh)) inhalt++;
    antwortet ||= weiter;
    if (!weiter) { notizGesagt = true; bestaetigt(); }      // "Notiert: …" ist gesagt. Das Einsortieren läuft weiter, darauf wartet am Gerät niemand
    reihe = reihe.then(async () => {
      const wav = sprache.wav(await sprache.sprechen(satz));
      erster ||= Date.now();
      melde({ satz, ton: wav.toString("base64"), weiter: weiter && !(ort === AM_GERAET && musikGleich()) });
    }).catch((e) => log(`${ort.name}, Satz:`, (e as Error).message));
  };
  let erste = (_t: string) => {};
  const kommt = new Promise<string>((r) => { erste = r; });
  const antwort: Antwort = async (t, tasten) => { await merken("alfred", t, tasten, ort.verlauf); erste(t); };
  inArbeit++;
  void verstehen(text.slice(0, 2000), antwort, { quelle: "notiz", quelle_id: `${ort.kanal}-${Date.now()}`, kanal: ort.kanal, satz: sprich, zeile })
    .catch(async (e) => { log(`${ort.name}:`, (e as Error).message); await antwort(spr`Das hat gerade nicht geklappt. Versuch es bitte gleich noch einmal.`); })
    .finally(() => { inArbeit--; });
  let gesagt = await Promise.race([kommt, notiert, new Promise<string>((r) => setTimeout(() => r(""), frage ? wartenFrage : warten))]);
  // Alfred antwortet schon: dann auch zu Ende. Eine bestätigte Notiz wartet nie, auch wenn davor schon ein Satz kam („Sehr wohl,“): Sonst
  // spielte das Gerät 50 Sekunden Stille, bis die Notiz einsortiert war, und so lange hört es auf kein Weckwort
  if (!gesagt && antwortet && !notizGesagt) gesagt = await Promise.race([kommt, notiert]);
  if (!inhalt) {
    // Satz für Satz, auch wenn die Antwort im Ganzen kam: Sonst rechnet die Stimme erst alles, bevor etwas zu hören ist
    const ganz = fuersOhr((gesagt || "").replace(QUELLEN_ZEILE, "")), weiter = !!gesagt && !!imGespraech(ort.kanal);
    if (ganz) for (const s of ganzeSaetze(ganz, true)) sprich(s, weiter);
    else sprich((frage ? spr`Das dauert noch einen Moment. Es steht gleich im Chat.`
        : (text.length <= 120 && `Notiert: ${text}`) || spr`Notiert. Den Wortlaut findest du im Chat.`), weiter);
  }
  await reihe;
  melde({ ende: true });
  // Nur Zeiten, nie der Wortlaut
  log(`${ort.name}: hören ${gehoert - start} ms, erster Satz nach ${erster ? erster - gehoert : 0} ms, fertig nach ${Date.now() - gehoert} ms, ${saetze} ${saetze === 1 ? "Satz" : "Sätze"}`);
}

/** Eine Nachricht von Alfred vorlesen. Gibt eine WAV-Datei zurück. */
export async function vorlesen(roh: unknown): Promise<Buffer> {
  const id = Number(roh);
  const z = Number.isInteger(id) && id > 0 ? (await db.query("SELECT text FROM gespraech WHERE id = $1 AND von = 'alfred'", [id])).rows[0] : null;
  if (!z) throw new Hinweis(spr`Diese Nachricht finde ich nicht mehr.`);
  return sprache.wav(await sprache.sprechen(fuersOhr(z.text)));
}

/** Ein Satz zum Anhören einer Stimme, für die Einrichtungsseite. Ohne Angabe spricht die gewählte Stimme. */
export async function stimmprobe(roh?: string | null): Promise<Buffer> {
  const name = String(roh ?? "").trim();
  if (name && !(await sprache.lage()).stimmen.includes(name)) throw new Hinweis(spr`Diese Stimme kennt Alfred nicht.`);
  return sprache.wav(await sprache.sprechen(spr`Guten Tag. Ich bin Alfred. So klinge ich, wenn ich dir etwas vorlese.`, name || undefined));
}
