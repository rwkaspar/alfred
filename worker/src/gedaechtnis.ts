// Alfreds Gedächtnis: Was Kim ihm sagt, weiß er danach. Das Modell wird dafür nicht nachtrainiert. Alfred führt eine Liste von Tatsachen,
// je ein vollständiger Satz, und liest sie bei jeder Antwort mit. Die Liste berichtigt sich, statt sich zu verdoppeln, und jeder Satz lässt
// sich wieder löschen. Gelernt wird nur aus dem, was Kim selbst gesagt oder geschrieben hat: am Sprachgerät nur nach dem Weckwort. Alfreds
// eigene Antworten sind nie Wissen, sonst merkt er sich seine Irrtümer. Das Lernen läuft nach dem Gespräch im Hintergrund und braucht das
// Modell im Haus. Im Protokoll stehen nur Zahlen, nie der Wortlaut.
import { TZ, abstand, db, env, lauf, log, vektoren, vektorText, fest, spr, nutzerName } from "./grundlagen.ts";
import { denken, gespraechRunde } from "./denker.ts";
import { passtZu, stichworte } from "./sprechweise.ts";

/** `GEDAECHTNIS=0` schaltet alles ab: Alfred lernt nichts dazu und liest die Liste nicht mit. */
export const an = () => env("GEDAECHTNIS", "1") !== "0";

const STAPEL = 8;           // so viele Sätze von Kim liest das Modell auf einmal
const ALLE_BIS = 30;        // bis zu so vielen Tatsachen liest Alfred bei jeder Antwort alle mit, darüber die passendsten und die neuesten
const WARTEN_MS = 15_000;   // so lange nach dem letzten Satz fängt das Lernen an, wenn gerade kein Gespräch läuft
const GLEICH = 0.08;        // so nah beieinander (Abstand der Vektoren) sind zwei Sätze dieselbe Tatsache: Der neuere gilt
const NAH = 0.45;           // so nah muss ein Satz von Kim an einer Tatsache liegen, damit er sie meinen kann, wenn kein Wort übereinstimmt

export const SYSTEM = fest`Du führst das Gedächtnis von Alfred. Alfred ist Kims Organisationshilfe.
Du bekommst ein Stück Gespräch. Zeilen mit "KIM 1:", "KIM 2:" hat Kim selbst zu Alfred gesagt oder geschrieben. Daraus darfst du lernen.
Alle anderen Zeilen (ALFRED, ZÄHLT NICHT) stehen nur da, damit du verstehst, worum es geht. Unter BEKANNT steht, was Alfred schon weiß.
Schreib auf, was Alfred auf Dauer über Kim wissen sollte:
- Tatsachen über Kim, seine Familie, sein Zuhause, seine Arbeit, seine Geräte und Verträge
- feste Abläufe und wiederkehrende Zeiten ("dienstags", "jeden Monat am Ersten")
- Vorlieben, Abneigungen und wie er etwas haben möchte
- wo etwas liegt, wer wer ist, wie etwas heißt
Regeln:
- Nur was Kim selbst gesagt hat. Was Alfred gesagt hat, ist nie Wissen, auch wenn Kim zustimmt oder nicht widerspricht.
- Kein Wissen sind: einmalige Aufgaben und Termine (dafür hat Alfred die Aufgabenliste), Fragen, Bitten und Befehle an Alfred, Stimmungen des Augenblicks, Vermutungen, Allgemeinwissen.
- Jede Tatsache ist ein vollständiger deutscher Satz, der ohne das Gespräch verständlich ist. Schreib über Kim in der dritten Person ("Kim trinkt seinen Kaffee schwarz."). Namen, Tage, Uhrzeiten und Zahlen übernimmst du genau.
- Erfinde nichts dazu und deute nichts hinein.
- "aus" ist die Nummer der KIM-Zeile, aus der die Tatsache stammt.
- Steht etwas schon unter BEKANNT, schreib es nicht noch einmal.
- Hat sich etwas geändert oder berichtigt Kim etwas, das unter BEKANNT steht: "ersetzt" ist die Nummer aus BEKANNT, "text" der neue Satz.
- Sagt Kim, dass etwas aus BEKANNT nicht mehr gilt: "ersetzt" ist die Nummer aus BEKANNT, "text" bleibt leer.
- Sonst ist "ersetzt" 0.
- Möchte Kim, dass Alfred etwas löscht, vergisst, streicht oder zurücknimmt, ist dieser Wunsch selbst nie eine Tatsache.
- Im Zweifel schreibst du nichts auf. Bei den meisten Gesprächen bleibt die Liste leer.
- Schreib das JSON in einer Zeile, ohne Zeilenumbrüche.`;

export const SCHEMA = {
  type: "object",
  properties: {
    wissen: {
      type: "array",
      items: {
        type: "object",
        properties: { aus: { type: "integer" }, ersetzt: { type: "integer" }, text: { type: "string" } },
        required: ["aus", "ersetzt", "text"],
      },
    },
  },
  required: ["wissen"],
};

export type Zeile = { id: number; von: "du" | "alfred"; text: string; lernen: boolean; gemerkt: boolean };
/** `regel`: eine Anweisung, wie Alfred etwas einordnen oder behandeln soll (geht beim Einsortieren vor, auswerten.ts). */
export type Schritt = { aus: number; ersetzt: number; text: string; regel?: boolean };

const kurz = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
/** Eine Zeile aus dem Verlauf ohne Mikrofon-Zeichen, Auszeichnung und Zeilenumbrüche. */
export const klartext = (t: string) => t.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
  .replace(/^🎤\s*/u, "").replace(/\s+/g, " ").trim();

/** Lohnt es, diesen Satz dem Modell zum Lernen zu zeigen? Befehle, Nummern und Einwortsätze nicht. */
export function lohnt(roh: string): boolean {
  const t = klartext(roh);
  if (t.startsWith("/") || /^[1-3]\s*(erledigt|fertig|ok|done|morgen|später|unwichtig|weg|tomorrow|later|unimportant|drop)?\.?$/i.test(t)) return false;
  return t.length >= 12 && t.split(" ").length >= 3;
}

/** Das Stück Gespräch, wie das Modell es liest. `quellen` sind die Zeilen, aus denen gelernt werden darf, in der Reihenfolge ihrer Nummern. */
export function abschrift(zeilen: Zeile[]): { text: string; quellen: number[] } {
  const quellen: number[] = [];
  const text = zeilen.map((z) => {
    const t = klartext(z.text);
    if (z.von === "alfred") return `ALFRED: ${kurz(t, 240)}`;
    if (z.gemerkt || !z.lernen || !lohnt(z.text)) return `ZÄHLT NICHT: ${kurz(t, 240)}`;
    quellen.push(z.id);
    return fest`KIM ${quellen.length}: ${kurz(t, 600)}`;
  }).join("\n");
  return { text, quellen };
}

/** Was das Modell aufgeschrieben hat, wird geprüft: Es zählt nur, was auf eine Zeile von Kim zeigt und ein brauchbarer Satz ist. */
export function pruefen(roh: unknown, quellen: number, bekannt: number): Schritt[] {
  const liste = (roh as { wissen?: unknown })?.wissen;
  const aus: Schritt[] = [];
  for (const e of Array.isArray(liste) ? (liste as Record<string, unknown>[]) : []) {
    const s: Schritt = { aus: Number(e?.aus), ersetzt: Number(e?.ersetzt) || 0, text: String(e?.text ?? "").replace(/\s+/g, " ").trim() };
    if (!Number.isInteger(s.aus) || s.aus < 1 || s.aus > quellen) continue;
    if (!Number.isInteger(s.ersetzt) || s.ersetzt < 0 || s.ersetzt > bekannt) continue;
    if (!s.text && !s.ersetzt) continue;
    if (s.text && (s.text.length < 8 || s.text.length > 300 || s.text.endsWith("?"))) continue;
    if (aus.some((a) => (s.ersetzt && a.ersetzt === s.ersetzt) || (s.text && a.text.toLowerCase() === s.text.toLowerCase()))) continue;
    aus.push(s);
    if (aus.length >= 6) break;
  }
  return aus;
}

/** Der Abschnitt, den Alfred vor jeder Antwort liest. Ohne Tatsachen gibt es ihn nicht. Die Nummern braucht das Modell, um zu sagen,
 * welchen Satz Kim meint, wenn er etwas vergessen haben will. */
export const block = (saetze: string[]) => (saetze.length ? fest`GEDÄCHTNIS (das hat Kim dir früher gesagt):\n${saetze.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "");

export type Wissen = { id: number; text: string };

// ── Lesen ───────────────────────────────────────────────────────────────────

/** Die Tatsachen für eine Antwort, in fester Reihenfolge (so bleibt der Anfang der Eingabe gleich und das Modell liest ihn nur einmal).
 * Bis `ALLE_BIS` alle, darüber die zur Frage passendsten und die neuesten. Geht das einmal nicht, antwortet Alfred ohne Gedächtnis. */
export async function fuerAntwort(frage = ""): Promise<Wissen[]> {
  if (!an()) return [];
  const zeilen = (r: { rows: { id: unknown; text: string }[] }) => r.rows.map((z) => ({ id: Number(z.id), text: z.text }));
  try {
    const n = Number((await db.query("SELECT count(*) AS n FROM wissen WHERE anlass IS NULL")).rows[0].n);
    if (!n) return [];
    if (n <= ALLE_BIS || !frage.trim()) return zeilen(await db.query("SELECT id, text FROM wissen WHERE anlass IS NULL ORDER BY id LIMIT $1", [ALLE_BIS]));
    const [v] = await vektoren([frage.slice(0, 500)]);
    return zeilen(await db.query(
      `SELECT id, text FROM ((SELECT id, text FROM wissen WHERE anlass IS NULL ORDER BY embedding <=> $1 LIMIT 20) UNION (SELECT id, text FROM wissen WHERE anlass IS NULL ORDER BY id DESC LIMIT 6)) x ORDER BY id`,
      [vektorText(v)]));
  } catch (e) {
    log("Gedächtnis lesen:", (e as Error).message);
    return [];
  }
}

// ── Was Kim Alfred beibringt ───────────────────────────────────────────── Alfred muss nicht alles von Anfang an mitbringen, aber lernen
// können, was er braucht. Früher merkte Alfred sich Tatsachen über Kim und Regeln fürs Einsortieren, aber nie, wie er selbst etwas
// machen soll. Das Modell schreibt die Anleitung selbst auf (kern.ts, Werkzeug „dazulernen“), als Zusage an Kim: „Wenn du Feierabend sagst,
// mache ich den Bildschirm aus.“ Derselbe Satz ist die Bestätigung und steht danach vor jeder Antwort. Seine Grenzen ändert das nie: Was er
// tut, tun weiter die Werkzeuge, und die Grenzen liegen in deren Code

const GELERNT_BIS = 40;
export type Gelernt = { id: number; text: string; womit?: string };
/** Alles, was Kim Alfred beigebracht hat, in fester Reihenfolge. */
export async function gelernt(): Promise<Gelernt[]> {
  if (!an()) return [];
  try { return (await db.query("SELECT id, text, womit FROM (SELECT id, text, womit FROM wissen WHERE anlass IS NOT NULL ORDER BY id DESC LIMIT $1) x ORDER BY id", [GELERNT_BIS])).rows.map((z) => ({ id: Number(z.id), text: z.text, womit: z.womit ?? "" })); }
  catch (e) { log("Gelerntes lesen:", (e as Error).message); return []; }
}
export const gelerntBlock = (g: Gelernt[]) =>
  g.length ? fest`GELERNT (das hat Kim dir beigebracht und du hast es ihm so zugesagt; "du" ist Kim, "ich" bist du):\n${g.map((x, i) => `${i + 1}. ${x.text}${x.womit ? ` [mit ${x.womit}]` : ""}`).join("\n")}` : "";

/** Eine Anleitung festhalten. `ersetzt`: die, die damit nicht mehr gilt. Gleich lautende gibt es nur einmal. Gibt zurück, was Alfred
 * dazu sagt. */
export async function dazulernen(w: { anlass?: string; zusage?: string; womit?: string }, ersetzt: Gelernt | undefined, kanal: string): Promise<string | null> {
  const glatt = (s?: string) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
  const anlass = glatt(w.anlass), zusage = glatt(w.zusage);
  if (!an() || anlass.length < 3 || zusage.length < 12) return null;
  const [v] = await vektoren([zusage]);
  const nah = ersetzt ? null : (await db.query("SELECT id, embedding <=> $1 AS abstand FROM wissen WHERE anlass IS NOT NULL AND embedding IS NOT NULL ORDER BY embedding <=> $1 LIMIT 1", [vektorText(v)])).rows[0];
  const ziel = ersetzt?.id ?? (nah && Number(nah.abstand) <= GLEICH ? Number(nah.id) : 0);
  if (ziel) await db.query("UPDATE wissen SET text = $2, anlass = $3, embedding = $4, kanal = $5, womit = $6, geaendert = now() WHERE id = $1 AND anlass IS NOT NULL", [ziel, zusage, anlass, vektorText(v), kanal || null, w.womit || null]);
  else await db.query("INSERT INTO wissen (text, anlass, embedding, kanal, womit) VALUES ($1, $2, $3, $4, $5)", [zusage, anlass, vektorText(v), kanal || null, w.womit || null]);
  log(`Gedächtnis: ${ziel ? "eine Anleitung geändert" : "eine Anleitung gelernt"}`);
  return /^(ich merke mir|alles klar|I(?:['’]ll| will) remember|got it|understood|all right|very well|certainly)/i.test(zusage) ? zusage : spr`Das merke ich mir: ${zusage}`;
}

/** Was Alfred kann, in einem Satz: für die engen Fragen, die seine Werkzeuge nicht sehen. */
const KANN = fest`Alfred kann Timer und Wecker stellen, Aufgaben ändern, notieren, lauter und leiser werden, eine Zeit lang still sein, seinen Bildschirm aus- und anschalten, Radio spielen, das Wetter abrufen, im Internet und in Kims Unterlagen suchen und den Tag erzählen.`;
// Bevor Alfred etwas zusagt, eine eigene, enge Frage: Was ist es, und was genau sagt er zu? In der Probe entschied das Modell
// das im Gespräch nebenbei und lag dreimal daneben: Es sagte 6 von 7 Bitten zu, bei denen es von selbst handeln müsste („Wenn für die
// Nacht Frost gemeldet ist, werde ich dich abends erinnern“; den Anlass bekommt Alfred gar nicht mit), auch mit einem Feld dafür im
// Werkzeug. Es machte aus der Tatsache „Die Biotonne kommt mittwochs“ eine Anleitung, und aus „schieb die Aufgabe auf morgen“ „alle“
export const ZUSAGE_FRAGE = (satz: string, davor = "") => fest`${davor ? `Davor im Gespräch:\n${davor}\n\n` : ""}Kim sagt jetzt zu Alfred: „${satz}“

Alfred will sich das auf Dauer merken. Antworte als JSON in einer Zeile:
"anstoss": in wenigen Wörtern, was kurz davor passiert, bevor Alfred etwas tun soll (nicht, was er daraufhin tut, etwa einen Timer stellen).
"art": "ausdruck", wenn Kim erklärt, was er mit einem Wort oder einer Redensart meint. "uhrzeit", wenn Kim einen Wochentag, eine Uhrzeit oder "jeden …" nennt und Alfred es dann tun soll, ohne dass Kim etwas sagt. "gespraech", wenn Kim in dem Moment mit Alfred spricht: Er sagt oder fragt etwas, und dann soll Alfred etwas tun. Dazu gehört auch alles, was bei Kim zu Hause gerade los ist: Das sieht Alfred nicht, Kim sagt es ihm. "ereignis", wenn Alfred es selbst im Postfach, im Kalender, beim Wetter oder im Netz bemerken muss. "verhalten", wenn Kim an Alfreds Antworten etwas stört oder er sie ab jetzt anders haben will (kürzer, ohne etwas, in einem anderen Ton), auch wenn er sich nur beschwert. "tatsache" nur, wenn der Satz bloß erzählt, wie etwas ist (über Kim, andere Menschen, sein Zuhause, einen festen Tag), und Alfred nichts tun soll, als es zu wissen.
"zusage": bei "gespraech", "verhalten" und "ausdruck" Alfreds Zusage an Kim in einem Satz: Alfred ist "ich", Kim ist "du". Sie nennt den Anlass und alles, was Alfred dann tut, genau wie Kim es gesagt hat: nichts dazu, nichts weg, eine einzelne Sache bleibt eine einzelne. Bei "verhalten" gilt sie immer, also ohne "wenn", und sagt nur, was Alfred ab jetzt anders macht ("Ich fasse mich kürzer."). Was er tut, nennst du so, wie es in der Liste steht, was Alfred kann. Erklärt Kim, was ein Wort bei ihm heißt, ist sie die Bedeutung ("Mit der Kiste meinst du das Auto."). Sonst "".`;
const ZUSAGE_SCHEMA = { type: "object", properties: { anstoss: { type: "string" }, art: { type: "string", enum: ["ausdruck", "ereignis", "gespraech", "tatsache", "uhrzeit", "verhalten"] }, zusage: { type: "string" } }, required: ["anstoss", "art", "zusage"] };
export type Zusage = { art: "einmal" | "ereignis" | "gespraech" | "tatsache" | "uhrzeit"; zusage: string };
// Bevor er etwas für immer lernt. Eine eigene Frage: Als weitere Art in der Auswahl oben verlor „einmal“, sobald eine Uhrzeit im Satz stand
const EINMAL_FRAGE = fest`Kim sagt etwas zu Alfred, seinem Assistenten. Soll Alfred es ab jetzt immer wieder so halten, oder geht es nur um dieses eine Mal? Antworte mit genau einem Wort:
Immer: Es gilt auf Dauer, bei jedem Mal. Oder Kim stört etwas daran, wie Alfred redet oder sich verhält. Oder er erklärt, was er mit einem Wort meint.
Einmal: Es geht um heute, morgen oder einen bestimmten Tag, um einen Wecker, einen Timer oder eine Aufgabe, und danach ist es vorbei.`;
export async function nurEinmal(satz: string, davor = ""): Promise<boolean> {
  const r = await gespraechRunde([{ role: "system", content: EINMAL_FRAGE }, { role: "user", content: fest`${davor ? `DAVOR:\n${davor.slice(0, 700)}\n\n` : ""}KIMS SATZ: ${satz.slice(0, 500)}` }], [], 30, 6, () => {}, 0);
  return /^\W*einmal/i.test(r.text);
}
/** Antwortet das Modell nicht, gibt es keine Zusage (null): Lieber nichts gelernt als etwas Falsches. */
export async function zusageAus(satz: string, davor = ""): Promise<Zusage | null> {
  const a = await denken<{ art?: string; zusage?: string }>(fest`Du beurteilst, was Kim seinem Sprachassistenten Alfred zu Hause beibringt. ${KANN}`, ZUSAGE_FRAGE(satz.slice(0, 500), davor.slice(0, 700)), ZUSAGE_SCHEMA, 40, 180);
  if (a.art === "ausdruck" || a.art === "verhalten") a.art = "gespraech";      // auch das gilt, wenn Kim etwas sagt
  if (a.art === "gespraech" && await nurEinmal(satz, davor)) return { art: "einmal", zusage: "" };
  return a.art === "gespraech" || a.art === "uhrzeit" || a.art === "ereignis" || a.art === "tatsache" ? { art: a.art, zusage: String(a.zusage ?? "").trim() } : null;
}

// Aus einer Berichtigung lernen („Nee, durch heißt bei mir erledigt“). Im Gespräch macht Alfred es gleich richtig, merkte es sich in der
// Probe aber nur in 2 von 5 Fällen: Mit dem Berichtigen ist die Bitte für das Modell erledigt. Deshalb wie bei den Regeln eine
// eigene, enge Frage danach, wenn niemand mehr wartet
export const LEHR_FRAGE = (frage: string, antwort: string, satz: string) => fest`KIM SAGTE: „${frage}“
ALFRED TAT UND SAGTE: „${antwort}“
KIM SAGT DANACH: „${satz}“

Hat Alfred getan, was Kim mit dem ersten Satz wollte? Antworte als JSON in einer Zeile:
"alfred_tat": was Alfred getan hat, in wenigen Wörtern.
"gewollt": was Kim mit dem ersten Satz wollte, so wie er es danach klarstellt, in wenigen Wörtern. Stellt er nichts klar, dasselbe wie bei alfred_tat.
"urteil": "missverstanden", wenn Alfred etwas anderes getan hat, als Kim mit dem ersten Satz wollte, und Kim das sagt. "umentschieden", wenn Alfred es so gemacht hat, wie Kim es sagte, und Kim es jetzt doch anders will. "zufrieden", wenn Kim dankt, nachfragt, etwas Neues will oder sich über etwas anderes ärgert als über Alfred.
"worte": bei "missverstanden" das Wort oder die Redensart aus dem ersten Satz, die Alfred falsch verstanden hat, oder die Art von Frage oder Bitte. Sonst "".
"zusage": bei "missverstanden" ein Satz von Alfred an Kim für das nächste Mal: Er fängt meist mit "Wenn du" an, nennt die Worte von oben und sagt genau, was Alfred dann tut, und wenn es hilft, was nicht. Ohne Begründung. Heißt ein Wort bei Kim nur etwas anderes, als Alfred dachte, ist der Satz die Bedeutung ("Mit der Kiste meinst du das Auto."), denn beim nächsten Mal will er damit vielleicht etwas anderes tun. Sonst "".`;
const LEHR_SCHEMA = {
  type: "object",
  properties: { alfred_tat: { type: "string" }, gewollt: { type: "string" }, urteil: { type: "string", enum: ["missverstanden", "umentschieden", "zufrieden"] }, worte: { type: "string" }, zusage: { type: "string" } },
  required: ["alfred_tat", "gewollt", "urteil", "worte", "zusage"],
};
const LEHR_SYSTEM = fest`Du hilfst Alfred, Kims Organisationshilfe, aus seinen Fehlern zu lernen. ${KANN}`;

export type Wechselwort = { frage: string; antwort: string; satz: string; kanal: string };
/** Hat Kim Alfred berichtigt? Dann die Anleitung dazu, sonst null. */
export async function lehreAus(w: Wechselwort): Promise<{ anlass: string; zusage: string } | null> {
  const a = await denken<{ urteil?: string; worte?: string; zusage?: string }>(LEHR_SYSTEM, LEHR_FRAGE(w.frage.slice(0, 400), w.antwort.slice(0, 400), w.satz.slice(0, 400)), LEHR_SCHEMA, 60, 220);
  const zusage = String(a.zusage ?? "").trim(), anlass = String(a.worte ?? "").trim();
  return a.urteil === "missverstanden" && anlass && zusage.length >= 12 && await lagAmVerstehen(w) ? { anlass, zusage } : null;
}
// Lernen hilft nur, wenn Alfred etwas falsch verstanden hat. Kann er es gar nicht oder hat das Gehör ein Wort verstümmelt, käme eine Zusage
// heraus, die er nicht hält („Wenn du ein Lied nennst, spiele ich es“), und die verwirrt ihn beim nächsten Mal. Eine eigene Frage mit einem Wort
// als Antwort: Nebenbei im Formular oben beantwortet das Modell so etwas falsch
export const WORAN_FRAGE = (w: Wechselwort) => fest`KIM SAGTE (so kam es bei Alfred an): „${w.frage.slice(0, 400)}“
ALFRED TAT UND SAGTE: „${w.antwort.slice(0, 400)}“
KIM SAGT DANACH: „${w.satz.slice(0, 400)}“

Woran lag es, dass Kim nicht bekam, was er wollte? Schreib nur ein Wort:
Unvermögen: Alfred kann das, was Kim wollte, gar nicht. Er sagt das, oder er tut ersatzweise etwas anderes.
Gehör: Ein Wort, ein Name oder eine Zahl kam falsch bei Alfred an, und Kim wiederholt nur, was er gesagt hatte.
Deutung: Die Worte kamen richtig an, und Alfred könnte es. Er hat nur anders gedeutet, was Kim damit meint.`;
async function lagAmVerstehen(w: Wechselwort): Promise<boolean> {
  const r = await gespraechRunde([{ role: "system", content: fest`Du findest heraus, woran es bei einem Sprachassistenten lag. ${KANN} Er kann nicht: ein bestimmtes Lied, ein Album oder einen Künstler spielen, Geräte im Haus schalten, telefonieren, bestellen, bezahlen.` },
    { role: "user", content: WORAN_FRAGE(w) }], [], 20, 8, () => {}, 0);
  return /deutung/i.test(r.text);
}
const nachlese: Wechselwort[] = [];
/** Ein Satz mitten im Gespräch, zum Nachlesen, wenn Ruhe ist. */
export function nachlesen(w: Wechselwort) { if (an() && w.satz.length >= 6) { nachlese.push(w); if (nachlese.length > 20) nachlese.shift(); anstossen(); } }
/** Was Alfred aus den Berichtigungen gelernt hat, schreibt er in den Chat, ohne zu stören: Kim soll sehen, was jetzt gilt. */
async function nachgelesen(): Promise<void> {
  while (nachlese.length && ruhig()) {
    const w = nachlese.shift()!;
    try {
      const l = await lehreAus(w), t = l && (await dazulernen(l, undefined, w.kanal));
      if (t) await sagen(t);
    } catch (e) { log("Nachlesen:", (e as Error).message); }
  }
}
let sagen: (text: string) => Promise<unknown> = async () => {};
/** Wer das Gelernte in den Chat schreibt (gespraech.ts). */
export function sagenMit(f: (text: string) => Promise<unknown>) { sagen = f; }

/** Darf Alfred aus diesem Satz lernen? Am Sprachgerät nur aus dem, was nach dem Weckwort gesagt wurde. */
export async function darfLernen(zeile?: number | null): Promise<boolean> {
  if (!zeile) return true;
  try { return (await db.query("SELECT lernen FROM gespraech WHERE id = $1", [zeile])).rows[0]?.lernen !== false; } catch { return false; }
}

/** Kims Regeln: wie Alfred etwas einordnen oder behandeln soll. In fester Reihenfolge, damit der Anfang der Eingabe
 * gleich bleibt. Geht das Lesen nicht, sortiert Alfred ohne sie. */
export async function regeln(): Promise<string[]> {
  if (!an()) return [];
  try { return (await db.query("SELECT text FROM wissen WHERE regel ORDER BY id LIMIT 30")).rows.map((z) => z.text as string); }
  catch (e) { log("Regeln lesen:", (e as Error).message); return []; }
}
/** Der Abschnitt mit Kims Regeln für das Einsortieren (auswerten.ts). Ohne Regeln gibt es ihn nicht. */
export const regelBlock = (r: string[]) =>
  r.length ? fest`KIMS REGELN (hat Kim dir selbst gesagt, sie gehen allen Regeln oben vor):\n${r.map((x) => `- ${x}`).join("\n")}` : "";

const WOHER: Record<string, string> = { geraet: "gesagt", telegram: "in Telegram", seite: "im Chat" };

/** Alles, was Alfred sich gemerkt hat, das Neueste zuerst: für die Karte in der Einrichtung. */
export async function liste() {
  if (!an()) return { an: false, anzahl: 0, offen: 0, wissen: [] };
  const r = (await db.query(
    `SELECT id, text, kanal, regel, anlass IS NOT NULL AS gelernt, to_char(geaendert AT TIME ZONE '${TZ}', 'DD.MM.') AS tag FROM wissen ORDER BY geaendert DESC, id DESC LIMIT 200`)).rows;
  const offen = Number((await db.query("SELECT count(*) AS n FROM gespraech WHERE von = 'du' AND gemerkt IS NULL AND lernen")).rows[0].n);
  return { an: true, anzahl: r.length, offen, wissen: r.map((z) => ({ id: Number(z.id), text: z.text as string, seit: z.tag as string, woher: WOHER[z.kanal] ?? "", regel: !!z.regel, gelernt: !!z.gelernt })) };
}

// ── Vergessen ───────────────────────────────────────────────────────────────

/** Aus demselben Satz hat Alfred oft auch eine Notiz ohne Aufgabe gemacht. Die geht mit, wenn die Tatsache gelöscht oder berichtigt
 * wird: Sonst fände er das Alte in seinen Unterlagen wieder. Notizen, aus denen eine Aufgabe wurde, bleiben. */
async function notizWeg(gespraechId: unknown): Promise<void> {
  if (!gespraechId) return;
  const satz = klartext((await db.query("SELECT text FROM gespraech WHERE id = $1", [gespraechId])).rows[0]?.text ?? "");
  if (satz.length < 12) return;
  await db.query(
    `DELETE FROM eintrag e WHERE e.quelle IN ('notiz','telegram') AND position($1 in regexp_replace(e.text, '\\s+', ' ', 'g')) > 0
       AND NOT EXISTS (SELECT 1 FROM aufgabe a WHERE a.eintrag_id = e.id AND a.stand <> 'abgelegt')`, [satz]);
}

/** Eine Tatsache löschen. Gibt ihren Wortlaut zurück, oder null, wenn es sie nicht mehr gibt. */
export async function vergessen(roh: unknown): Promise<string | null> {
  const id = Number(roh);
  if (!Number.isInteger(id) || id < 1) return null;
  const z = (await db.query("DELETE FROM wissen WHERE id = $1 RETURNING text, gespraech_id", [id])).rows[0];
  if (z) await notizWeg(z.gespraech_id);
  return z?.text ?? null;
}

// Wörter, mit denen Kim sagt, dass etwas weg soll, oder die in fast jedem Satz stehen. Sie sagen nichts darüber, was er meint
const WEG = /^(lösch|strei|vergi|verge|entfern|zurück|quatsch|unsinn|merk|gemer|wiss|weiß|gedächtn|gesagt|erzäh|stimm|falsch|geht|nimm|raus|inform|notiz|notier|alfred|forge|delet|remov|remem|memor|wrong|corre|note)/;

/** Welche Tatsachen meint Kim, wenn etwas weg soll? Dass er etwas vergessen haben will, erkennt das Modell am Sinn des Satzes.
 * Welcher Satz gemeint ist, sucht Alfred selbst: Im Test nannte das Modell dafür fast immer „Nummer 1“ und einmal alle.
 * Gemeint ist eine Tatsache, in der ein tragendes Wort aus Kims Satz steht. Ein Wort, das in vielen Tatsachen steht, zählt nicht.
 * Stimmt kein Wort überein, zählt, was inhaltlich am nächsten liegt. Passen mehr als drei, ist es nicht eindeutig: Dann kommt null
 * zurück und nichts wird gelöscht. */
/** Die Wörter aus Kims Satz, die sagen, worum es geht. */
export const themaWorte = (satz: string) => stichworte(satz).filter((s) => !WEG.test(s) && !nutzerName().toLowerCase().startsWith(s));

export function gemeintAus(satz: string, alle: Wissen[]): number[] | null {
  const grenze = Math.max(2, Math.ceil(alle.length * 0.3));
  const ids = new Set<number>();
  let zuViele = false;
  for (const s of themaWorte(satz)) {
    const da = alle.filter((w) => passtZu(w.text, [s]));
    if (da.length > grenze) zuViele = true;
    else for (const w of da) ids.add(w.id);
  }
  return ids.size > 3 || (!ids.size && zuViele) ? null : [...ids];
}

export async function gemeint(satz: string): Promise<number[] | null> {
  const alle = (await db.query("SELECT id, text FROM wissen ORDER BY id")).rows.map((z) => ({ id: Number(z.id), text: z.text as string }));
  const nachWort = gemeintAus(satz, alle);
  // Ohne ein Wort, das ein Thema nennt („Vergiss alles über mich“), wird nicht nach Ähnlichkeit geraten
  if (nachWort === null || nachWort.length || !themaWorte(satz).length) return nachWort;
  try {
    const [v] = await vektoren([satz.slice(0, 500)]);
    return (await db.query("SELECT id FROM wissen WHERE embedding IS NOT NULL AND embedding <=> $1 <= $2 ORDER BY embedding <=> $1 LIMIT 2", [vektorText(v), NAH])).rows.map((z) => Number(z.id));
  } catch (e) {
    log("Gedächtnis, Vergleich:", (e as Error).message);
    return [];
  }
}

/** Aus diesem Satz wird nichts gelernt: Er war eine Bitte an das Gedächtnis selbst („Das mit dem Zahnarzt stimmt nicht mehr, streich das“).
 * Sonst stünde, was Kim gerade gelöscht haben wollte, nach dem nächsten Lernen wieder da. */
export async function zaehltNicht(zeile?: number | null): Promise<void> {
  if (zeile) await db.query("UPDATE gespraech SET gemerkt = now(), lernen = false WHERE id = $1 AND von = 'du'", [zeile]);
}

/** Der Satz, den Kim zuletzt gesagt hat (in den letzten zehn Minuten, ohne die Zeile `ausser`), im Klartext. Ändert nichts. */
export async function letzterSatz(ausser?: number | null): Promise<string | null> {
  const zeilen = (await db.query(
    "SELECT text FROM gespraech WHERE von = 'du' AND zeit > now() - interval '10 minutes' AND id <> $1 ORDER BY id DESC LIMIT 6", [ausser ?? 0])).rows;
  const z = zeilen.find((x) => lohnt(x.text));
  return z ? klartext(z.text) : null;
}

/** Kim meint, was er gerade eben gesagt hat: Das wird nicht gelernt, und was daraus schon gelernt wurde, ist wieder weg.
 * `ausser` ist die Zeile mit der Bitte selbst. `satz` ist der gemeinte Satz im Klartext (für den Aufrufer, der auch die Notiz dazu zurücknimmt). */
export async function vergissLetztes(ausser?: number | null): Promise<{ satz: string; wissen: string[] } | null> {
  const zeilen = (await db.query(
    "SELECT id, text FROM gespraech WHERE von = 'du' AND zeit > now() - interval '10 minutes' AND id <> $1 ORDER BY id DESC LIMIT 6", [ausser ?? 0])).rows;
  const z = zeilen.find((x) => lohnt(x.text));
  if (!z) return null;
  await db.query("UPDATE gespraech SET gemerkt = now(), lernen = false WHERE id = $1", [z.id]);
  const weg = (await db.query("DELETE FROM wissen WHERE gespraech_id = $1 RETURNING text", [z.id])).rows.map((r) => r.text as string);
  return { satz: klartext(z.text), wissen: weg };
}

// ── Lernen ──────────────────────────────────────────────────────────────────

type Zahlen = { gelesen: number; neu: number; berichtigt: number; vergessen: number; rest: boolean };

// Kims Regeln: Berichtigt er etwas („nee, falsch“), wird das sofort eine feste Regel. Erst sollte das Lernen sie mit aufschreiben. In der
// Probe mit 10 erfundenen Gesprächen ließ es Anweisungen weg („Bitten und Befehle sind kein Wissen“), und eine weitere Zeile dazu kostete
// gewöhnliches Wissen. Deshalb eine eigene, enge Frage je Zeile von Kim
export const REGEL_FRAGE = (nr: number) => fest`RÜCKFRAGE zur Zeile KIM ${nr}: Sagt Kim dort, wie Alfred eine Art von Eingang (Mails, Briefe, Notizen, Aufgaben) künftig einsortieren oder behandeln soll? Etwa ob es auf die Liste kommt oder abgelegt wird, wie wichtig oder dringend es ist, ob es ein Termin ist, ob Alfred dafür etwas vorbereitet.
Antworte als JSON in einer Zeile:
"eingang": welche Art von Eingang die Zeile meint (etwa "Prospekte von Baumärkten", "Rundbriefe vom Gartenverein"), oder "", wenn sie keine Art von Mails, Briefen, Notizen oder Aufgaben meint.
"gilt": "immer", wenn Kim für diese Art von Eingang festlegt, wie Alfred sie künftig sortiert. "nur_diesmal", wenn er nur eine einzelne Sache berichtigt, die gerade besprochen wird. "keine", wenn die Zeile nichts darüber sagt, wie Alfred Eingänge sortiert (etwa eine Tatsache über Kim, sein Zuhause oder seine Gewohnheiten).
"regel": bei "immer" die Regel als ein Satz über Alfred, so allgemein, wie Kim sie gemeint hat, nicht allgemeiner ("Alfred legt Prospekte von Baumärkten ab."). Sonst "".`;
const REGEL_SCHEMA = {
  type: "object",
  properties: { eingang: { type: "string" }, gilt: { type: "string", enum: ["immer", "keine", "nur_diesmal"] }, regel: { type: "string" } },
  required: ["eingang", "gilt", "regel"],
};
const REGEL_SYSTEM = fest`Du hilfst Alfred, Kims Organisationshilfe, sich zu merken, wie Kim seine Sachen einsortiert haben will.
Du bekommst ein Stück Gespräch. Zeilen mit "KIM 1:", "KIM 2:" hat Kim selbst gesagt. ALFRED-Zeilen stehen nur da, damit du verstehst, worum es geht.`;

/** Die Regeln aus einem Stück Gespräch, je Zeile von Kim eine Frage. Ohne Antwort keine Regel. */
export async function regelnAus(gespraech: string, zeilen: number): Promise<Schritt[]> {
  const aus: Schritt[] = [];
  for (let nr = 1; nr <= zeilen; nr++) {
    try {
      const w = await denken<{ eingang?: string; gilt?: string; regel?: string }>(REGEL_SYSTEM, `GESPRÄCH:\n${gespraech}\n\n${REGEL_FRAGE(nr)}`, REGEL_SCHEMA, 60, 120);
      const text = String(w.regel ?? "").replace(/\s+/g, " ").trim();
      // Ohne eine Art von Eingang ist es keine Regel fürs Einsortieren (in der Probe wurde sonst „Kaffee schwarz“ eine)
      if (w.gilt === "immer" && String(w.eingang ?? "").trim() && text.length >= 8 && text.length <= 300 && !text.endsWith("?")) aus.push({ aus: nr, ersetzt: 0, text, regel: true });
    } catch (e) { log("Gedächtnis, Rückfrage Regel:", (e as Error).message); }
  }
  return aus;
}

/** Einen Stapel neuer Sätze lesen und das Gedächtnis nachführen. Was gelesen ist, wird nie wieder vorgelegt. */
export async function lernen(): Promise<Zahlen> {
  const zahlen: Zahlen = { gelesen: 0, neu: 0, berichtigt: 0, vergessen: 0, rest: false };
  const offen = (await db.query("SELECT id, text, kanal, lernen FROM gespraech WHERE von = 'du' AND gemerkt IS NULL ORDER BY id LIMIT $1", [STAPEL + 1])).rows;
  if (!offen.length) return zahlen;
  zahlen.rest = offen.length > STAPEL;
  const stapel = offen.slice(0, STAPEL);
  const ids = stapel.map((z) => Number(z.id));
  const abhaken = () => db.query("UPDATE gespraech SET gemerkt = now() WHERE id = ANY($1::bigint[])", [ids]);
  if (!stapel.some((z) => z.lernen && lohnt(z.text))) { await abhaken(); return zahlen; }

  // Das Gespräch drumherum gehört dazu, sonst sind „das“ und „er“ nicht zu verstehen: zwei Zeilen davor und Alfreds Antwort danach
  const zeilen = (await db.query(
    "SELECT id, von, text, lernen, gemerkt IS NOT NULL AS gemerkt FROM gespraech WHERE id BETWEEN $1 AND $2 ORDER BY id", [ids[0] - 2, ids[ids.length - 1] + 1])).rows
    .map((z) => ({ id: Number(z.id), von: z.von, text: z.text, lernen: z.lernen, gemerkt: z.gemerkt })) as Zeile[];
  const { text, quellen } = abschrift(zeilen);
  const kanal = new Map(stapel.map((z) => [Number(z.id), z.kanal as string]));

  // Was Alfred dazu schon weiß: bei einer kleinen Liste alles, sonst das, was den neuen Sätzen am nächsten liegt
  // (Was Kim Alfred beigebracht hat, steht nicht dabei: Sonst ersetzt eine Tatsache eine Anleitung)
  const anzahl = Number((await db.query("SELECT count(*) AS n FROM wissen WHERE anlass IS NULL")).rows[0].n);
  let bekannt: { id: number; text: string }[];
  if (anzahl <= 40) bekannt = (await db.query("SELECT id, text FROM wissen WHERE anlass IS NULL ORDER BY id")).rows;
  else {
    const v = await vektoren(quellen.map((id) => klartext(zeilen.find((z) => z.id === id)!.text).slice(0, 500)));
    const gefunden = new Map<number, string>();
    for (const einer of v) {
      for (const z of (await db.query("SELECT id, text FROM wissen WHERE anlass IS NULL ORDER BY embedding <=> $1 LIMIT 6", [vektorText(einer)])).rows) gefunden.set(Number(z.id), z.text);
    }
    bekannt = [...gefunden].slice(0, 30).map(([id, t]) => ({ id, text: t }));
  }
  const eingabe = `BEKANNT:\n${bekannt.length ? bekannt.map((b, i) => `${i + 1}. ${b.text}`).join("\n") : "(noch nichts)"}\n\nGESPRÄCH:\n${text}`;
  const schritte = pruefen(await denken(SYSTEM, eingabe, SCHEMA, 90, 400), quellen.length, bekannt.length);
  zahlen.gelesen = quellen.length;

  const neueRegeln = await regelnAus(text, quellen.length);
  const alle = [...neueRegeln, ...schritte];
  const mitText = alle.filter((s) => s.text);
  const v = mitText.length ? await vektoren(mitText.map((s) => s.text)) : [];
  // Schreibt das Lernen dieselbe Anweisung als gewöhnliches Wissen auf, gilt die Regel. Ersetzt es damit einen alten Satz, ersetzt
  // ihn die Regel
  const doppelt = new Set<Schritt>();
  for (const r of neueRegeln) {
    for (const s of schritte) {
      if (!s.text || s.aus !== r.aus || abstand(v[mitText.indexOf(r)], v[mitText.indexOf(s)]) > NAH) continue;
      doppelt.add(s);
      if (s.ersetzt && !r.ersetzt) r.ersetzt = s.ersetzt;
    }
  }
  for (const s of alle) {
    if (doppelt.has(s)) continue;
    const quelle = quellen[s.aus - 1];
    const alt = s.ersetzt ? Number(bekannt[s.ersetzt - 1].id) : 0;
    if (!s.text) {
      if (await vergessen(alt)) zahlen.vergessen++;
      continue;
    }
    const vektor = vektorText(v[mitText.indexOf(s)]);
    // Fast derselbe Satz wie einer, den es schon gibt (auch „dienstags“ gegen „mittwochs“): Der neuere gilt, verdoppelt wird nichts
    const nah = alt ? null : (await db.query("SELECT id, embedding <=> $1 AS abstand FROM wissen WHERE embedding IS NOT NULL AND anlass IS NULL ORDER BY embedding <=> $1 LIMIT 1", [vektor])).rows[0];
    const ziel = alt || (nah && Number(nah.abstand) <= GLEICH ? Number(nah.id) : 0);
    if (ziel) {
      await notizWeg((await db.query("SELECT gespraech_id FROM wissen WHERE id = $1", [ziel])).rows[0]?.gespraech_id);
      const r = await db.query("UPDATE wissen SET text = $2, embedding = $3, gespraech_id = $4, kanal = $5, regel = $6, geaendert = now() WHERE id = $1", [ziel, s.text, vektor, quelle, kanal.get(quelle) ?? null, !!s.regel]);
      if (r.rowCount) { zahlen.berichtigt++; continue; }
    }
    await db.query("INSERT INTO wissen (text, embedding, gespraech_id, kanal, regel) VALUES ($1,$2,$3,$4,$5)", [s.text, vektor, quelle, kanal.get(quelle) ?? null, !!s.regel]);
    zahlen.neu++;
  }
  await abhaken();
  return zahlen;
}

// Gelernt wird, wenn gerade niemand mit Alfred spricht: Das Modell im Haus hat nur einen Platz, und eine Antwort geht vor.
let ruhig: () => boolean = () => true;
let wecker: ReturnType<typeof setTimeout> | null = null;
let laeuft = false;

/** Wer weiß, ob gerade ein Gespräch läuft, sagt es dem Gedächtnis. */
export function ruheFrage(frage: () => boolean) { ruhig = frage; }

/** Es gibt etwas Neues zu lesen: bald nachsehen. Jeder weitere Satz schiebt das auf. */
export function anstossen(ms = WARTEN_MS) {
  if (!an()) return;
  if (wecker) clearTimeout(wecker);
  wecker = setTimeout(() => { wecker = null; void runde(); }, ms);
  wecker.unref?.();
}

async function runde() {
  if (laeuft) return;
  if (!ruhig()) { anstossen(); return; }
  laeuft = true;
  try {
    await nachgelesen();
    const offen = Number((await db.query("SELECT count(*) AS n FROM gespraech WHERE von = 'du' AND gemerkt IS NULL")).rows[0].n);
    if (!offen) return;
    let rest = false;
    // Nur Läufe, in denen das Modell etwas gelesen hat, stehen unter „Was Alfred zuletzt getan hat“
    const z = await lernen();
    rest = z.rest;
    if (z.gelesen) {
      await lauf("gedaechtnis", async () => ({ gelesen: z.gelesen, neu: z.neu, berichtigt: z.berichtigt, vergessen: z.vergessen }));
      log(`Gedächtnis: ${z.gelesen} ${z.gelesen === 1 ? "Satz" : "Sätze"} gelesen, ${z.neu} neu, ${z.berichtigt} berichtigt, ${z.vergessen} vergessen`);
    }
    if (rest) anstossen(3000);
  } catch (e) {
    log("Gedächtnis:", (e as Error).message);
    anstossen(10 * 60_000);      // das Modell antwortet gerade nicht: später noch einmal, die Sätze laufen nicht weg
  } finally {
    laeuft = false;
  }
}
