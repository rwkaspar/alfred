// Die gemeinsame Einkaufsliste: leicht zu verwalten, von mehreren zu bearbeiten, und Alfred liest und ergänzt sie. Sie liegt in KitchenOwl
// (Dienst `einkauf`), Alfred spricht sie über dessen MCP-Server an (alfred.json, Server „einkauf“, Zugang
// EINKAUF_TOKEN). Alfred liest und ergänzt nur. Streichen, was gekauft ist, tut die Familie in der App: Dort sieht jeder, was weg ist, und
// nichts verschwindet, weil Alfred sich verhört hat.
//
// Was auf die Liste soll, sagt das Modell in einer eigenen Rückfrage (auskunft.ts). Wie es dort landet und was Alfred dazu sagt, macht
// dieser Code.

import { env, log, spr } from "./grundlagen.ts";
import { aufrufen, konfig } from "./mcp.ts";
import { h } from "./telegram.ts";

export const SERVER = "einkauf";

/** Ist die Einkaufsliste eingerichtet? Wird beim Start gelesen, wie das Internet. */
export const einkaufBereit = () => !!konfig().mcpServers?.[SERVER] && !!env("EINKAUF_TOKEN");

/** Ein Ding für die Liste: der Name, wie er auf dem Zettel steht, und die Menge, wenn Kim eine nennt. */
export type Ding = { name: string; menge: string };

const MENGE = /^(\d+(?:[.,]\d+)?\s*(?:x|kg|kilo|g|gramm|l|liter|ml|stück|stk\.?|packungen?|pck\.?|packs?|flaschen?|dosen?|gläser|glas|becher|tüten?|beutel|bund|rollen?|kisten?|tafeln?|netze?|(?:lbs?|pounds?|oz|ounces?|pints?|litres?|liters?|packets?|bottles?|cans?|tins?|jars?|bags?|boxes|box|loaves|loaf|rolls?|bunches|bunch|cartons?|dozen)(?:\s+of)?)?|(?:an?|one|two|three|four|five|six|ten|twelve)\s+(?:(?:pounds?|ounces?|pints?|litres?|liters?|packs?|packets?|bottles?|cans?|tins?|jars?|bags?|boxes|box|loaves|loaf|rolls?|bunches|bunch|cartons?|dozen|kilos?)(?:\s+of)?)|ein(?:e|en)?\s+(?:packung|flasche|dose|glas|becher|tüte|beutel|bund|rolle|kiste|tafel|netz|kilo|liter|stück)|zwei|drei|vier|fünf|sechs|zehn|zwölf)\s+(.+)$/i;

/** Die Dinge aus der Antwort des Modells: durch Komma oder „und“ getrennt, je Ding Name und Menge („6 Eier“ → Eier, 6).
 * Leeres und Doppeltes fällt weg, höchstens zehn: Mehr sagt niemand in einem Satz, und ein Ausreißer soll die Liste nicht füllen. */
export function dingeAus(text: unknown): Ding[] {
  const aus: Ding[] = [];
  for (const roh of String(text ?? "").split(/\s*(?:,|;|\n|\bund\b|\bsowie\b|\band\b)\s*/i)) {
    let t = roh.replace(/^[-•*\s]+|[.!?\s]+$/g, "").replace(/\s+/g, " ").trim();
    if (!t || /^(keine|nichts|none|nothing|-)$/i.test(t)) continue;
    let menge = "";
    const klammer = t.match(/^(.+?)\s*\(([^)]{1,30})\)$/);
    if (klammer) { t = klammer[1]; menge = klammer[2].trim(); }
    else {
      const m = t.match(MENGE);
      if (m) { menge = m[1].trim(); t = m[2].trim(); }
    }
    t = t.slice(0, 60);
    if (t && !aus.some((d) => d.name.toLowerCase() === t.toLowerCase())) aus.push({ name: t[0].toUpperCase() + t.slice(1), menge });
    if (aus.length >= 10) break;
  }
  return aus;
}

/** „Milch“, „Milch und Eier“, „Milch, Eier und Butter“ */
export const aufzaehlen = (namen: string[]) =>
  namen.length <= 1 ? (namen[0] ?? "") : spr`${namen.slice(0, -1).join(", ")} und ${namen[namen.length - 1]}`;

const mitMenge = (d: Ding) => (d.menge ? `${d.menge} ${d.name}` : d.name);

/** Was Alfred sagt, nachdem er Dinge auf die Liste gesetzt hat. `schon` stand vorher schon drauf. */
export function dazuSatz(neu: Ding[], schon: Ding[]): string {
  const teile: string[] = [];
  if (neu.length) teile.push(spr`Steht auf der Einkaufsliste: ${aufzaehlen(neu.map((d) => h(mitMenge(d))))}.`);
  if (schon.length) teile.push(spr`${aufzaehlen(schon.map((d) => h(d.name)))} ${schon.length === 1 ? spr`stand` : spr`standen`} schon drauf.`);
  return teile.join(" ") || spr`Was soll auf die Einkaufsliste?`;
}

/** Was Alfred sagt, wenn Kim wissen will, was auf der Liste steht. */
export function vorlesenSatz(liste: Ding[]): string {
  if (!liste.length) return spr`Die Einkaufsliste ist leer.`;
  const vorn = liste.slice(0, 12).map((d) => h(mitMenge(d)));
  return liste.length === 1 ? spr`Auf der Einkaufsliste steht nur ${vorn[0]}.`
    : spr`Auf der Einkaufsliste ${liste.length > 12 ? spr`stehen ${liste.length} Dinge, darunter` : spr`stehen`} ${aufzaehlen(vorn)}.`;
}

// ── Anschluss an KitchenOwl ─────────────────────────────────────────────────

/** Die Liste, in die Alfred schreibt: EINKAUF_LISTE, sonst die erste Liste des ersten Haushalts, in dem Alfreds Konto Mitglied ist
 * (das ist die Liste, die KitchenOwl beim Anlegen des Haushalts macht und die sich nicht löschen lässt). */
let listeId: number | null = null;
async function liste(): Promise<number> {
  if (listeId) return listeId;
  const fest = Number(env("EINKAUF_LISTE"));
  if (fest > 0) return (listeId = fest);
  const haushalte = ((await aufrufen(SERVER, "list_households")) as { items?: { id: number }[] }).items ?? [];
  if (!haushalte.length) throw new Error(spr`Alfreds Konto gehört zu keinem Haushalt`);
  const listen = ((await aufrufen(SERVER, "list_shoppinglists", { household_id: haushalte[0].id })) as { items?: { id: number }[] }).items ?? [];
  if (!listen.length) throw new Error(spr`Der Haushalt hat keine Einkaufsliste`);
  return (listeId = Math.min(...listen.map((l) => l.id)));
}

/** Was gerade auf der Liste steht. */
export async function einkaufLesen(): Promise<Ding[]> {
  const r = (await aufrufen(SERVER, "list_shoppinglist_items", { list_id: await liste() })) as { items?: { name?: string; description?: string }[] };
  return (r.items ?? []).filter((x) => x.name).map((x) => ({ name: String(x.name), menge: String(x.description ?? "").trim() }));
}

/** Dinge auf die Liste setzen. Was schon draufsteht, bleibt, wie es ist (KitchenOwl würde sonst die Menge überschreiben). */
export async function einkaufDazu(dinge: Ding[]): Promise<{ neu: Ding[]; schon: Ding[] }> {
  const id = await liste();
  const da = new Set((await einkaufLesen()).map((d) => d.name.toLowerCase()));
  const neu: Ding[] = [], schon: Ding[] = [];
  for (const d of dinge) {
    if (da.has(d.name.toLowerCase())) { schon.push(d); continue; }
    await aufrufen(SERVER, "add_item_by_name", { list_id: id, name: d.name, ...(d.menge ? { description: d.menge } : {}) });
    neu.push(d);
  }
  return { neu, schon };
}

/** Was das Modell in der Rückfrage sagt. */
export type EinkaufWunsch = { tun: string; dinge?: string };

/** Den Wunsch ausführen und den Satz zurückgeben, den Alfred sagt. Im Protokoll nur Mengen, nie was auf der Liste steht. */
export async function einkaufWunsch(w: EinkaufWunsch): Promise<string> {
  try {
    if (w.tun === "vorlesen") {
      const l = await einkaufLesen();
      log(`Einkaufsliste: vorgelesen, ${l.length} Dinge`);
      return vorlesenSatz(l);
    }
    const dinge = dingeAus(w.dinge);
    if (!dinge.length) return spr`Was soll auf die Einkaufsliste?`;
    const r = await einkaufDazu(dinge);
    log(`Einkaufsliste: ${r.neu.length} dazu, ${r.schon.length} standen schon drauf`);
    return dazuSatz(r.neu, r.schon);
  } catch (e) {
    log("Einkaufsliste:", (e as Error).message.slice(0, 200));
    listeId = null;
    return spr`Die Einkaufsliste erreiche ich gerade nicht.`;
  }
}
