// Mails und Kalender aus Outlook.com und Microsoft 365, über Microsofts eigene Schnittstelle (Graph). Microsoft nimmt für IMAP keine
// Passwörter mehr an, es geht nur mit einer Anmeldung im Browser (microsoftanmeldung.ts).
//
// - Für den Rest von Alfred ist das ein MCP-Server wie jeder andere (alfred.json, "eingebaut": "microsoft"), nur läuft er in Alfred selbst.
// Seine Antworten haben die Form von Googles Gmail-MCP und Kalender: Was damit umgehen kann (gmail.ts, quellen.ts), kann es auch hiermit.
// - Alfred liest nur. Mit dem Haken „Antwortentwürfe“ (Mail.ReadWrite) legt er zusätzlich Entwürfe an. Senden kann er nicht, das Recht dazu
// (Mail.Send) fragt er nie an. Er ändert und löscht nichts, was er nicht selbst angelegt hat.
// - Microsoft gibt bei jedem Auffrischen einen neuen Dauerschlüssel heraus, der alte läuft irgendwann ab: Der neue wird gleich gespeichert.
// - In Fehlertexten und im Protokoll steht nur, was für ein Fehler es war, nie eine Adresse oder ein Schlüssel.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { env, log, ortszeit, spr } from "./grundlagen.ts";
import type { GMail } from "./gmail.ts";

const GRAPH = () => env("MICROSOFT_GRAPH_URL", "https://graph.microsoft.com/v1.0").replace(/\/+$/, "");
export const LOGIN = () => env("MICROSOFT_LOGIN_URL", "https://login.microsoftonline.com/common/oauth2/v2.0").replace(/\/+$/, "");
const DATEI = () => env("MICROSOFT_TOKEN", "/konfig/microsoft/tokens.json");

// ── Die Anmeldung ───────────────────────────────────────────────────────────

export type Zugangsdaten = { client_id: string; refresh_token: string; scope: string; adresse?: string; name?: string };
export const angemeldet = () => existsSync(DATEI());
export function zugangsdaten(): Zugangsdaten | null {
  try { const z = JSON.parse(readFileSync(DATEI(), "utf8")) as Zugangsdaten; return z.refresh_token && z.client_id ? z : null; } catch { return null; }
}
/** Erst daneben schreiben, dann umbenennen: Fiele der Strom mitten im Schreiben aus, wäre sonst der Dauerschlüssel weg. */
export function zugangsdatenSetzen(z: Zugangsdaten | null) {
  const pfad = DATEI();
  zugang = null;
  nichtMehrGueltig = false;
  if (!z) { rmSync(pfad, { force: true }); ordner = null; return; }
  mkdirSync(dirname(pfad), { recursive: true, mode: 0o700 });
  writeFileSync(`${pfad}.neu`, JSON.stringify(z), { mode: 0o600 });
  chmodSync(`${pfad}.neu`, 0o600);
  renameSync(`${pfad}.neu`, pfad);
  ordner = null;
}

let zugang: { schluessel: string; bis: number } | null = null;
let holt: Promise<string> | null = null;
let nichtMehrGueltig = false;
/** Hat Microsoft die Anmeldung zurückgewiesen (Passwort geändert, Zugriff entzogen)? Dann sagt es die Einrichtung. */
export const anmeldungUngueltig = () => nichtMehrGueltig;
/** Die Rechte stehen in der Antwort mal kurz (Mail.Read), mal mit der Adresse von Graph davor. */
export const rechteAus = (scope: string | undefined): string[] => String(scope ?? "").split(/\s+/).filter(Boolean).map((r) => r.replace(/^https:\/\/graph\.microsoft\.com\//i, ""));

export type TokenAntwort = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string; error_codes?: number[] };
export async function tokenHolen(felder: Record<string, string>): Promise<TokenAntwort> {
  const r = await fetch(`${LOGIN()}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(felder), signal: AbortSignal.timeout(20_000) });
  return await r.json().catch(() => ({ error: `HTTP ${r.status}` })) as TokenAntwort;
}
export const zugangMerken = (a: TokenAntwort) => { zugang = { schluessel: a.access_token!, bis: Date.now() + (a.expires_in ?? 3600) * 1000 }; };

async function auffrischen(): Promise<string> {
  const z = zugangsdaten();
  if (!z) throw new Error(spr`Die Anmeldung bei Microsoft fehlt. Melde dich in der Einrichtung unter „Mail“ oder „Kalender“ an.`);
  const a = await tokenHolen({ grant_type: "refresh_token", client_id: z.client_id, refresh_token: z.refresh_token, scope: z.scope });
  if (!a.access_token) {
    // Nur das heißt: neu anmelden. Alles andere (Microsoft gerade nicht erreichbar) geht vorbei
    if (a.error === "invalid_grant" || a.error === "interaction_required") nichtMehrGueltig = true;
    throw new Error(nichtMehrGueltig ? spr`Microsoft nimmt die Anmeldung nicht mehr an. Melde dich in der Einrichtung neu an.` : spr`Microsoft gibt keinen Zugang heraus (${a.error ?? "?"}).`);
  }
  if (a.refresh_token && a.refresh_token !== z.refresh_token) zugangsdatenSetzen({ ...z, refresh_token: a.refresh_token });
  nichtMehrGueltig = false;
  zugangMerken(a);
  return a.access_token;
}
/** Ein gültiger Zugangsschlüssel. Fragen mehrere zugleich, holt ihn nur einer. */
function zugangsschluessel(): Promise<string> {
  if (zugang && zugang.bis - Date.now() > 120_000) return Promise.resolve(zugang.schluessel);
  return holt ??= auffrischen().finally(() => { holt = null; });
}

// ── Graph ───────────────────────────────────────────────────────────────────

/** Feste Kennungen: Sonst bekäme eine Mail eine neue, sobald sie jemand in einen anderen Ordner schiebt, und Alfred läse sie zweimal. */
const FEST = 'IdType="ImmutableId"';
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
export class GraphFehler extends Error {
  status: number; code: string;
  constructor(status: number, code: string) { super(`Microsoft: HTTP ${status}${code ? ` (${code})` : ""}`); this.status = status; this.code = code; }
}

async function anfrage(pfad: string, o: { methode?: string; inhalt?: unknown; vorzug?: string[]; sekunden?: number } = {}): Promise<Response> {
  const ziel = /^https?:\/\//i.test(pfad) ? pfad : GRAPH() + pfad;
  // Weiterblättern geht über eine Adresse aus der Antwort: Der Schlüssel geht trotzdem nur an Graph
  if (new URL(ziel).origin !== new URL(GRAPH()).origin) throw new Error("Microsoft: fremde Adresse");
  for (let versuch = 0; ; versuch++) {
    const r = await fetch(ziel, {
      method: o.methode ?? "GET", redirect: "error", signal: AbortSignal.timeout((o.sekunden ?? 30) * 1000),
      headers: { authorization: `Bearer ${await zugangsschluessel()}`, prefer: [FEST, ...(o.vorzug ?? [])].join(", "),
        ...(o.inhalt === undefined ? {} : { "content-type": "application/json" }) },
      ...(o.inhalt === undefined ? {} : { body: JSON.stringify(o.inhalt) }),
    });
    if (r.ok) return r;
    if (r.status === 401 && versuch === 0) { zugang = null; continue; }
    // Microsoft bremst (zu viele Anfragen) oder hat gerade zu tun: so lange warten, wie es sagt. Anlegen wird nur nach einem 429
    // wiederholt, bei einem 503 könnte der Entwurf schon dastehen
    if ((r.status === 429 || (r.status >= 502 && r.status <= 504 && o.methode !== "POST")) && versuch < 3) {
      await pause(Math.min(60, Number(r.headers.get("retry-after")) || 3 * (versuch + 1)) * 1000);
      continue;
    }
    const j = await r.json().catch(() => ({})) as { error?: { code?: string } };
    throw new GraphFehler(r.status, String(j.error?.code ?? "").slice(0, 60));
  }
}
const graph = async <T>(pfad: string, o?: Parameters<typeof anfrage>[1]): Promise<T> => await (await anfrage(pfad, o)).json() as T;
const mitFragen = (pfad: string, fragen: Record<string, string>) => `${pfad}?${Object.entries(fragen).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
const alsText = (t: string) => `'${t.replace(/'/g, "''")}'`;   // Text in einem $filter
const id = (roh: unknown) => { const t = String(roh ?? ""); if (!t) throw new Error("Microsoft: Kennung fehlt"); return encodeURIComponent(t); };

// ── Mails ───────────────────────────────────────────────────────────────────

type Person = { emailAddress?: { name?: string; address?: string } };
type Mail = {
  id: string; conversationId?: string; subject?: string; from?: Person; toRecipients?: Person[]; receivedDateTime?: string; sentDateTime?: string;
  parentFolderId?: string; isDraft?: boolean; categories?: string[]; webLink?: string; body?: { contentType?: string; content?: string };
  internetMessageHeaders?: { name: string; value: string }[];
};
const KURZ = "id,conversationId,subject,from,toRecipients,receivedDateTime,sentDateTime,parentFolderId,isDraft,categories,webLink";
/** Diese Ordner heißen in jedem Postfach anders, unter diesen Namen gibt Graph sie immer heraus. */
const ORDNER = { sentitems: "SENT", drafts: "DRAFT", outbox: "DRAFT", junkemail: "SPAM", deleteditems: "TRASH", conversationhistory: "CHAT" } as const;
let ordner: Promise<Map<string, string>> | null = null;
function ordnerLesen(): Promise<Map<string, string>> {
  ordner ??= (async () => {
    const aus = new Map<string, string>();
    for (const [name, zeichen] of Object.entries(ORDNER)) {
      // Nicht jedes Postfach hat jeden. Geht es aus einem anderen Grund nicht, darf Alfred nicht weiterlesen: Sonst hielte er Gesendetes für neu
      try { aus.set((await graph<{ id: string }>(`/me/mailFolders/${name}?$select=id`)).id, zeichen); }
      catch (e) { if (!(e instanceof GraphFehler && e.status === 404) || name === "sentitems") throw e; }
    }
    return aus;
  })();
  ordner.catch(() => { ordner = null; });
  return ordner;
}

/** Eine Mail in der Form, die auch Googles Gmail-MCP liefert. */
export function alsMail(m: Mail, wo: Map<string, string>): GMail & { authentication?: string } {
  const adresse = (p?: Person) => p?.emailAddress?.address ?? "";
  const zeichen = [wo.get(m.parentFolderId ?? "") ?? "", m.isDraft ? "DRAFT" : "", ...(m.categories ?? []).map((k) => `KATEGORIE:${k.trim().toLowerCase()}`)].filter(Boolean);
  const alle = [m.from, ...(m.toRecipients ?? [])].filter((p) => adresse(p));
  const pruefung = absenderPruefung(m.internetMessageHeaders);
  return {
    id: m.id, threadId: m.conversationId, subject: m.subject ?? "", sender: adresse(m.from) || (m.from?.emailAddress?.name ?? ""),
    toRecipients: (m.toRecipients ?? []).map(adresse).filter(Boolean), date: (zeichen.includes("SENT") ? m.sentDateTime : m.receivedDateTime) ?? m.receivedDateTime ?? m.sentDateTime,
    labelIds: [...new Set(zeichen)], viewUrl: m.webLink, addressDisplayNames: alle.map((p) => ({ displayName: p!.emailAddress!.name, emailAddress: adresse(p) })),
    ...(m.body ? { plaintextBody: m.body.content ?? "" } : {}), ...(pruefung ? { authentication: pruefung } : {}),
  };
}

/** Die Absenderprüfung, die Microsoft beim Empfang oben in die Mail schreibt. Microsoft nennt darin nicht, wer geprüft hat, wie es sonst
 * üblich ist. Zu erkennen ist seine Zeile an „compauth“, das schreibt nur Microsoft. Mit dem Namen davor liest sie die übliche Prüfung. */
export const PRUEFSTELLE = "microsoft";
export function absenderPruefung(kopf: { name: string; value: string }[] | undefined): string | undefined {
  const zeile = (kopf ?? []).find((k) => k.name.toLowerCase() === "authentication-results")?.value.replace(/\s+/g, " ").trim();
  return zeile && /(^|;)\s*compauth=/i.test(zeile) ? `${PRUEFSTELLE}; ${zeile}` : undefined;
}

type Seite<T> = { value?: T[]; "@odata.nextLink"?: string };
async function mailListe(a: { since?: string; pageSize?: number; pageToken?: string }) {
  const wo = await ordnerLesen();
  const seite = await graph<Seite<Mail>>(a.pageToken || mitFragen("/me/messages", {
    $filter: `receivedDateTime ge ${ortszeit(String(a.since).slice(0, 10)).toISOString()}`, $orderby: "receivedDateTime desc",
    $top: String(Math.min(100, a.pageSize ?? 100)), $select: KURZ }));
  return { messages: (seite.value ?? []).map((m) => alsMail(m, wo)), ...(seite["@odata.nextLink"] ? { nextPageToken: seite["@odata.nextLink"] } : {}) };
}
const mailLesen = async (a: { messageId?: string }) => alsMail(await graph<Mail>(
  mitFragen(`/me/messages/${id(a.messageId)}`, { $select: `${KURZ},body,internetMessageHeaders` }), { vorzug: ['outlook.body-content-type="text"'] }), await ordnerLesen());
/** Alle Mails einer Unterhaltung. Sortiert wird hier: Mit einer Reihenfolge lehnt Graph die Suche nach der Unterhaltung ab. */
async function verlauf(a: { threadId?: string }) {
  const s = await graph<Seite<Mail>>(mitFragen("/me/messages", { $filter: `conversationId eq ${alsText(String(a.threadId ?? ""))}`, $top: "50", $select: KURZ }));
  const wo = await ordnerLesen();
  return { messages: (s.value ?? []).map((m) => alsMail(m, wo)).filter((m) => !m.labelIds!.includes("TRASH")).sort((x, y) => String(y.date).localeCompare(String(x.date))) };
}
async function gesendetAn(a: { address?: string }) {
  const adresse = String(a.address ?? "").trim().toLowerCase();
  if (!/^[^\s"<>()\\]+@[^\s"<>()\\]+$/.test(adresse)) return { messages: [] };
  const s = await graph<Seite<Mail>>(mitFragen("/me/mailFolders/sentitems/messages", { $search: `"to:${adresse}"`, $top: "10", $select: KURZ }));
  const wo = await ordnerLesen();
  return { messages: (s.value ?? []).map((m) => alsMail(m, wo)).filter((m) => m.toRecipients!.some((x) => x.toLowerCase() === adresse)) };
}

const html = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");
/** Alfreds Text über den zitierten Verlauf, den Outlook in den Entwurf schreibt. */
export function mitAntwort(koerper: { contentType?: string; content?: string } | undefined, text: string): { contentType: string; content: string } {
  const da = koerper?.content ?? "";
  if (String(koerper?.contentType ?? "html").toLowerCase() === "text") return { contentType: "text", content: `${text}\n\n${da}` };
  const block = `<div>${html(text)}</div><br>`;
  return { contentType: "html", content: /<body[^>]*>/i.test(da) ? da.replace(/<body[^>]*>/i, (b) => b + block) : block + da };
}
/** Einen Antwortentwurf anlegen: Outlook legt ihn samt Verlauf an, Alfred setzt seinen Text darüber. Er steht bei den Entwürfen, abschicken tut
 * der Mensch. Empfänger ist nur, wen Alfred nennt, nie alle aus der Mail. */
async function entwurf(a: { to?: string[]; body?: string; replyToMessageId?: string }) {
  if (!rechteAus(zugangsdaten()?.scope).includes("Mail.ReadWrite")) throw new Error(spr`Entwürfe darf Alfred in deinem Outlook nicht anlegen. Den Haken dafür setzt du beim Anmelden.`);
  const neu = await graph<Mail>(`/me/messages/${id(a.replyToMessageId)}/createReply`, { methode: "POST", inhalt: {} });
  await graph(`/me/messages/${id(neu.id)}`, { methode: "PATCH", inhalt: {
    body: mitAntwort(neu.body, String(a.body ?? "")), toRecipients: (a.to ?? []).map((x) => ({ emailAddress: { address: x } })), ccRecipients: [], bccRecipients: [] } });
  return { id: neu.id };
}

/** Mails, die an die Plus-Adresse gingen oder die Kategorie „Alfred“ tragen (analfred.ts), aus den letzten Tagen. */
export async function fuerAlfred(tage = 3): Promise<GMail[]> {
  const seit = new Date(Date.now() - tage * 86_400_000).toISOString();
  const s = await graph<Seite<Mail>>(mitFragen("/me/messages", { $filter: `receivedDateTime ge ${seit}`, $orderby: "receivedDateTime desc", $top: "100", $select: KURZ }));
  const wo = await ordnerLesen();
  // Was der Mensch an sich selbst weiterleitet, liegt zweimal da: gesendet und empfangen. Es zählt das Empfangene
  return (s.value ?? []).map((m) => alsMail(m, wo)).filter((m) => !m.labelIds!.some((l) => ["SENT", "DRAFT", "SPAM", "TRASH", "CHAT"].includes(l)));
}

/** Wem das Postfach gehört. */
export async function profil(): Promise<{ adresse: string; name: string }> {
  const p = await graph<{ mail?: string; userPrincipalName?: string; displayName?: string }>("/me?$select=mail,userPrincipalName,displayName");
  return { adresse: (p.mail || p.userPrincipalName || "").toLowerCase(), name: p.displayName ?? "" };
}

// ── Anhänge (ablage.ts) ─────────────────────────────────────────────────────

/** Neue Mails mit Anhang seit einem Zeitpunkt, ohne Entwürfe, Spam und Papierkorb. */
export async function mitAnhang(seit: Date): Promise<GMail[]> {
  const s = await graph<Seite<Mail>>(mitFragen("/me/messages", { $filter: `receivedDateTime ge ${seit.toISOString()} and hasAttachments eq true`,
    $orderby: "receivedDateTime desc", $top: "30", $select: KURZ }));
  const wo = await ordnerLesen();
  return (s.value ?? []).map((m) => alsMail(m, wo)).filter((m) => !m.labelIds!.some((l) => ["DRAFT", "SPAM", "TRASH", "CHAT"].includes(l)));
}
export async function anhaenge(mail: string): Promise<{ id: string; name: string; art: string; groesse: number }[]> {
  const s = await graph<Seite<{ id: string; name?: string; contentType?: string; size?: number; isInline?: boolean; "@odata.type"?: string }>>(
    mitFragen(`/me/messages/${id(mail)}/attachments`, { $select: "id,name,contentType,size,isInline" }));
  // Nur Dateien. Angehängte Mails und Verweise auf OneDrive haben keinen Inhalt, den man ablegen könnte
  return (s.value ?? []).filter((x) => !x.isInline && !/itemAttachment|referenceAttachment/i.test(x["@odata.type"] ?? ""))
    .map((x) => ({ id: x.id, name: x.name ?? "", art: x.contentType ?? "", groesse: x.size ?? 0 }));
}
export const anhangDaten = async (mail: string, anhang: string): Promise<Buffer> =>
  Buffer.from(await (await anfrage(`/me/messages/${id(mail)}/attachments/${id(anhang)}/$value`, { sekunden: 120 })).arrayBuffer());

// ── Kalender ────────────────────────────────────────────────────────────────

type Zeitpunkt = { dateTime?: string; timeZone?: string };
type Termin = {
  id: string; subject?: string; start?: Zeitpunkt; end?: Zeitpunkt; isAllDay?: boolean; isCancelled?: boolean; bodyPreview?: string;
  location?: { displayName?: string }; organizer?: Person; responseStatus?: { response?: string };
  attendees?: (Person & { type?: string; status?: { response?: string } })[]; onlineMeeting?: { joinUrl?: string } | null; onlineMeetingUrl?: string | null;
};
/** Ein Termin in der Form von Googles Kalender. Uhrzeiten kommen in Weltzeit, Ganztägiges ist ein Datum. */
export function alsTermin(t: Termin) {
  const zeit = (z?: Zeitpunkt) => (t.isAllDay ? { date: String(z?.dateTime ?? "").slice(0, 10) } : { dateTime: `${String(z?.dateTime ?? "").slice(0, 19)}Z` });
  const person = (p: Person) => ({ email: p.emailAddress?.address ?? "", displayName: p.emailAddress?.name ?? "" });
  const link = t.onlineMeeting?.joinUrl || t.onlineMeetingUrl || "";
  return {
    id: t.id, summary: t.subject ?? "", start: zeit(t.start), end: zeit(t.end), location: t.location?.displayName ?? "", description: t.bodyPreview ?? "",
    ...(t.organizer?.emailAddress?.address ? { organizer: person(t.organizer) } : {}), ...(link ? { hangoutLink: link } : {}),
    // Ob der Mensch selbst abgesagt hat, steht bei Microsoft am Termin, bei Google an seinem Eintrag unter den Gästen
    attendees: [...(t.attendees ?? []).map((g) => ({ ...person(g), ...(g.type === "resource" ? { resource: true } : {}), responseStatus: g.status?.response ?? "" })),
      ...(t.responseStatus?.response === "declined" ? [{ email: "", self: true, responseStatus: "declined" }] : [])],
  };
}
async function termine(a: { calendarId?: string; timeMin?: string; timeMax?: string }) {
  const welt = (t: unknown, sonst: string) => { const s = String(t ?? ""); return ortszeit(s.slice(0, 10), s.slice(11, 16) || sonst).toISOString(); };
  const ich = zugangsdaten()?.adresse ?? "";
  const alle: Termin[] = [];
  let weiter: string | undefined = mitFragen(`/me/calendars/${id(a.calendarId)}/calendarView`, { startDateTime: welt(a.timeMin, "00:00"), endDateTime: welt(a.timeMax, "23:59"),
    $orderby: "start/dateTime", $top: "100", $select: "id,subject,start,end,isAllDay,isCancelled,bodyPreview,location,organizer,attendees,responseStatus,onlineMeeting,onlineMeetingUrl" });
  for (let seite = 0; weiter && seite < 10; seite++) {
    const s: Seite<Termin> = await graph<Seite<Termin>>(weiter, { vorzug: ['outlook.timezone="UTC"'] });
    alle.push(...(s.value ?? []));
    weiter = s["@odata.nextLink"];
  }
  // Der Mensch selbst steht bei Microsoft unter den Gästen und oft als Organisator: „mit“ heißt aber, mit wem sonst
  return { events: alle.filter((t) => !t.isCancelled).map(alsTermin).map((t) => ({ ...t,
    attendees: t.attendees.map((g) => (ich && g.email.toLowerCase() === ich ? { ...g, self: true } : g)),
    ...(ich && t.organizer?.email.toLowerCase() === ich ? { organizer: undefined } : {}) })) };
}
async function kalender() {
  const s = await graph<Seite<{ id: string; name?: string; isDefaultCalendar?: boolean }>>("/me/calendars?$top=100&$select=id,name,isDefaultCalendar");
  return { calendars: (s.value ?? []).map((k) => ({ id: k.id, summary: k.name ?? "", ...(k.isDefaultCalendar ? { primary: true } : {}) })) };
}

// ── Als MCP-Server ──────────────────────────────────────────────────────────

const WERKZEUGE: Record<string, { beschreibung: string; felder: string[]; tun: (a: any) => Promise<unknown> }> = {
  search_messages: { beschreibung: "Mails seit einem Tag, die neuesten zuerst", felder: ["since", "pageSize", "pageToken"], tun: mailListe },
  get_message: { beschreibung: "Eine Mail mit Text", felder: ["messageId"], tun: mailLesen },
  get_thread: { beschreibung: "Alle Mails einer Unterhaltung, ohne Text", felder: ["threadId"], tun: verlauf },
  sent_to: { beschreibung: "Gesendete Mails an eine Adresse", felder: ["address"], tun: gesendetAn },
  create_draft: { beschreibung: "Einen Antwortentwurf anlegen (senden kann der Server nicht)", felder: ["to", "subject", "body", "replyToMessageId"], tun: entwurf },
  "list-calendars": { beschreibung: "Die Kalender des Kontos", felder: [], tun: kalender },
  "list-events": { beschreibung: "Termine eines Kalenders in einem Zeitraum", felder: ["calendarId", "timeMin", "timeMax"], tun: termine },
};

/** Startet den Server und gibt das Ende zurück, an das sich Alfred anschließt. */
export async function microsoftServer(): Promise<InMemoryTransport> {
  const server = new Server({ name: "microsoft", version: "1" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: Object.entries(WERKZEUGE).map(([name, w]) => ({
    name, description: w.beschreibung, inputSchema: { type: "object" as const, properties: Object.fromEntries(w.felder.map((f) => [f, {}])) } })) }));
  server.setRequestHandler(CallToolRequestSchema, async (r) => {
    const w = WERKZEUGE[r.params.name];
    try {
      if (!w) throw new Error(`Microsoft: Das Werkzeug ${r.params.name} gibt es nicht.`);
      return { content: [{ type: "text" as const, text: JSON.stringify(await w.tun(r.params.arguments ?? {})) }] };
    } catch (e) { return { isError: true, content: [{ type: "text" as const, text: (e as Error).message }] }; }
  });
  const [hier, dort] = InMemoryTransport.createLinkedPair();
  await server.connect(dort);
  return hier;
}

/** Für das Protokoll und die Einrichtung: warum Graph etwas nicht herausgibt, in einem Satz. */
export function graphGrund(e: unknown): string {
  if (e instanceof GraphFehler || /^Microsoft: HTTP/.test((e as Error)?.message ?? "") || /HTTP \d{3}/.test((e as Error)?.message ?? "")) {
    const text = (e as Error).message;
    if (/MailboxNotEnabledForRESTAPI|MailboxNotSupportedForRESTAPI|ErrorNonExistentMailbox/i.test(text)) return spr`In diesem Konto ist kein Postfach von Outlook.`;
    if (/HTTP 403|HTTP 401/.test(text)) return spr`Microsoft gibt Alfred das nicht frei. Hast du bei der Anmeldung zugestimmt?`;
    log("Microsoft:", text.slice(0, 120));
  }
  return spr`Microsoft antwortet gerade nicht richtig. Versuch es gleich noch einmal.`;
}
