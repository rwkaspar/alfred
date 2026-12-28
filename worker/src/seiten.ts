// Alfreds Seiten in der Sprache des Menschen. Geschrieben sind sie auf Deutsch. Für Englisch steht in sprachen/seiten.en.json je Seite,
// welches Stück durch welches ersetzt wird, und zwar wörtlich, mit so viel Umgebung, dass es nur dort trifft, wo es gemeint ist
// („>Wetter<“ statt „Wetter“). Ersetzt wird in einem Durchgang, die längsten Stücke zuerst: So trifft keines in etwas schon Übersetztes.
// seiten.test.ts prüft, dass jedes Stück noch auf der Seite steht und nichts Deutsches übrig bleibt.
import { readFileSync } from "node:fs";
import { englisch, gebiet, TZ } from "./grundlagen.ts";

export const SEITEN_EN: Record<string, Record<string, string>> = (() => {
  try { return JSON.parse(readFileSync(new URL("../sprachen/seiten.en.json", import.meta.url), "utf8")); } catch { return {}; }
})();
const wortlaut = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Eine Seite in der Sprache, dem Gebiet (für Datum und Uhrzeit) und der Zeitzone des Menschen. */
export function seiteInSprache(datei: string, text: string): string {
  const w = englisch() ? SEITEN_EN[datei] ?? {} : {};
  const stuecke = Object.keys(w).sort((a, b) => b.length - a.length);
  if (stuecke.length) text = text.replace(new RegExp(stuecke.map(wortlaut).join("|"), "g"), (s) => w[s]);
  return text.replaceAll(`lang="de"`, `lang="${englisch() ? "en" : "de"}"`).replaceAll(`"de-DE"`, `"${gebiet()}"`).replaceAll(`"Europe/Berlin"`, `"${TZ}"`);
}
