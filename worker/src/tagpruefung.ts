// Passt das Datum, das das Modell ausgerechnet hat, zu dem Wochentag im Text? Um den Jahreswechsel liegt es gern einen Tag daneben. Den
// Widerspruch findet der Code (tagStimmig), aber ob der Wochentag überhaupt zu dieser Sache gehört, entscheidet er nicht selbst:
// Bürozeiten „Montag bis Freitag“ oder „Dienstag ist Müllabfuhr, erinnere mich am Abend vorher“ nennen auch einen. Darum eine enge Frage,
// nur bei einem Widerspruch. Ohne ein klares Ja bleibt der Tag des Modells.
import { fest, log, tagStimmig, wochentagDeutsch } from "./grundlagen.ts";
import { gespraechRunde } from "./denker.ts";

// „Trägt Alfred den Tag ein?“ statt „Ist die Sache dran?“: Bei „schreib auf“ oder „schieb das“ verneinte das Modell sonst, weil das Aufschreiben
// ja jetzt geschieht
const TAG_FRAGE = fest`Alfred, Kims Assistent, trägt zu einem Text einen Tag ein und fragt sich, ob es der Wochentag ist, der im Text steht. Antworte mit genau einem Wort:
Ja: Es ist an diesem Wochentag, soll an ihm oder bis zu ihm getan werden, oder es soll auf ihn gelegt werden.
Nein: Es ist an einem anderen Tag, etwa davor, danach, morgen oder nach einer Frist, und der Wochentag gehört im Text zu etwas anderem.`;

/** Ein Text mit Daten, die das Modell ausgerechnet hat, nach der Prüfung. `sache` sagt, worum es geht, ohne den Tag. */
export async function tagGeprueft(roh: string, text: string, sache: string, sekunden = 8): Promise<string> {
  const fraglich = new Set<number>();
  tagStimmig(roh, text, (tag) => { fraglich.add(tag); return false; });
  if (!fraglich.size) return tagStimmig(roh, text);
  const gilt = new Set<number>();
  for (const tag of fraglich) {
    try {
      const r = await gespraechRunde([{ role: "system", content: TAG_FRAGE }, { role: "user", content: `TEXT: ${text.slice(0, 6000)}\n\nWORUM ES GEHT: ${sache.slice(0, 200)}\n\nIst der ${wochentagDeutsch(tag)} der Tag, den Alfred dafür einträgt?` }], [], sekunden, 6, () => {}, 0);
      if (/^\W*(ja|yes)\b/i.test(r.text)) gilt.add(tag);
    } catch (e) { log("Tag geprüft?", (e as Error).message); }
  }
  log(`Tag geprüft: ${[...fraglich].map((t) => `${wochentagDeutsch(t)} ${gilt.has(t) ? "gilt" : "gehört nicht dazu"}`).join(", ")}`);
  return tagStimmig(roh, text, (tag) => gilt.has(tag));
}
