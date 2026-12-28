// Zwischen geschriebener und gesprochener Sprache übersetzen. Reine Textarbeit, ohne Datenbank und ohne Ton.
// - befehl(): Aus einem gesprochenen oder frei getippten Satz wird ein Befehl ("Was ist heute dran?" → "/heute").
// - istFrage(): Ist der Satz eine Frage an Alfred? stichworte(): die tragenden Wörter einer Frage.
// - fuersOhr(): Aus einer Chat-Nachricht wird ein Text, den eine Stimme vorlesen kann.
// - geist(): erkennt, was die Spracherkennung bei Stille gern erfindet.
import { spr, englisch } from "./grundlagen.ts";

const ZAHL: Record<string, string> = {
  "1": "1", eins: "1", eine: "1", erste: "1", ersten: "1", erstes: "1",
  "2": "2", zwei: "2", zweite: "2", zweiten: "2", zweites: "2",
  "3": "3", drei: "3", dritte: "3", dritten: "3", drittes: "3",
  one: "1", first: "1", two: "2", second: "2", three: "3", third: "3",
};
const TAT: [RegExp, string][] = [
  [/^(erledigt|fertig|geschafft|gemacht|getan|abhaken|abgehakt|ok|done|finished|complete|completed)$/, "erledigt"],
  [/^(morgen|später|verschieben|verschoben|tomorrow|later|postponed?)$/, "morgen"],
  [/^(unwichtig|weg|streichen|gestrichen|raus|unimportant|drop|dropped)$/, "unwichtig"],
];

/** Macht aus einem Satz einen Befehl, wenn er eindeutig einer ist. Sonst kommt der Satz unverändert zurück
 * (dann ist er eine Notiz). Erkannt werden nur ganze Sätze: „Heute Oma anrufen“ bleibt eine Notiz. */
export function befehl(roh: string): string {
  const text = roh.trim();
  // Die Befehle heißen im Code deutsch, auf Englisch schreibt man /today, /open, /help, /pause und /resume
  if (text.startsWith("/")) return text.replace(/^\/(today|open|pause|resume)\b/i, (_, b: string) => ({ today: "/heute", open: "/offen", pause: "/anhalten", resume: "/weiter" })[b.toLowerCase()]!);
  const satz = text.toLowerCase().replace(/[.!?,;:„“"']/g, " ").replace(/\s+/g, " ").trim().replace(/^(hallo |hey |hi )?alfred /, "");
  if (!satz || satz.length > 80) return text;

  if (/^(heute|was (ist|steht|liegt|gibt es|gibts|habe ich|hab ich|muss ich)( denn)?( für)? heute( (an|dran|vor|auf dem plan|zu tun|machen|tun|los))?|was (ist|steht) (heute )?(an|dran)|(wie ist |zeig mir |was ist |sag mir )?(mein|meinen|der|den) plan( für heute)?|was ist heute dran)$/.test(satz)) return "/heute";
  if (/^(today|(so )?what( s| is) (on|up|due|planned)( for)? today|what( s| is) on( for)?( today)?|what do i have( to do)?( on)? today|(show me |tell me |what( s| is) )?my (plan|day)( for today)?)$/.test(satz)) return "/heute";
  if (/^(what( s| is) (still )?(open|left)( to do)?|(show me )?(everything|all) (that s )?open|(all )?open tasks)$/.test(satz)) return "/offen";
  if (/^(help|what can you do( for me)?|how do you work)$/.test(satz)) return "/hilfe";
  // Der Gruß, auf den Alfred den Tag erzählt („Guten Morgen“). Als Abkürzung, weil das Modell einmal auf „Good morning.“ nur kurz grüßte
  // und „Dein Plan sieht drei Aufgaben vor“ sagte, statt zu erzählen
  if (/^(guten morgen|good morning|morgen|moin( moin)?)( alfred)?$/.test(satz)) return "/heute";
  if (/^(was ist( denn)?( noch)?( alles)? offen|was ist noch zu tun|(zeig mir |sag mir )?alles offene|(alle )?offene(n)? aufgaben|was steht noch aus)$/.test(satz)) return "/offen";
  if (/^(hilfe|was kannst du( alles)?( tun| machen)?|wie funktionierst du|was geht)$/.test(satz)) return "/hilfe";

  // „Eins ist erledigt“, „die Zwei auf morgen“, „Nummer drei streichen“, „das Erste habe ich geschafft“
  const m = /^(?:nummer |punkt |ding |aufgabe |die |das |der |den |number |task |the )*([a-z0-9]+)(?: bitte| one| please)?(?: ist| habe ich| hab ich| auf| kann| kommt| is| to| can wait until)* ([a-zäöü]+)(?: gemacht| werden)?$/.exec(satz);
  if (m && ZAHL[m[1]]) {
    const tat = TAT.find(([muster]) => muster.test(m[2]));
    if (tat) return `${ZAHL[m[1]]} ${tat[1]}`;
  }
  return text;
}

/** „1 erledigt“, „2 morgen“, „3“: eine Nummer aus dem Plan von heute abhaken. */
export const ABHAKEN = /^([1-3])\s*(erledigt|fertig|ok|done|morgen|später|unwichtig|weg|tomorrow|later|unimportant|drop)?\.?$/i;

/** Entscheidet das Modell, was aus dem Satz wird (Antwort, Notiz oder Vergessen)? Ja, bei allem, was Kim frei sagt oder schreibt:
 * Alfred soll am Sinn erkennen, was gemeint ist, nicht an bestimmten Wörtern. Befehle mit Schrägstrich und Nummern
 * sind Abkürzungen und sofort erledigt. Lange und mehrzeilige Texte sind immer eine Notiz. */
export const fragtModell = (text: string): boolean => { const t = text.trim(); return !!t && !t.startsWith("/") && !ABHAKEN.test(t) && t.length <= 500 && !t.includes("\n"); };

/** Wartet Kim am Sprachgerät auf eine Antwort? Ja, außer bei einem langen oder mehrzeiligen Text: Der ist immer eine Notiz.
 * Auch bei Befehlen: Einmal war „Good morning“ eine Abkürzung zum Morgengespräch, das Gerät wartete aber nur 1,5 Sekunden
 * auf das Erzählen und sagte dann „Notiert: Good morning“. */
export const wartetAufAntwort = (text: string): boolean => {
  const b = befehl(text).trim();
  return !!b && (b.startsWith("/") || ABHAKEN.test(b) || fragtModell(b));
};

// Höfliche Aufträge in Frageform: „Kannst du mich an den Zahnarzt erinnern?“
const AUFTRAG = /^(kannst|kannste|könntest|würdest|magst|willst) du\b|^(erinner|notier|merk|schreib|trag|denk|plan|setz|nimm)\w* (du|dir|mich|mir|bitte)\b|^(can|could|would|will) you\b|^(please |remind me|note |make a note|remember |write |add |put )/;

const VORSPANN = /^((und|aber|also|sag mal|sag mir|weißt du|kannst du mir sagen|and|but|so|tell me|do you know)[,:]?\s+)+/i;
const FRAGEWORT = /^(wie|was|wann|wo|wer|wen|wem|wessen|warum|wieso|weshalb|wozu|woher|wohin|womit|worum|wieviel|welche[rsmn]?|how|what(?:['’]s)?|when|where|who|whose|why|which)\s/i;

/** Ist der Satz eine Frage an Alfred? Dann antwortet er, statt eine Notiz daraus zu machen.
 * Als Frage zählt, was nur aus Fragen besteht. Die Spracherkennung setzt das Fragezeichen meist selbst, zerlegt eine Frage aber
 * manchmal in zwei ("Wie weit noch? Bis zum Sommer?") oder lässt es weg ("Wann ist Pfingsten"): Dann zählt das Fragewort vorn,
 * aber nur in einem Satz ohne Komma ("Wann der Elternabend ist, noch klären" ist eine Notiz).
 * Alles andere bleibt eine Notiz, damit nichts verloren geht: Aussage und Frage gemischt, mehrere Zeilen, höfliche Aufträge in Frageform. */
export function istFrage(roh: string): boolean {
  const text = roh.trim();
  if (text.startsWith("/") || text.length > 300 || text.includes("\n")) return false;
  const kern = text.replace(/^(hallo|hey|hi)?\s*alfred[.!,]?\s+/i, "");
  const satz = kern.toLowerCase().replace(/[.!?,;:„“"']/g, " ").replace(/\s+/g, " ").trim();
  if (satz.length < 4 || AUFTRAG.test(satz)) return false;
  const saetze = kern.split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter(Boolean);
  if (saetze.every((s) => /\?["“”'»]?$/.test(s))) return true;
  const direkt = kern.replace(VORSPANN, "");
  return saetze.length === 1 && !direkt.includes(",") && FRAGEWORT.test(direkt);
}

// Wörter, die in fast jeder Frage stehen und nichts über ihr Thema sagen
const OHNE_GEWICHT = new Set(("aufgabe aufgaben heute heutigen morgen gestern meine meinen meiner meinem wieso warum weshalb wann welche welcher welches " +
  "steht stehen stand nicht drin drauf dabei dass mich soll sollte sollen muss musste kann konnte habe hast hatte gibt noch schon alfred plan liste " +
  "eigentlich denn auch eine einen einer einem eines über wegen bitte dran offen offene offenen wird werden wurde sind sein mein dein dich oder aber " +
  "wenn dann doch mehr sehr viel viele alles alle etwas dinge ding sache sachen woche wochen tage tagen diese dieser dieses diesem wieder immer " +
  "davon dazu damit daran darauf haben hattest hatten gerade jetzt vorhin früh nichts irgendwas genau also eben halt ganz frist fristen todo todos " +
  "machen mache macht sagen sagst sagt weiß weißt kannst könnte würde frage fragen antwort kommt kommen geht gehen gestanden stimmt wirklich").split(" "));
const OHNE_GEWICHT_EN = new Set(("the and for are was were but not you your yours his her hers its our ours their they them she him who whom whose why how what when where which that this these those there here " +
  "have has had having does did done doing can could would should shall will may might must need needs want wants get gets got give let make made take put set say said says tell told ask asked know think see look find found show " +
  "task tasks today tomorrow yesterday tonight morning evening week weeks day days month next last again always never ever now then than just still already also only even very much many more most some any all every each both other another " +
  "with without about above below from into onto over under until before after since because while during out off one two three first second thing things something anything nothing everything someone anyone " +
  "alfred plan list board please thanks thank yes too really going come comes came went mean means like time isn aren wasn don doesn didn won couldn wouldn shouldn hasn haven").split(" "));

/** Die tragenden Wörter einer Frage als Wortstämme, um Aufgaben zum Thema zu finden („Keller“ findet auch „Kellerabteil“). */
export function stichworte(frage: string): string[] {
  // Auf Englisch tragen auch kurze Wörter das Thema („car“, „tax“, „gym“)
  const woerter = frage.toLowerCase().match(englisch() ? /[a-zäöüß0-9]{3,}/g : /[a-zäöüß0-9]{4,}/g) ?? [], ohne = englisch() ? OHNE_GEWICHT_EN : OHNE_GEWICHT;
  return [...new Set(woerter.filter((w) => !ohne.has(w)).map((w) => (w.length > 6 ? w.slice(0, -2) : w)))].slice(0, 8);
}

/** Kommt einer der Wortstämme im Text vor? */
export const passtZu = (text: string, staemme: string[]) => staemme.some((s) => text.toLowerCase().includes(s));

const TAGE: Record<string, string> = { Mo: "Montag", Di: "Dienstag", Mi: "Mittwoch", Do: "Donnerstag", Fr: "Freitag", Sa: "Samstag", So: "Sonntag" };
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const TAGE_EN: Record<string, string> = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
const MONATE_EN: Record<string, string> = { Jan: "January", Feb: "February", Mar: "March", Apr: "April", Jun: "June", Jul: "July", Aug: "August", Sep: "September", Sept: "September", Oct: "October", Nov: "November", Dec: "December" };
const MONAT_EN = Object.keys(MONATE_EN).join("|");
/** Ausschreiben für eine englische Stimme: „Tue 5 Jan“, „17:30“, „20 min“ werden zu „Tuesday 5 January“, „5:30 PM“, „20 minutes“. */
const ausgeschriebenEn = (t: string): string => t
  .replace(/[ \t]*·[ \t]*/g, ", ")
  .replace(new RegExp(`\\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\\b(?=,? (?:\\d|${MONAT_EN}))`, "g"), (_, w: string) => TAGE_EN[w])
  .replace(new RegExp(`\\b(\\d{1,2}) (${MONAT_EN})\\b`, "g"), (_, d: string, m: string) => `${d} ${MONATE_EN[m]}`)
  .replace(new RegExp(`\\b(${MONAT_EN}) (\\d{1,2})\\b`, "g"), (_, m: string, d: string) => `${MONATE_EN[m]} ${d}`)
  .replace(/\b(\d{1,2}):(\d{2})\b(?!:)(\s?[AaPp]\.?[Mm]\b\.?)?/g, (ganz, std: string, min: string, halb?: string) => {
    const h = Number(std);
    if (h > 23 || Number(min) > 59) return ganz;
    const zeit = `${h % 12 || 12}${min === "00" ? "" : Number(min) < 10 ? ` oh ${Number(min)}` : `:${min}`}`;
    return `${zeit} ${halb ? (/p/i.test(halb) ? "PM" : "AM") : h < 12 ? "AM" : "PM"}`;
  })
  .replace(/\b(\d+) mins?\b\.?/g, (_, n: string) => (n === "1" ? "one minute" : `${n} minutes`))
  .replace(/\b(\d+) hrs?\b\.?/g, (_, n: string) => (n === "1" ? "one hour" : `${n} hours`))
  .replace(/\bmph\b/g, "miles per hour").replace(/\bkm\/h\b/g, "kilometres per hour")
  .replace(/(^|\s)\/(today|open|help|pause|resume)\b/g, "$1$2");

/** Macht aus einer Nachricht (mit den Auszeichnungen aus dem Chat) einen Text zum Vorlesen:
 * keine Zeichen, die man nicht sprechen kann, Daten und Uhrzeiten ausgeschrieben, höchstens `laenge` Zeichen. */
export function fuersOhr(nachricht: string, laenge = 600): string {
  let t = nachricht
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}→]/gu, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[„“”"«»]/g, "");
  // Erst ausschreiben, was eine Stimme sonst buchstabiert (ein Datum endet mit einem Punkt, der kein Satzende ist) …
  t = englisch() ? ausgeschriebenEn(t) : t
    .replace(/[ \t]*·[ \t]*/g, ", ")
    .replace(/\b(Mo|Di|Mi|Do|Fr|Sa|So)\.? (?=\d{1,2}\.\d{1,2}\.)/g, (_, tag: string) => `${TAGE[tag]}, `)
    .replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})?/g, (ganz, tag: string, monat: string, jahr?: string) =>
      MONATE[Number(monat) - 1] ? `${Number(tag)}. ${MONATE[Number(monat) - 1]}${jahr ? ` ${jahr}` : ""}` : ganz)
    .replace(/\b(\d{1,2}):(\d{2})( Uhr)?/g, (_, std: string, min: string) => `${Number(std)} Uhr${min === "00" ? "" : ` ${Number(min)}`}`)
    .replace(/\b(\d+) Min\b\.?/g, (_, n: string) => (n === "1" ? "eine Minute" : `${n} Minuten`))
    .replace(/\b(\d+) Std\b\.?/g, (_, n: string) => (n === "1" ? "eine Stunde" : `${n} Stunden`))
    .replace(/(^|\s)\/(heute|offen|hilfe)\b/g, "$1$2");
  // … dann werden Zeilen zu Sätzen, Aufzählungspunkte verschwinden
  t = t.split("\n").map((z) => z.replace(/^\s*[•\-–*]\s*/, "").replace(/\s+/g, " ").trim()).filter(Boolean)
    .map((z) => (/[.!?:]$/.test(z) ? z : z + ".")).join(" ")
    .replace(/\s+([,.!?:])/g, "$1").replace(/,\./g, ".").replace(/([.!?:]){2,}/g, "$1").replace(/\s+/g, " ").trim();
  if (t.length <= laenge) return t;
  // Am Satzende kürzen und sagen, dass es weitergeht
  const stueck = t.slice(0, laenge);
  const ende = Math.max(stueck.lastIndexOf(". "), stueck.lastIndexOf("! "), stueck.lastIndexOf("? "));
  return (ende > laenge / 3 ? stueck.slice(0, ende + 1) : stueck.replace(/\s+\S*$/, "") + ".") + spr` Den Rest findest du im Chat.`;
}

// Was Whisper aus Stille, Rauschen oder Musik macht: Sätze aus Untertiteln, mit denen es gelernt hat.
const GEISTER = [
  /untertitel/i, /amara\.org/i, /vielen dank f(ü|ue)rs zuschauen/i, /danke f(ü|ue)rs zuschauen/i, /bis zum n(ä|ae)chsten mal/i,
  /copyright/i, /swr \d{4}/i, /zdf/i, /thanks for watching/i, /^\W*(musik|applaus|stille)\W*$/i,
];

/** Ist das gar nichts Gesagtes? Leer, nur Zeichen, oder ein Satz, den die Erkennung bei Stille erfindet. */
export function geist(text: string): boolean {
  const t = text.trim();
  return !/[a-zäöüß0-9]/i.test(t) || GEISTER.some((g) => g.test(t)) || (englisch() && /^\W*(you|music|applause|silence)\W*$|thank you for (watching|listening)|\bsubscribe\b/i.test(t));
}

/** Was vom Feld `feld` schon dasteht, während das Modell sein JSON noch schreibt ({"art":"antwort","antwort":"Heute sind es zw…).
 * `zu` sagt, ob das Feld schon abgeschlossen ist. Steht das Feld noch nicht da, kommt null. */
export function feldBisher(json: string, feld: string): { text: string; zu: boolean } | null {
  const start = json.match(new RegExp(`"${feld}"\\s*:\\s*"`));
  if (!start || start.index === undefined) return null;
  let text = "";
  for (let i = start.index + start[0].length; i < json.length; i++) {
    const z = json[i];
    if (z === '"') return { text, zu: true };
    if (z !== "\\") { text += z; continue; }
    const n = json[++i];
    if (n === undefined) break;                                   // das Fluchtzeichen ist noch nicht vollständig
    if (n === "u") {
      const hex = json.slice(i + 1, i + 5);
      if (hex.length < 4) break;
      text += String.fromCharCode(parseInt(hex, 16)); i += 4;
    } else text += n === "n" ? "\n" : n === "t" ? " " : n === "r" || n === "b" || n === "f" ? "" : n;
  }
  return { text, zu: false };
}

const KURZ = /(^|[\s(„"])(z|b|d|h|u|a|o|s|v|i|e|ca|nr|dr|prof|st|str|tel|bzw|usw|evtl|ggf|inkl|zzgl|max|min|mind|vgl|abs|art|co|sog|bzgl)\.$/i;

const KURZ_EN = /(^|[\s(“"])(e\.g|i\.e|eg|ie|mr|mrs|ms|dr|prof|vs|approx|inc|ltd|jr|sr|[a-z])\.$/i;

/** Die ganzen Sätze eines Textes, der noch wächst. Der letzte Satz zählt erst, wenn der Text fertig ist (`zu`).
 * Ein Punkt nach einer kurzen Zahl ("am 24. Dezember") oder einer Abkürzung ("z. B.") beendet keinen Satz, nach einer
 * langen Zahl ("im Jahr 2027. Es sind …") schon.
 * Mit `fruehStart` darf das allererste Stück schon an einem Komma enden, wenn bis dahin genug gesagt ist: So fängt Alfred
 * auch bei einem langen ersten Satz früh an zu sprechen. Danach geht es in ganzen Sätzen weiter, damit es nicht abgehackt klingt. */
export function ganzeSaetze(text: string, zu: boolean, fruehStart = false): string[] {
  const saetze: string[] = [];
  let von = 0;
  for (let i = 0; i < text.length; i++) {
    if (fruehStart && !saetze.length && ",;:".includes(text[i]) && /\s/.test(text[i + 1] ?? "") && text.slice(0, i).trim().length >= 25) {
      saetze.push(text.slice(0, i + 1).trim());
      von = i + 1;
      continue;
    }
    if (!".!?…".includes(text[i])) continue;
    let ende = i + 1;
    while (ende < text.length && "\"“”'»)".includes(text[ende])) ende++;
    if (ende >= text.length || !/\s/.test(text[ende])) continue;      // der Satz geht noch weiter (oder der Text hört hier erst einmal auf)
    const bisHier = text.slice(von, i + 1);
    // „am 24. Dezember“ gibt es nur auf Deutsch, auf Englisch endet da der Satz
    if (text[i] === "." && ((!englisch() && /(^|\D)\d{1,2}\.$/.test(bisHier)) || (englisch() ? KURZ_EN : KURZ).test(bisHier))) continue;
    if (bisHier.trim().length < 2) continue;
    saetze.push(text.slice(von, ende).trim());
    von = ende;
  }
  const rest = text.slice(von).trim();
  if (zu && rest) saetze.push(rest);
  return saetze;
}
