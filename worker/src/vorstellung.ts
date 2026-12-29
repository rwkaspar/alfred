// Die Vorstellung bei der Einrichtung. Alfred schlägt vor, wie der Mensch heißt, für den er arbeitet, und wer sonst im Haushalt lebt. Der
// Mensch bestätigt einmal, Tippen reicht. Danach steht sein Name in Alfreds Texten (nutzerName, fest`…` in grundlagen.ts), und beim
// Einordnen weiß das Modell, wer erwachsen ist und wer ein Kind: Ein Brief an ein Kind ist Sache der Eltern, einer an die Partnerin ihre
// eigene. Woher die Namen kommen, ohne neues Recht: der Absendername im eigenen Gmail, die Menschen unter den Korrespondenten in Paperless
// und die Namen aus der Haushaltstabelle. Ob jemand ein Kind ist, weiß Alfred nicht. Das tippt der Mensch an. Namen sind echte Daten (oft
// Kinder): nie ins Protokoll, nur Anzahlen.
import { angemeldet, profil } from "./microsoft.ts";
import { env, envSetzen, log, merkerLesen, merkerSetzen, NAME_MUSTER, nameVorschlagen, spr } from "./grundlagen.ts";
import { googleZugangAus } from "./mcp.ts";
import { denkenImHintergrund } from "./denker.ts";
import { Hinweis } from "./einrichten.ts";

export type Rolle = "erwachsen" | "kind";
export type Person = { name: string; rolle: Rolle };
/** Was der Mensch bestätigt hat. */
export type Vorstellung = { ich: string; personen: Person[]; bestaetigt: string };
/** Was Alfred gefunden hat: der eigene Name und weitere Namen mit ihrer Herkunft. */
export type Vorschlag = { ich: string; namen: { name: string; woher: string[] }[]; geholt: string };

const MERKER = "vorstellung", VORSCHLAG = "vorstellung_vorschlag";
const ROLLEN: Rolle[] = ["erwachsen", "kind"];
const tokenPfad = () => env("GOOGLE_KONTO_TOKEN", "/konfig/google-konto/tokens.json");

const vorname = (name: string) => name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
const sauber = (roh: unknown) => String(roh ?? "").replace(/\s+/g, " ").trim();

/** Die Namen aus allen Quellen zusammenführen: gleicher Vorname = derselbe Mensch (der längere Name bleibt). Der eigene fällt weg. */
export function zusammenfuehren(ich: string, funde: { name: string; woher: string }[]): Vorschlag["namen"] {
  const namen: Vorschlag["namen"] = [];
  for (const f of funde) {
    const name = sauber(f.name);
    if (!NAME_MUSTER.test(name) || (ich && vorname(name) === vorname(ich))) continue;
    const da = namen.find((n) => vorname(n.name) === vorname(name));
    if (!da) { namen.push({ name, woher: [f.woher] }); continue; }
    if (name.length > da.name.length) da.name = name;
    if (!da.woher.includes(f.woher)) da.woher.push(f.woher);
  }
  return namen.slice(0, 12);
}

/** Wie es im Prompt steht: wer im Haushalt lebt. Leer, solange der Mensch nichts bestätigt hat. */
export function haushaltText(v: Vorstellung | null): string {
  if (!v) return "";
  if (!v.personen.length) return `HAUSHALT: ${v.ich} lebt allein.`;
  return `HAUSHALT: ${v.ich} lebt mit ${v.personen.map((p) => `${p.name} (${p.rolle === "kind" ? "Kind" : "erwachsen"})`).join(", ")}.`;
}
export const haushaltZeile = async () => haushaltText(await merkerLesen<Vorstellung>(MERKER).catch(() => null));

// ── Woher die Namen kommen ──

/** Der Name aus einem Absender wie „Max Muster <max@beispiel.de>“. Nur eine Adresse ist kein Name. */
export const absenderName = (von: string) => {
  const n = sauber(von.replace(/<[^>]*>/g, "").replace(/["']/g, ""));
  return n.includes("@") ? "" : n;
};

/** Der eigene Name aus Gmail (braucht nur das Leserecht, das Alfred für Mails ohnehin hat): der eingestellte Absendername, und wenn
 * dort keiner steht (Gmail nimmt dann den des Google-Kontos), der Absender der letzten gesendeten Mail. */
export async function ausGmail(): Promise<string> {
  const holen = async <T>(pfad: string): Promise<T> => {
    const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${pfad}`, {
      headers: { authorization: `Bearer ${await googleZugangAus(tokenPfad())}` }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json() as T;
  };
  const j = await holen<{ sendAs?: { displayName?: string; isPrimary?: boolean }[] }>("settings/sendAs");
  const eingestellt = sauber((j.sendAs ?? []).find((s) => s.isPrimary)?.displayName ?? j.sendAs?.[0]?.displayName);
  if (eingestellt) return eingestellt;
  const id = (await holen<{ messages?: { id: string }[] }>("messages?q=in%3Asent&maxResults=1")).messages?.[0]?.id;
  if (!id) return "";
  const m = await holen<{ payload?: { headers?: { name: string; value: string }[] } }>(`messages/${id}?format=metadata&metadataHeaders=From`);
  return absenderName(m.payload?.headers?.find((h) => h.name.toLowerCase() === "from")?.value ?? "");
}

const MENSCHEN_FRAGE = `Du bekommst Korrespondenten aus Paperless, einer Ablage für Briefe und Dokumente. Ein Korrespondent ist der Absender eines Dokuments oder der Mensch, den es betrifft. Welche davon sind einzelne Menschen (Vorname und Nachname, oder nur ein Vorname)? Nicht: Firmen, Ämter, Praxen, Schulen, Kitas, Vereine, Banken, Versicherungen. Antworte als JSON in einer Zeile: "menschen": ihre Namen genau so wie in der Liste, getrennt durch ";". Keiner: "".`;

/** Die Menschen unter den Korrespondenten in Paperless, die mit den meisten Dokumenten zuerst. Welche Menschen sind, sagt das Modell. */
async function ausPaperless(): Promise<string[]> {
  const url = env("PAPERLESS_URL").replace(/\/+$/, ""), token = env("PAPERLESS_TOKEN");
  if (!url || !token) return [];
  const r = await fetch(`${url}/api/correspondents/?page_size=100&ordering=-document_count`, {
    headers: { authorization: `Token ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const liste = ((await r.json() as { results?: { name?: string; document_count?: number }[] }).results ?? [])
    .filter((k) => k.name && (k.document_count ?? 0) > 0).sort((a, b) => (b.document_count ?? 0) - (a.document_count ?? 0)).slice(0, 60);
  if (!liste.length) return [];
  const namen = liste.map((k) => sauber(k.name));
  const a = await denkenImHintergrund<{ menschen?: string }>(MENSCHEN_FRAGE, namen.map((n) => `- ${n}`).join("\n"),
    { type: "object", properties: { menschen: { type: "string" } }, required: ["menschen"] }, 60, 400);
  const genannt = new Set(String(a.menschen ?? "").split(";").map((n) => sauber(n).toLowerCase()).filter(Boolean));
  return namen.filter((n) => genannt.has(n.toLowerCase()));
}

/** Die Namen aus der Haushaltstabelle: wer laut Tabelle etwas macht, wenn nicht der Mensch selbst. */
async function ausHaushalt(): Promise<string[]> {
  const v = (await merkerLesen<Record<string, { wer_sonst?: string }>>("haushalt_verstanden")) ?? {};
  return Object.values(v).flatMap((x) => String(x.wer_sonst ?? "").split(/\s*(?:[,/&+]|\bund\b)\s*/)).map(sauber).filter(Boolean);
}

let laeuft: Promise<void> | null = null;
/** Den Vorschlag im Hintergrund holen. Eine Quelle, die nicht geht, fehlt einfach. */
export function vorschlagHolen(): Promise<void> {
  laeuft ??= (async () => {
    const versuch = async <T>(wo: string, f: () => Promise<T>, sonst: T): Promise<T> => {
      try { return await f(); } catch (e) { log(`Vorstellung, ${wo}:`, (e as Error).message); return sonst; }
    };
    const gmail = await versuch("Gmail", ausGmail, "");
    const microsoft = !gmail && angemeldet() ? sauber((await versuch("Microsoft", profil, { adresse: "", name: "" })).name) : "";
    const ich = sauber(env("ALFRED_NUTZER")) || (gmail || microsoft).split(" ")[0] || "";
    const paperless = await versuch("Paperless", ausPaperless, []);
    const haushalt = await versuch("Haushalt", ausHaushalt, []);
    const namen = zusammenfuehren(ich, [...haushalt.map((name) => ({ name, woher: spr`Haushaltstabelle` })), ...paperless.map((name) => ({ name, woher: "Paperless" }))]);
    await merkerSetzen(VORSCHLAG, { ich, namen, geholt: new Date().toISOString() } satisfies Vorschlag);
    nameVorschlagen(ich);
    log(`Vorstellung: Vorschlag ${ich ? "mit eigenem" : "ohne eigenen"} Namen und mit ${namen.length} weiteren`);
  })().finally(() => { laeuft = null; });
  return laeuft;
}

/** Beim Start: den vorgeschlagenen Namen laden, damit Alfred seinen Menschen auch vor der Bestätigung beim Namen kennt. Gibt es noch
 * gar nichts, holt er den Vorschlag gleich (ohne dass jemand die Einrichtungsseite öffnet). */
export async function vorschlagLaden() {
  const vor = await merkerLesen<Vorschlag>(VORSCHLAG).catch(() => null);
  nameVorschlagen(vor?.ich ?? "");
  if (!vor && !sauber(env("ALFRED_NUTZER")) && !(await merkerLesen<Vorstellung>(MERKER).catch(() => null))) void vorschlagHolen();
}

// ── Für die Einrichtung ──

/** Was die Karte zeigt. Ohne Vorschlag holt Alfred ihn gleich im Hintergrund. */
export async function stand() {
  const v = await merkerLesen<Vorstellung>(MERKER);
  const vor = await merkerLesen<Vorschlag>(VORSCHLAG);
  if (!v && !vor && !laeuft) void vorschlagHolen();
  // Bestätigte zuerst (mit ihrer Rolle), dann was Alfred sonst gefunden hat
  const personen = (v?.personen ?? []).map((p) => ({ name: p.name, rolle: p.rolle as Rolle | "", woher: "" }));
  for (const n of vor?.namen ?? []) {
    const da = personen.find((p) => vorname(p.name) === vorname(n.name));
    if (da) da.woher = n.woher.join(", ");
    else if (!v || vorname(n.name) !== vorname(v.ich)) personen.push({ name: n.name, rolle: "", woher: n.woher.join(", ") });
  }
  return { da: !!v, ich: v?.ich ?? (sauber(env("ALFRED_NUTZER")) || vor?.ich || ""), personen, sucht: !!laeuft, gesucht: !!vor };
}

/** Was der Mensch bestätigt: sein Name und wer im Haushalt lebt (nur die mit einer Rolle). */
export async function setzen(b: Record<string, unknown>) {
  const ich = sauber(b.ich);
  if (!NAME_MUSTER.test(ich)) throw new Hinweis(spr`Dein Name: ein Wort oder zwei aus Buchstaben, höchstens 24 Zeichen.`);
  const roh = Array.isArray(b.personen) ? b.personen.slice(0, 12) : [];
  const personen: Person[] = [];
  for (const p of roh as Record<string, unknown>[]) {
    const name = sauber(p?.name), rolle = String(p?.rolle ?? "") as Rolle;
    if (!ROLLEN.includes(rolle)) continue;
    if (!NAME_MUSTER.test(name)) throw new Hinweis(spr`„${name.slice(0, 30)}“ kann ich mir als Namen nicht merken.`);
    if (vorname(name) !== vorname(ich) && !personen.some((x) => vorname(x.name) === vorname(name))) personen.push({ name, rolle });
  }
  await merkerSetzen(MERKER, { ich, personen, bestaetigt: new Date().toISOString() } satisfies Vorstellung);
  envSetzen({ ALFRED_NUTZER: ich });
  log(`Vorstellung bestätigt: ${personen.length} weitere im Haushalt`);
  const teile = [spr`Danke, ${ich}.`];
  if (!personen.length) teile.push(spr`Ich weiß jetzt, dass du allein wohnst.`);
  if (personen.some((p) => p.rolle === "kind")) teile.push(spr`Post an die Kinder ist eure gemeinsame Sache, die kommt auf dein Brett.`);
  if (personen.some((p) => p.rolle === "erwachsen")) teile.push(spr`Was nur an die anderen Erwachsenen geht und ihre eigene Sache ist, lege ich nicht auf dein Brett.`);
  return { text: teile.join(" ") };
}

/** Noch einmal nachsehen (eine Quelle ist dazugekommen). */
export async function neuSuchen() {
  if (!laeuft) void vorschlagHolen();
  return { text: spr`Ich sehe noch einmal nach.` };
}
