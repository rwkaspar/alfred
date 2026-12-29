// Mails über Googles eigenen Gmail-MCP (Server "gmail" in alfred.json, Fassung ohne Senden, Antworten und Weiterleiten). Mails nur lesend,
// Antwortentwürfe mit dem Recht gmail.drafts.create. Damit kann Alfred lesen und Entwürfe anlegen, Senden sperrt Google selbst. Das
// Einlesen läuft über die Konfiguration (Quelle "mail" mit Server "gmail"). Hier steht nur, was die Vorarbeit darüber hinaus braucht, und
// der einmalige Umzug der Mails, die Alfred über IMAP kannte.
//
// Postfächer bei Outlook und Microsoft 365 (microsoft.ts) antworten in derselben Form. Was Verlauf, Absenderprüfung und Entwürfe angeht,
// gilt deshalb beides hier: mailVerlauf, mailGesendetAn und mailEntwurf fragen das Postfach, das verbunden ist (postfach).
import { db, env, log, merkerLesen, merkerSetzen } from "./grundlagen.ts";
import { aufrufen, konfig } from "./mcp.ts";
import { assess, sanitizeText } from "./fremd/imap-analyze.js";
import { PRUEFSTELLE, profil, rechteAus, zugangsdaten } from "./microsoft.ts";

export const SERVER = "gmail", MICROSOFT = "microsoft";
/** Läuft das Mail-Lesen über die Google-Anmeldung? Das setzt die Einrichtung, sobald Gmail darüber lesbar war. */
export const gmailAn = () => !microsoftAn() && !!konfig().mcpServers[SERVER] && !!env("GOOGLE_MAIL_BEREIT");
/** Liest Alfred die Mails über eine Anmeldung bei Microsoft? Das geht vor: Es gilt das Postfach, das jemand in der Karte „Mail“ gewählt hat. */
export const microsoftAn = () => !!konfig().mcpServers[MICROSOFT] && !!env("MICROSOFT_MAIL_BEREIT");
/** Der Server des verbundenen Postfachs, leer bei IMAP (oder keinem). */
export const postfach = (): string => (microsoftAn() ? MICROSOFT : gmailAn() ? SERVER : "");
/** Darf Alfred Entwürfe anlegen? Nur mit dem Recht gmail.drafts.create (die Einrichtung setzt es nach der Zustimmung). */
export const gmailEntwuerfe = () => gmailAn() && !!env("GOOGLE_ENTWUERFE_BEREIT");
/** Darf Alfred im verbundenen Postfach Entwürfe anlegen (Gmail oder Microsoft)? Bei Microsoft steht es in der Anmeldung. */
export const postfachEntwuerfe = () => gmailEntwuerfe() || (microsoftAn() && rechteAus(zugangsdaten()?.scope).includes("Mail.ReadWrite"));

export type GMail = {
  id: string; threadId?: string; sender?: string; toRecipients?: string[]; date?: string; subject?: string; labelIds?: string[];
  plaintextBody?: string; viewUrl?: string; addressDisplayNames?: { displayName?: string; emailAddress?: string }[];
  /** Nur Microsoft: die Absenderprüfung, schon herausgesucht (microsoft.ts). Bei Gmail steht sie im Rohformat (authKopf). */
  authentication?: string;
};

const zeit = (m: GMail) => new Date(m.date ?? 0).getTime() || 0;
const gesendet = (m: GMail) => (m.labelIds ?? []).includes("SENT");

/** Die Absenderprüfung, die Google beim Empfang oben in die Mail schreibt (oberste Kopfzeile „Authentication-Results“).
 * `raw` ist die Mail, wie get_message sie mit RAW liefert (Base64). Gelesen wird nur der Kopf. */
export function authKopf(raw: string): string | undefined {
  // 96 000 Zeichen Base64 sind 72 KB: Der Kopf steht weit davor, Anhänge werden nicht entschlüsselt
  const text = Buffer.from(String(raw ?? "").slice(0, 96_000).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  const kopf = text.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, " ");
  return kopf.match(/^Authentication-Results:[ \t]*(.*)$/im)?.[1]?.trim() || undefined;
}

/** Wie bei IMAP: versteckte Anweisungen, gemischte Schriften, Absenderprüfung (nur die von Google zählt, mx.google.com, bei Outlook die
 * von Microsoft). */
export function sicherheit(m: GMail, auth: string | undefined, von = "mx.google.com") {
  return assess(`${sanitizeText(m.subject ?? "", 500)}\n${sanitizeText(m.plaintextBody ?? "")}`, auth, von);
}

/** Der Verlauf als Liste, die neueste Mail zuerst, so wie die Vorarbeit ihn bisher von IMAP bekam. `beantwortet`: In der
 * Unterhaltung steht nach dieser Mail eine von Kim (gesendet). */
export function fadenAus(alle: GMail[], id: string) {
  const faden = [...alle].sort((a, b) => zeit(b) - zeit(a));
  const diese = faden.find((m) => m.id === id);
  const beantwortet = !!diese && faden.some((m) => m.id !== id && gesendet(m) && zeit(m) > zeit(diese));
  return { faden, diese, beantwortet };
}

const KURZ = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const an = (m: GMail) => (m.toRecipients ?? []).join(", ");

/** Was die Vorarbeit über eine Mail wissen muss: die Mail, ihr Verlauf, die Prüfung, und ob Kim schon geantwortet hat. */
export async function mailVerlauf(id: string) {
  const server = postfach();
  const mail = await aufrufen(server, "get_message", { messageId: id }) as GMail;
  const roh = server === MICROSOFT ? null : await aufrufen(server, "get_message", { messageId: id, messageFormat: "RAW" }).catch(() => null) as { raw?: string } | null;
  const alle = mail.threadId ? ((await aufrufen(server, "get_thread", { threadId: mail.threadId, messageFormat: "MINIMAL" })).messages ?? []) as GMail[] : [mail];
  const { faden, beantwortet } = fadenAus(alle.length ? alle : [mail], id);
  const andere = faden.filter((x) => x.id !== id).slice(0, 2);
  const texte = await Promise.all(andere.map(async (x) => {
    try { return KURZ(String((await aufrufen(server, "get_message", { messageId: x.id }) as GMail).plaintextBody ?? "").replace(/\s+/g, " ").trim(), 500); }
    catch { return "(nicht lesbar)"; }
  }));
  return {
    mail, beantwortet, sicherheit: server === MICROSOFT ? sicherheit(mail, mail.authentication, PRUEFSTELLE) : sicherheit(mail, roh?.raw ? authKopf(roh.raw) : undefined),
    zeilen: faden.map((x) => `- ${String(x.date ?? "").slice(0, 10)} von ${x.sender ?? "?"} an ${an(x)}: ${x.subject ?? ""}${x.id === id ? " (diese Mail)" : ""}`),
    andere: andere.map((x, i) => `${x.sender ?? "?"}: ${texte[i]}`),
  };
}

/** Was Kim dieser Adresse geschrieben hat (gesendete Mails, nur Datum und Betreff), die neuesten zuerst. */
export async function mailGesendetAn(adresse: string): Promise<{ date?: string; subject: string }[]> {
  const gefunden = microsoftAn() ? ((await aufrufen(MICROSOFT, "sent_to", { address: adresse })).messages ?? []) as GMail[]
    : (((await aufrufen(SERVER, "search_threads", { query: `in:sent to:${adresse}`, pageSize: 5 })).threads ?? []) as { messages?: GMail[] }[]).flatMap((t) => t.messages ?? []);
  const mails = gefunden
    .filter((m) => gesendet(m) && (m.toRecipients ?? []).some((x) => x.toLowerCase().includes(adresse.toLowerCase())));
  return mails.sort((a, b) => zeit(b) - zeit(a)).slice(0, 5).map((m) => ({ date: m.date, subject: m.subject ?? "" }));
}

/** Kims eigene Adresse, klein geschrieben: der Absender seiner zuletzt gesendeten Mail. Einmal gesucht, dann gemerkt. Für „Mails
 * an Alfred“ (analfred.ts). Steht nie im Protokoll. Leer = noch nichts gesendet. */
export async function eigeneAdresse(): Promise<string> {
  const m = await merkerLesen<{ adresse: string }>("eigene_adresse");
  if (m?.adresse) return m.adresse;
  if (microsoftAn()) {
    const { adresse } = await profil();
    if (adresse) await merkerSetzen("eigene_adresse", { adresse });
    return adresse;
  }
  const r = await aufrufen(SERVER, "search_threads", { query: "in:sent", pageSize: 3 });
  const s = ((r?.threads ?? []) as { messages?: GMail[] }[]).flatMap((t) => t.messages ?? []).find((x) => gesendet(x))?.sender ?? "";
  const adresse = (s.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? s.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? "").toLowerCase();
  if (adresse) await merkerSetzen("eigene_adresse", { adresse });
  return adresse;
}

/** Einen Antwortentwurf anlegen. Er steht in der Unterhaltung der Mail und in Kims Entwürfen, abschicken tut Kim. */
export async function mailEntwurf(antwortAuf: string, an: string, betreff: string, text: string): Promise<{ ordner: string }> {
  await aufrufen(postfach(), "create_draft", { to: [an], subject: betreff.slice(0, 200), body: text.slice(0, 6000), replyToMessageId: antwortAuf });
  return { ordner: "Entwürfe" };
}

// ── Umzug von IMAP ──────────────────────────────────────────────────────────
// Über IMAP hießen Mails nach ihrer Nummer im Ordner, bei Google nach Googles Kennung. Ohne Umzug stünde jede Mail der letzten
// Tage doppelt da (und bekäme ihre Aufgaben ein zweites Mal), und die Vorarbeit fände die alten Mails nicht mehr. Jede Mail trägt
// ihre Mail-Kennung (Message-ID) im Link, damit sucht Alfred sie bei Google (rfc822msgid:) und schreibt die neue Kennung um.

/** Die Message-ID aus dem Link, wie ihn die IMAP-Quelle für Gmail baut (…#search/rfc822msgid%3A<id>). Bei Werbung holte die
 * IMAP-Quelle die Mail nicht einzeln, dort steht nur der leere Platzhalter „{messageId}“: keine Kennung. */
export function messageIdAus(link: string | null): string | null {
  const m = String(link ?? "").match(/rfc822msgid%3A(.+)$/i);
  if (!m) return null;
  try { const id = decodeURIComponent(m[1]); return /^<?[^\s<>{}]+@[^\s<>{}]+>?$/.test(id) ? id : null; } catch { return null; }
}

/** Welche Mail einer Unterhaltung ist es? Die mit dem Datum, das dem bekannten am nächsten liegt (höchstens zehn Minuten daneben). */
export function passende(mails: GMail[], datum: Date): GMail | null {
  let beste: GMail | null = null, abstand = 10 * 60_000;
  for (const m of mails) {
    const d = Math.abs(zeit(m) - datum.getTime());
    if (d <= abstand) { beste = m; abstand = d; }
  }
  return beste;
}

type Alt = { id: number; titel: string; datum: Date; link: string | null };
const gleich = (a: unknown, b: unknown) => String(a ?? "").toLowerCase().replace(/\s+/g, " ").trim() === String(b ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** Alten Einträgen ihre Mail bei Google zuordnen: gleicher Betreff und höchstens zehn Minuten Abstand. Ohne gleichen Betreff nur,
 * wenn genau eine Mail in zwei Minuten liegt. Jede Mail bekommt höchstens einen Eintrag (`vergeben` wächst mit). */
export function zuordnen(alt: Alt[], mails: GMail[], vergeben = new Set<string>()): Map<number, GMail> {
  const aus = new Map<number, GMail>();
  for (const e of alt) {
    const t = e.datum.getTime(), frei = mails.filter((m) => !vergeben.has(m.id));
    const nah = (ms: number) => frei.filter((m) => Math.abs(zeit(m) - t) <= ms).sort((a, b) => Math.abs(zeit(a) - t) - Math.abs(zeit(b) - t));
    const betreff = nah(10 * 60_000).filter((m) => gleich(m.subject, e.titel) || (!m.subject && /^\(ohne titel\)$/i.test(e.titel)));
    const eine = nah(2 * 60_000);
    const m = betreff[0] ?? (eine.length === 1 ? eine[0] : undefined);
    if (m) { aus.set(e.id, m); vergeben.add(m.id); }
  }
  return aus;
}

const ZU_VIEL = /quota exceeded|resource_exhausted|rate ?limit|\b429\b/i;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Googles Gmail-MCP hat eine Grenze je Minute und Nutzer (einmal nach rund 47 Suchen erreicht). Alfred lässt zwischen zwei
 * Aufrufen Zeit, und meldet Google „Quota exceeded“, wartet er eine Minute und versucht es noch zweimal. */
async function sacht(tool: string, args: Record<string, unknown>): Promise<any> {
  for (let versuch = 0; ; versuch++) {
    try { const r = await aufrufen(SERVER, tool, args); await pause(1500); return r; }
    catch (e) {
      if (versuch >= 2 || !ZU_VIEL.test((e as Error).message)) throw e;
      log("Gmail-Umzug: Google bremst (Grenze je Minute), Alfred wartet eine Minute");
      await pause(65_000);
    }
  }
}
const tagText = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "/");

/** Einmal, bevor die Mails zum ersten Mal über Google kommen: die Mails, die Alfred über IMAP kennt, auf Googles Kennung umschreiben.
 * Alfred holt dafür alle Unterhaltungen des Zeitraums seitenweise (50 je Abruf) und ordnet über Zeitpunkt und Betreff zu. Einzeln
 * gesucht (rfc822msgid:) wird nur, was so nicht passt: Eine Suche kostet bei Google viel, tausend einzeln brauchen fast eine halbe Stunde.
 * Was sich gar nicht finden lässt (gelöscht), behält seine alte Nummer und bleibt durchsuchbar. Gelöscht wird
 * nichts: Gehört eine Mail schon einem anderen Eintrag, bleiben beide. Gibt zurück, ob der Umzug durch ist; bis dahin liest Alfred
 * keine neuen Mails über Google ein (sonst stünden die der letzten Tage doppelt da). Was geschafft ist, bleibt geschafft. */
export async function gmailUmzug(): Promise<boolean> {
  if (await merkerLesen("gmail_umzug")) return true;
  const rest = async () => (await db.query(
    "SELECT id, titel, datum, link FROM eintrag WHERE quelle = 'mail' AND quelle_id ~ '^[0-9]+$' ORDER BY datum DESC")).rows as Alt[];
  const alt = await rest();
  const zahlen = { alt: alt.length, seiten: 0, verlaeufe: 0, umgeschrieben: 0, einzeln_gesucht: 0, nicht_gefunden: 0, doppelt: 0 };
  const vergeben = new Set<string>((await db.query("SELECT quelle_id FROM eintrag WHERE quelle = 'mail' AND quelle_id !~ '^[0-9]+$'")).rows.map((r) => r.quelle_id));
  const umschreiben = async (zu: Map<number, GMail>) => {
    for (const [id, m] of zu) {
      try { await db.query("UPDATE eintrag SET quelle_id = $2, link = COALESCE($3, link) WHERE id = $1", [id, m.id, m.viewUrl ?? null]); zahlen.umgeschrieben++; }
      catch (f) { if (/duplicate key|unique/i.test((f as Error).message)) zahlen.doppelt++; else throw f; }
    }
  };
  try {
    let offen = alt;
    if (offen.length) {
      const zeiten = offen.map((e) => new Date(e.datum).getTime());
      const von = tagText(new Date(Math.min(...zeiten) - 86_400_000)), bis = tagText(new Date(Math.max(...zeiten) + 2 * 86_400_000));
      const mails: GMail[] = [], lang: string[] = [];
      let seite: string | undefined;
      do {
        const r = await sacht("search_threads", { query: `after:${von} before:${bis} -in:chats`, pageSize: 50, ...(seite ? { pageToken: seite } : {}) });
        for (const t of (r.threads ?? []) as { id: string; messageCount?: number; messages?: GMail[] }[]) {
          mails.push(...(t.messages ?? []));
          if ((t.messageCount ?? 0) > (t.messages ?? []).length) lang.push(t.id);
        }
        seite = r.nextPageToken || undefined;
      } while (seite && ++zahlen.seiten < 200);
      await umschreiben(zuordnen(offen, mails, vergeben));
      offen = await rest();
      // Die Suche liefert je Unterhaltung nur die fünf neuesten Mails: ältere stehen im ganzen Verlauf
      if (offen.length && lang.length) {
        const mehr: GMail[] = [];
        for (const t of lang) { mehr.push(...(((await sacht("get_thread", { threadId: t, messageFormat: "MINIMAL" })).messages ?? []) as GMail[])); zahlen.verlaeufe++; }
        await umschreiben(zuordnen(offen, mehr, vergeben));
        offen = await rest();
      }
    }
    // Der Rest einzeln über die Mail-Kennung, wo es eine gibt
    for (const e of offen) {
      const mid = messageIdAus(e.link);
      if (!mid) { zahlen.nicht_gefunden++; continue; }
      zahlen.einzeln_gesucht++;
      const t = ((await sacht("search_threads", { query: `rfc822msgid:${mid}`, pageSize: 1 })).threads ?? [])[0] as { messages?: GMail[] } | undefined;
      const zu = t ? zuordnen([e], t.messages ?? [], vergeben) : new Map<number, GMail>();
      if (zu.size) await umschreiben(zu); else zahlen.nicht_gefunden++;
    }
  } catch (f) {
    log(`Gmail-Umzug unterbrochen (geht beim nächsten Lauf weiter): ${JSON.stringify(zahlen)}, ${(f as Error).message.slice(0, 160)}`);
    return false;
  }
  log(`Gmail-Umzug fertig: ${JSON.stringify(zahlen)}`);
  await merkerSetzen("gmail_umzug", { ...zahlen, am: new Date().toISOString() });
  return true;
}
