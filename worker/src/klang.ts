// Ähnlich klingende Namen finden. Das Gehör zerlegt Namen gern in gewöhnliche Wörter („Eier und drei“ statt „Bayern 3“, „Rocken Tenne“ statt
// „Rock Antenne“). Das Sprachmodell kann nicht nach Klang vergleichen, der Code schon: mit der Kölner Phonetik, die gleich klingenden
// Buchstaben dieselbe Ziffer gibt.
import { englisch } from "./grundlagen.ts";

const ZAHL = { de: ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun"], en: ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"] };

/** Wie ein Name klingt, als Ziffernfolge. Zahlen zählen als gesprochenes Wort, Lücken zwischen Wörtern gar nicht. */
export function klang(name: string): string {
  const zahlen = ZAHL[englisch() ? "en" : "de"];
  const t = name.toLowerCase().replace(/\d/g, (d) => zahlen[Number(d)]).replace(/ß/g, "s").replace(/ph/g, "f").normalize("NFD").replace(/[^a-z]/g, "");
  let aus = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i], davor = t[i - 1] ?? "", danach = t[i + 1] ?? "";
    if (c === "h") continue;
    aus += "aeiouyj".includes(c) ? "0" : "bp".includes(c) ? "1" : "dt".includes(c) ? (danach && "csz".includes(danach) ? "8" : "2") : "fvw".includes(c) ? "3"
      : "gkq".includes(c) ? "4" : c === "c" ? (danach && "ahkloqrux".includes(danach) && !(davor && "sz".includes(davor)) ? "4" : "8") : c === "x" ? "48"
      : c === "l" ? "5" : "mn".includes(c) ? "6" : c === "r" ? "7" : "8";
  }
  aus = aus.replace(/(.)\1+/g, "$1");
  return aus.slice(0, 1) + aus.slice(1).replace(/0/g, "");
}

function abstand(a: string, b: string): number {
  let vor = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const zeile = [i];
    for (let j = 1; j <= b.length; j++) zeile.push(Math.min(vor[j] + 1, zeile[j - 1] + 1, vor[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    vor = zeile;
  }
  return vor[b.length];
}

/** Was unter den Namen fast so klingt wie das Gehörte, oder null. Höchstens ein Laut von fünf darf anders sein. Kurze Namen müssen ganz
 * gleich klingen, sonst passt zu vieles. Bei gleichem Klang gilt der erste, die Liste ist also nach Beliebtheit geordnet. */
export function klingtWie<T>(gehoert: string, liste: T[], name: (x: T) => string): T | null {
  const k = klang(gehoert);
  if (k.length < 3) return null;
  let best: T | null = null, wert = 1;
  for (const x of liste) {
    const n = klang(name(x));
    if (!n) continue;
    const w = abstand(k, n) / Math.max(k.length, n.length);
    if (w < wert && (w === 0 || (w <= 0.2 && Math.min(k.length, n.length) >= 5))) { best = x; wert = w; }
  }
  return best;
}

/** Dasselbe mitten in einem Satz („Mach mal bei an eins an“): Verglichen wird jedes Stück aus zwei bis vier Wörtern. In langen Sätzen und mit
 * einer langen Liste passt immer irgendetwas (bei jedem zweiten Satz): nur nehmen, wenn klar ist, dass es darum geht, oder mit wenigen Namen. */
export function klingtDarin<T>(satz: string, liste: T[], name: (x: T) => string): T | null {
  const woerter = satz.split(/\s+/).filter(Boolean), namen = liste.map((x) => ({ x, n: klang(name(x)) })).filter((y) => y.n.length >= 5);
  let best: T | null = null, wert = 1, laenge = 0;
  for (let i = 0; i < woerter.length; i++) for (let m = 2; m <= 4 && i + m <= woerter.length; m++) {
    const k = klang(woerter.slice(i, i + m).join(" "));
    if (k.length < 4) continue;
    for (const { x, n } of namen) {
      const w = abstand(k, n) / Math.max(k.length, n.length);
      if (w <= 0.2 && (w < wert || (w === wert && n.length > laenge))) { best = x; wert = w; laenge = n.length; }
    }
  }
  return best;
}
