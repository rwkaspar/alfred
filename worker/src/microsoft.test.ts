// Outlook und Microsoft 365 gegen einen nachgemachten Server: Er antwortet wie Microsofts Anmeldung und Graph, alles Erfundene.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ordner = mkdtempSync(join(tmpdir(), "microsoft-"));
const TOKEN = join(ordner, "microsoft", "tokens.json");
process.env.MICROSOFT_TOKEN = TOKEN;
process.env.ALFRED_ENV = join(ordner, "env");
const VORLAGE = join(ordner, "alfred.json");
writeFileSync(VORLAGE, JSON.stringify({ mcpServers: { microsoft: { eingebaut: "microsoft" } }, quellen: [] }));
process.env.ALFRED_KONFIG = VORLAGE;

type Anfrage = { methode: string; pfad: string; fragen: URLSearchParams; kopf: Record<string, unknown>; inhalt: any };
let anfragen: Anfrage[] = [], server: Server, basis = "", tokenZaehler = 0, bremsen = 0, tokenFehler = "", gueltig = "zugang-1";
let ruf: (tool: string, args?: Record<string, unknown>) => Promise<any>, schliessen: () => Promise<void>, ms: typeof import("./microsoft.ts");

const wer = (name: string, address: string) => ({ emailAddress: { name, address } });
const KOPF = [
  { name: "Received", value: "from mail.beispiel-verein.de" },
  { name: "Authentication-Results", value: "spf=pass (sender IP is 192.0.2.1)\r\n smtp.mailfrom=beispiel-verein.de; dkim=pass (signature was verified)\r\n header.d=beispiel-verein.de;dmarc=pass action=none header.from=beispiel-verein.de;compauth=pass reason=100" },
  { name: "Authentication-Results", value: "mx.fremd.test; dmarc=fail; compauth=fail" },
];
const MAILS: any[] = [
  { id: "ein=1", conversationId: "faden'1", subject: "Sommerfest", from: wer("Erika Mustermann", "erika@beispiel-verein.de"), toRecipients: [wer("Kim", "kim@outlook.test")], receivedDateTime: "2026-12-20T09:00:00Z", parentFolderId: "eingang", webLink: "https://outlook.live.com/owa/?ItemID=ein1", categories: ["Alfred"] },
  { id: "aus-1", conversationId: "faden'1", subject: "AW: Sommerfest", from: wer("Kim", "kim@outlook.test"), toRecipients: [wer("Erika Mustermann", "Erika@beispiel-verein.de")], receivedDateTime: "2026-12-20T10:00:00Z", sentDateTime: "2026-12-20T09:59:00Z", parentFolderId: "gesendet" },
  { id: "spam-1", conversationId: "x", subject: "Gewonnen", from: wer("", "lotto@beispiel.test"), toRecipients: [], receivedDateTime: "2026-12-19T10:00:00Z", parentFolderId: "junk" },
];

before(async () => {
  server = createServer((req, res) => {
    let roh = "";
    req.on("data", (d) => { roh += d; });
    req.on("end", () => {
      const u = new URL(req.url!, basis), form = String(req.headers["content-type"] ?? "").includes("urlencoded");
      const a: Anfrage = { methode: req.method!, pfad: decodeURIComponent(u.pathname), fragen: u.searchParams, kopf: req.headers, inhalt: form ? Object.fromEntries(new URLSearchParams(roh)) : roh ? JSON.parse(roh) : null };
      anfragen.push(a);
      const antworte = (j: unknown, status = 200, kopf: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "application/json", ...kopf }); res.end(JSON.stringify(j)); };
      if (a.pfad === "/login/token") {
        if (tokenFehler) return antworte({ error: tokenFehler, error_codes: [50173] }, 400);
        tokenZaehler++; gueltig = `zugang-${tokenZaehler}`;
        return antworte({ access_token: gueltig, refresh_token: `dauer-${tokenZaehler}`, expires_in: 3600, scope: "Mail.Read" });
      }
      if (req.headers.authorization !== `Bearer ${gueltig}`) return antworte({ error: { code: "InvalidAuthenticationToken" } }, 401);
      if (bremsen > 0) { bremsen--; return antworte({ error: { code: "ApplicationThrottled" } }, 429, { "retry-after": "0.01" }); }
      const p = a.pfad.replace("/v1.0", "");
      const ordnerName = p.match(/^\/me\/mailFolders\/(\w+)$/)?.[1];
      if (ordnerName) {
        const da = ({ sentitems: "gesendet", drafts: "entwuerfe", junkemail: "junk", deleteditems: "papierkorb" } as Record<string, string>)[ordnerName];
        return da ? antworte({ id: da }) : antworte({ error: { code: "ErrorItemNotFound" } }, 404);
      }
      if (p === "/me") return antworte({ mail: null, userPrincipalName: "Kim@outlook.test", displayName: "Kim Beispiel" });
      if (p === "/me/messages") {
        const f = u.searchParams.get("$filter") ?? "";
        if (f.startsWith("conversationId")) return antworte({ value: MAILS.filter((m) => f === `conversationId eq '${m.conversationId.replace(/'/g, "''")}'`) });
        if (f.includes("hasAttachments eq true")) return antworte({ value: [MAILS[0]] });
        return u.searchParams.get("seite") === "2" ? antworte({ value: [MAILS[2]] }) : antworte({ value: MAILS.slice(0, 2), "@odata.nextLink": `${basis}/v1.0/me/messages?seite=2` });
      }
      if (p === "/me/mailFolders/sentitems/messages") return antworte({ value: [MAILS[1], { ...MAILS[1], id: "aus-2", toRecipients: [wer("", "jemand@anders.test")] }] });
      if (p === "/me/messages/ein=1/createReply") return antworte({ id: "entwurf-1", body: { contentType: "html", content: "<html><body dir=\"ltr\"><hr>Von: Erika</body></html>" } }, 201);
      if (p === "/me/messages/entwurf-1") return antworte({ id: "entwurf-1" });
      if (p === "/me/messages/ein=1/attachments") return antworte({ value: [
        { "@odata.type": "#microsoft.graph.fileAttachment", id: "an/1", name: "Rechnung.pdf", contentType: "application/pdf", size: 5000, isInline: false },
        { "@odata.type": "#microsoft.graph.fileAttachment", id: "an2", name: "logo.png", contentType: "image/png", size: 900, isInline: true },
        { "@odata.type": "#microsoft.graph.itemAttachment", id: "an3", name: "Mail", size: 900, isInline: false }] });
      if (p === "/me/messages/ein=1/attachments/an/1/$value") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end("%PDF-erfunden"); }
      if (p === "/me/messages/ein=1") return antworte({ ...MAILS[0], body: { contentType: "text", content: "Hallo Kim, kommst du?" }, internetMessageHeaders: KOPF });
      if (p === "/me/calendars") return antworte({ value: [{ id: "kal-a", name: "Arbeit" }, { id: "kal-h", name: "Kalender", isDefaultCalendar: true }] });
      if (p === "/me/calendars/kal-h/calendarView") return antworte({ value: [
        { id: "t1", subject: "Zahnarzt", start: { dateTime: "2026-12-29T13:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-12-29T13:30:00.0000000", timeZone: "UTC" }, location: { displayName: "Musterweg 1" }, organizer: wer("Kim", "kim@outlook.test"), attendees: [], responseStatus: { response: "organizer" } },
        { id: "t2", subject: "Urlaub", isAllDay: true, start: { dateTime: "2026-12-29T00:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-12-30T00:00:00.0000000", timeZone: "UTC" } },
        { id: "t3", subject: "Abgesagt", isCancelled: true, start: { dateTime: "2026-12-29T10:00:00.0000000" }, end: { dateTime: "2026-12-29T11:00:00.0000000" } },
        { id: "t4", subject: "Runde", start: { dateTime: "2026-12-29T08:00:00.0000000" }, end: { dateTime: "2026-12-29T09:00:00.0000000" }, organizer: wer("Paul Probe", "paul@firma.test"), responseStatus: { response: "declined" },
          onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/erfunden" }, attendees: [{ ...wer("Kim", "kim@outlook.test"), type: "required", status: { response: "declined" } }, { ...wer("Raum 1", "raum1@firma.test"), type: "resource" }] }] });
      antworte({ error: { code: "ErrorInvalidRequest", message: "enthält kim@outlook.test" } }, 400);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  basis = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.MICROSOFT_GRAPH_URL = `${basis}/v1.0`;
  process.env.MICROSOFT_LOGIN_URL = `${basis}/login`;
  ms = await import("./microsoft.ts");
  const mcp = await import("./mcp.ts");
  ruf = (tool, args = {}) => mcp.aufrufen("microsoft", tool, args);
  schliessen = mcp.mcpSchliessen;
});
after(async () => { await schliessen(); server.closeAllConnections(); server.close(); });
beforeEach(() => {
  anfragen = []; tokenZaehler = 0; bremsen = 0; tokenFehler = "";
  ms.zugangsdatenSetzen({ client_id: "app-1", refresh_token: "dauer-0", scope: "offline_access User.Read Mail.ReadWrite Calendars.Read", adresse: "kim@outlook.test" });
});
const graph = () => anfragen.filter((a) => a.pfad.startsWith("/v1.0"));

test("Der Zugang: einmal auffrischen, den neuen Dauerschlüssel behalten, die Datei nur für Alfred lesbar", async () => {
  await Promise.all([ruf("get_message", { messageId: "ein=1" }), ruf("list-calendars")]);
  assert.equal(anfragen.filter((a) => a.pfad === "/login/token").length, 1, "zwei zugleich, ein Schlüssel");
  assert.equal(anfragen[0].inhalt.refresh_token, "dauer-0");
  assert.equal(JSON.parse(readFileSync(TOKEN, "utf8")).refresh_token, "dauer-1");
  assert.equal(JSON.parse(readFileSync(TOKEN, "utf8")).scope, "offline_access User.Read Mail.ReadWrite Calendars.Read", "die Rechte bleiben, wie zugestimmt wurde");
  assert.equal(statSync(TOKEN).mode & 0o777, 0o600);
});

test("Mails: neueste zuerst mit Weiterblättern, Gesendetes und Spam sind erkennbar, die Kennungen bleiben fest", async () => {
  const s = await ruf("search_messages", { since: "2026-12-18", pageSize: 100 });
  assert.deepEqual(s.messages.map((m: any) => [m.id, m.labelIds]), [["ein=1", ["KATEGORIE:alfred"]], ["aus-1", ["SENT"]]]);
  assert.deepEqual([s.messages[0].sender, s.messages[0].addressDisplayNames[0].displayName, s.messages[0].viewUrl], ["erika@beispiel-verein.de", "Erika Mustermann", "https://outlook.live.com/owa/?ItemID=ein1"]);
  assert.equal(s.messages[1].date, "2026-12-20T09:59:00Z", "bei Gesendetem zählt, wann es hinausging");
  const erste = graph().find((a) => a.pfad === "/v1.0/me/messages")!;
  assert.equal(erste.fragen.get("$filter"), "receivedDateTime ge 2026-12-17T23:00:00.000Z", "der Tag beginnt um Mitternacht in Berlin");
  assert.match(String(erste.kopf.prefer), /IdType="ImmutableId"/);
  const zweite = await ruf("search_messages", { since: "2026-12-18", pageToken: s.nextPageToken });
  assert.deepEqual([zweite.messages[0].labelIds, zweite.nextPageToken], [["SPAM"], undefined]);
});

test("Weiterblättern folgt keiner fremden Adresse: Der Schlüssel geht nur an Microsoft", async () => {
  await assert.rejects(ruf("search_messages", { pageToken: "https://fremd.test/v1.0/me/messages" }), /fremde Adresse/);
});

test("Eine Mail lesen: Text, und die Absenderprüfung von Microsoft zählt, eine fremde nicht", async () => {
  const { sicherheit } = await import("./gmail.ts");
  const m = await ruf("get_message", { messageId: "ein=1" });
  assert.equal(m.plaintextBody, "Hallo Kim, kommst du?");
  const s = sicherheit(m, m.authentication, ms.PRUEFSTELLE);
  assert.deepEqual([s.auth.dmarc, s.auth.forgeable], ["pass", false]);
  assert.match(String(graph().find((a) => a.pfad.endsWith("ein=1"))!.kopf.prefer), /outlook\.body-content-type="text"/);
  // Ohne „compauth“ hat nicht Microsoft geprüft, sondern der Absender kann es selbst hineingeschrieben haben
  assert.equal(ms.absenderPruefung([{ name: "Authentication-Results", value: "mx.fremd.test; dmarc=pass" }]), undefined);
  assert.equal(sicherheit(m, undefined, ms.PRUEFSTELLE).auth.forgeable, true);
});

test("Verlauf und Gesendetes: die Unterhaltung mit Kims Antwort, und nur Mails an genau diese Adresse", async () => {
  const v = await ruf("get_thread", { threadId: "faden'1" });
  assert.deepEqual(v.messages.map((m: any) => m.id), ["aus-1", "ein=1"], "die neueste zuerst");
  const g = await ruf("sent_to", { address: "erika@beispiel-verein.de" });
  assert.deepEqual(g.messages.map((m: any) => m.id), ["aus-1"]);
  assert.equal(graph().at(-1)!.fragen.get("$search"), "\"to:erika@beispiel-verein.de\"");
  assert.deepEqual(await ruf("sent_to", { address: "x\" OR from:a@b.test" }), { messages: [] }, "keine eigene Suche unterschieben");
});

test("Ein Entwurf: Alfreds Text über dem Verlauf, nur an den genannten Empfänger, gesendet wird nichts", async () => {
  await ruf("create_draft", { to: ["erika@beispiel-verein.de"], subject: "AW: Sommerfest", body: "Hallo Erika,\n<ja> & gern.", replyToMessageId: "ein=1" });
  const p = graph().find((a) => a.methode === "PATCH")!;
  assert.equal(p.inhalt.body.content, "<html><body dir=\"ltr\"><div>Hallo Erika,<br>&lt;ja&gt; &amp; gern.</div><br><hr>Von: Erika</body></html>");
  assert.deepEqual([p.inhalt.toRecipients, p.inhalt.ccRecipients], [[{ emailAddress: { address: "erika@beispiel-verein.de" } }], []]);
  assert.ok(!anfragen.some((a) => /send/i.test(a.pfad) || a.methode === "DELETE"));
  // Ohne den Haken bei der Anmeldung geht es gar nicht erst los
  ms.zugangsdatenSetzen({ client_id: "app-1", refresh_token: "dauer-0", scope: "offline_access User.Read Mail.Read", adresse: "kim@outlook.test" });
  anfragen = [];
  await assert.rejects(ruf("create_draft", { to: ["a@b.test"], body: "x", replyToMessageId: "ein=1" }), /nicht anlegen/);
  assert.equal(anfragen.length, 0);
});

test("Termine wie aus Googles Kalender: Uhrzeit, ganztägig, abgesagt, abgelehnt, Videokonferenz, Raum", async () => {
  const { events } = await ruf("list-events", { calendarId: "kal-h", timeMin: "2026-12-29T00:00:00", timeMax: "2026-12-29T23:59:59" });
  const f = graph().at(-1)!.fragen;
  assert.deepEqual([f.get("startDateTime"), f.get("endDateTime")], ["2026-12-28T23:00:00.000Z", "2026-12-29T22:59:00.000Z"]);
  assert.deepEqual(events.map((e: any) => [e.summary, e.start.dateTime ?? e.start.date]), [["Zahnarzt", "2026-12-29T13:00:00Z"], ["Urlaub", "2026-12-29"], ["Runde", "2026-12-29T08:00:00Z"]]);
  assert.equal(events[0].organizer, undefined, "Kim selbst ist kein Gegenüber");
  const { abgelehnt, gaesteText } = await import("./quellen.ts");
  assert.equal(abgelehnt(events[2].attendees), true);
  assert.equal(abgelehnt(events[0].attendees), false);
  assert.equal(gaesteText(events[2].attendees, events[2].organizer), " (mit Paul Probe)", "ohne Kim und ohne den Raum");
  assert.equal(events[2].hangoutLink, "https://teams.microsoft.com/l/erfunden");
  assert.deepEqual((await ruf("list-calendars")).calendars[1], { id: "kal-h", summary: "Kalender", primary: true });
});

test("Anhänge: nur Dateien, keine Bilder aus dem Text, der Inhalt kommt unverändert", async () => {
  assert.deepEqual((await ms.mitAnhang(new Date("2026-12-20T00:00:00Z"))).map((m) => m.id), ["ein=1"]);
  assert.deepEqual(await ms.anhaenge("ein=1"), [{ id: "an/1", name: "Rechnung.pdf", art: "application/pdf", groesse: 5000 }]);
  assert.equal((await ms.anhangDaten("ein=1", "an/1")).toString(), "%PDF-erfunden");
});

test("Bremst Microsoft, wartet Alfred. Im Fehler steht keine Adresse", async () => {
  bremsen = 2;
  assert.deepEqual(await ms.profil(), { adresse: "kim@outlook.test", name: "Kim Beispiel" });
  await assert.rejects(ruf("get_message", { messageId: "gibt-es-nicht" }), (e: Error) => /HTTP 400 \(ErrorInvalidRequest\)/.test(e.message) && !e.message.includes("@"));
});

test("Ein neues Passwort bei Microsoft: Alfred merkt es und sagt, was zu tun ist", async () => {
  tokenFehler = "invalid_grant";
  await assert.rejects(ruf("get_message", { messageId: "ein=1" }), /neu an/);
  assert.equal(ms.anmeldungUngueltig(), true);
  tokenFehler = "";
  await ruf("get_message", { messageId: "ein=1" });
  assert.equal(ms.anmeldungUngueltig(), false);
});
