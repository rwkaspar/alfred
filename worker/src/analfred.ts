// Mails an Alfred. Kim gibt Alfred eine Mail, und Alfred kümmert sich darum, als hätte Kim es ihm gesagt. Zwei Wege:
// - Weiterleiten an die eigene Adresse mit „+alfred“ vor dem @ (aus name@gmail.com wird name+alfred@gmail.com). Das geht aus jedem
// Mailprogramm und jedem Konto und braucht keine Einrichtung: Gmail stellt solche Mails ins eigene Postfach.
// - In Outlook dasselbe mit der Kategorie „Alfred“. Auch dort kommen Mails an „+alfred“ im eigenen Postfach an.
// - Das Label „Alfred“ in Gmail. Das Label legt Kim einmal in Gmail an: Alfred darf nur lesen, also auch keine Labels anlegen. Solche Mails
// tragen das Zeichen "an_alfred" (eintrag.tags). Beim Einsortieren fällt die Gegenprobe weg (Kim hat ja gesagt, dass es ihn angeht), und
// Alfred schreibt in Telegram, was er daraus gemacht hat. Hat Kim sie selbst weitergeleitet (Absender ist seine eigene Adresse, Zeichen
// "von_mir"), schreibt Alfred keinen Antwortentwurf: Der ginge an Kim selbst (vorarbeit.ts).
import { db, env, log, merkerLesen, merkerSetzen, nutzerName, spr } from "./grundlagen.ts";
import { aufrufen, amPfad, einsetzen, konfig, type Quelle } from "./mcp.ts";
import { eigeneAdresse, microsoftAn, MICROSOFT, postfach, SERVER, type GMail } from "./gmail.ts";
import { fuerAlfred } from "./microsoft.ts";
import { eintragSpeichern } from "./einlesen.ts";
import { mitName } from "./quellen.ts";
import { saeubern } from "./text.ts";
import { eintragAuswerten } from "./auswerten.ts";
import { faelligText } from "./tagesplan.ts";
import { erreichbar, h, senden } from "./telegram.ts";
import { festhalten } from "./geschehen.ts";
import { angehalten } from "./anhalten.ts";
import { aufZuruf } from "./vorarbeit.ts";

export const AN_ALFRED = "an_alfred", VON_MIR = "von_mir";
const LABEL = "alfred";

/** name@gmail.com → name+alfred@gmail.com. Ein schon vorhandenes „+…“ fällt weg. */
export function plusAdresse(eigene: string): string {
  const [name, domain] = eigene.trim().toLowerCase().split("@");
  return name && domain ? `${name.split("+")[0]}+alfred@${domain}` : "";
}

/** Die Suche: Mails der letzten Tage mit dem Label oder an die Plus-Adresse. Auch gesendete: Leitet Kim eine Mail an sich selbst
 * weiter, ist sie gesendet und empfangen zugleich. */
export function suche(plus: string, tage = 3): string {
  return `newer_than:${tage}d (label:${LABEL}${plus ? ` OR to:${plus}` : ""}) -in:drafts -in:chats -in:spam -in:trash`;
}

/** Die Kennung des Labels „Alfred“ (Groß- und Kleinschreibung egal), null = gibt es nicht. */
export function labelIdAus(antwort: unknown): string | null {
  const liste = (amPfad(antwort, "labels") ?? []) as { id?: string; name?: string }[];
  return (Array.isArray(liste) ? liste : []).find((l) => String(l.name ?? "").trim().toLowerCase() === LABEL)?.id ?? null;
}

const zeit = (m: GMail) => new Date(m.date ?? 0).getTime() || 0;
const hat = (m: GMail, label: string) => (m.labelIds ?? []).includes(label);

/** Welche Mails einer Unterhaltung gemeint sind. An die Plus-Adresse: jede einzeln (jede Weiterleitung ist ein eigener Auftrag). Mit
 * dem Label: nur eine, die neueste nicht von Kim, sonst die neueste. In Gmail gilt ein Label meist für die ganze Unterhaltung,
 * gemeint ist aber deren letzter Stand. Sonst keine: Was Gmails Suche darüber hinaus findet, zählt nicht. Entwürfe nie. */
export function gemeinte(mails: GMail[], labelId: string | null, plus: string): GMail[] {
  const echt = mails.filter((m) => !hat(m, "DRAFT")).sort((a, b) => zeit(b) - zeit(a));
  const anPlus = plus ? echt.filter((m) => (m.toRecipients ?? []).some((x) => x.toLowerCase().includes(plus))) : [];
  const mitLabel = labelId ? echt.filter((m) => hat(m, labelId)) : [];
  const ausLabel = mitLabel.find((m) => !hat(m, "SENT")) ?? mitLabel[0];
  return [...anPlus, ...(ausLabel && !anPlus.includes(ausLabel) ? [ausLabel] : [])];
}

/** Hat Alfred die Mail abgelegt, kommt sie mit einem Tipp doch auf die Liste (gespraech.ts, Kürzel "o"). */
export const bestaetigungTasten = (d: { id: number; art: string }) =>
  d.art === "info" || d.art === "ablage" ? [[{ text: spr`Doch auf die Liste`, callback_data: `o:${d.id}` }]] : undefined;

/** Was Alfred Kim danach in Telegram schreibt. */
export function bestaetigung(betreff: string, d: { art: string; titel: string; faellig: string; am_tag?: boolean; vorziehbar?: boolean }, tag: string, vorarbeit: boolean): string {
  const kopf = spr`📨 <b>Deine Mail ist bei mir</b>\n„${h(betreff || "(ohne Betreff)")}“`;
  if (d.art === "info" || d.art === "ablage") {
    return spr`${kopf}\nIch habe sie gelesen. Zu tun ist darin nichts, deshalb liegt sie in der Ablage. Siehst du das anders, tipp unten.`;
  }
  const frist = faelligText(d.faellig || null, tag, d);
  return spr`${kopf}\nAuf der Liste: ${h(d.titel)}${frist ? ` · ${frist}` : ""}${vorarbeit ? spr`\nIch sehe sie mir gleich genauer an und bereite vor, was ich kann.` : ""}`;
}

let labelCache: { um: number; id: string | null } | null = null;

/** Die Mails der letzten Tage, unter denen welche an Alfred sein können, nach Unterhaltungen, und woran das Label zu erkennen ist. */
async function kandidaten(plus: string): Promise<{ unterhaltungen: GMail[][]; label: string | null }> {
  if (microsoftAn()) {
    const nach = new Map<string, GMail[]>();
    for (const m of await fuerAlfred()) nach.set(m.threadId ?? m.id, [...(nach.get(m.threadId ?? m.id) ?? []), m]);
    return { unterhaltungen: [...nach.values()], label: `KATEGORIE:${LABEL}` };
  }
  const r = await aufrufen(SERVER, "search_threads", { query: suche(plus), pageSize: 20 });
  const unterhaltungen = ((r?.threads ?? []) as { messages?: GMail[] }[]).map((t) => t.messages ?? []);
  if (unterhaltungen.length && (!labelCache || Date.now() - labelCache.um > 3_600_000)) labelCache = { um: Date.now(), id: labelIdAus(await aufrufen(SERVER, "list_labels", {}).catch(() => null)) };
  return { unterhaltungen, label: labelCache?.id ?? null };
}

/** Neue Mails an Alfred holen, einsortieren und bestätigen. null = die Mails kommen über IMAP, dort geht das nicht. */
export async function mailsAnAlfred(tag: string): Promise<{ neu: number; aufgaben: number } | null> {
  if (!postfach()) return null;
  const server = microsoftAn() ? MICROSOFT : SERVER;
  // Die Mail-Quelle dieses Postfachs: Ihre Felder sagen, wie aus einer Mail ein Eintrag wird (wie beim Einlesen in quellen.ts)
  const q = konfig().quellen.find((x) => x.server === server && x.lesen) as Quelle | undefined;
  if (!q?.lesen) return null;
  const eigene = await eigeneAdresse().catch(() => "");
  const plus = eigene ? plusAdresse(eigene) : "";
  const { unterhaltungen, label } = await kandidaten(plus);
  if (!unterhaltungen.length) return { neu: 0, aufgaben: 0 };
  const merker = (await merkerLesen<{ ids: string[] }>("an_alfred"))?.ids ?? [];
  const erledigt = new Set(merker);
  // Höchstens fünf je Runde, die neuesten zuerst: Fände die Suche einmal viel mehr als gedacht, käme keine Flut in Telegram
  const neue = unterhaltungen.flatMap((t) => gemeinte(t, label, plus)).filter((m) => m.id && !erledigt.has(m.id))
    .sort((a, b) => zeit(b) - zeit(a)).slice(0, 5);
  let aufgaben = 0;
  for (const m of neue) {
    // Erst merken, dann einsortieren: Geht das Einsortieren schief, holt es die normale Runde nach (das Zeichen bleibt am Eintrag)
    erledigt.add(m.id);
    await merkerSetzen("an_alfred", { ids: [...erledigt].slice(-300) });
    const voll = { ...m, ...(await aufrufen(server, q.lesen.tool, einsetzen(q.lesen.args ?? {}, { ...m, id: m.id }))) };
    const feld = (name: string) => (q.felder[name] ? amPfad(voll, q.felder[name]) : undefined);
    const roh = String(feld("absender") ?? "");
    const vonMir = !!eigene && (roh.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? roh).trim().toLowerCase() === eigene;
    const zeichen = [AN_ALFRED, ...(vonMir ? [VON_MIR] : [])];
    const betreff = String(feld("titel") ?? "(ohne Titel)");
    const link = String(feld("link") ?? "");
    const { id } = await eintragSpeichern({
      quelle: q.name, quelle_id: String(m.id), titel: betreff, absender: mitName(roh, feld("namen")),
      datum: new Date(String(feld("datum") ?? "")).getTime() ? new Date(String(feld("datum"))) : new Date(),
      text: saeubern(String(feld("text") ?? "")), link: /^https:\/\//.test(link) ? link : null, tags: zeichen,
    });
    // Kannte Alfred die Mail schon (vielleicht als Werbung oder abgelegt), sortiert er sie jetzt neu ein, als Kims Auftrag
    await db.query(`UPDATE eintrag SET tags = ARRAY(SELECT DISTINCT unnest(tags || $2::text[])), vorfilter = NULL, ausgewertet = NULL, versuche = 0
      WHERE id = $1`, [id, zeichen]);
    log(`Mail an Alfred: Eintrag ${id}${vonMir ? " (selbst weitergeleitet)" : ""}`);
    try {
      const e = (await db.query("SELECT id, quelle, titel, absender, datum, text, tags FROM eintrag WHERE id = $1", [id])).rows[0];
      const d = await eintragAuswerten(e);
      const tun = d.art !== "info" && d.art !== "ablage";
      if (tun) aufgaben++;
      const vorarbeit = tun && env("VORARBEIT", "aus") === "an" && !(await angehalten());
      if (vorarbeit) aufZuruf(d.id);
      void festhalten("mail", `${nutzerName()} hat Alfred die Mail „${betreff}“ gegeben. ${tun ? `Auf der Liste: ${d.titel}.` : "Zu tun ist nichts, sie liegt in der Ablage."}`, d.id);
      // Eine Antwort auf Kims eigenes Tun, darum auch angehalten (anhalten.ts hält nur an, was Alfred von sich aus sagt)
      if (erreichbar()) await senden(bestaetigung(betreff, d, tag, vorarbeit), bestaetigungTasten(d));
    } catch (f) { log("Mail an Alfred einsortieren:", (f as Error).message); }
  }
  return { neu: neue.length, aufgaben };
}
