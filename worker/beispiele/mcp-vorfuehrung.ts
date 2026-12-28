// MCP-Server für die Vorführung (scripts/vorfuehrung): Mails, Dokumente und Termine aus firma.json, zuhause.json oder home.json (englisch). Alle Daten sind
// erfunden und rechnen sich von heute aus, damit eine Vorführung nie alt aussieht.
import { readFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

type Eintrag = { id: string; titel: string; absender: string; vor_tagen: number; text: string };
type Termin = { id: string; titel: string; in_tagen: number; von: string; bis: string; ort: string };
const TAG = 86_400_000;
const satz = ["firma", "home"].includes(process.argv[2]) ? process.argv[2] : "zuhause";
// Die Zeitzone der Vorführung steht im zweiten Wert, damit „heute 16:15“ dort 16:15 ist
const ZONE = /^[A-Za-z_]+\/[A-Za-z_/]+$/.test(process.argv[3] ?? "") ? process.argv[3] : "Europe/Berlin", GEBIET = satz === "home" ? "en-GB" : "de-DE";
const alles = JSON.parse(readFileSync(new URL(`./${satz}.json`, import.meta.url), "utf8")) as { mails: Eintrag[]; dokumente: Eintrag[]; termine: Termin[] };

const tag = (n: number) => new Date(Date.now() + n * TAG);
const iso = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
/** Kein Wochenende, kein Weihnachten, kein Neujahr: Eine Frist am ersten Feiertag sähe erfunden aus. */
function arbeitstag(n: number): Date {
  let d = tag(n);
  const frei = () => { const t = iso(d); return [0, 6].includes(new Date(t + "T12:00:00Z").getUTCDay()) || /-(12-2[4-6]|12-31|01-01)$/.test(t); };
  while (frei()) d = new Date(d.getTime() + TAG);
  return d;
}
const lang = new Intl.DateTimeFormat(GEBIET, { timeZone: ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" });
const mitDatum = (t: string) => t.replace(/\{\{\+(\d+)\}\}/g, (_, n) => lang.format(arbeitstag(Number(n))));
/** Sommer- oder Winterzeit: der Versatz an diesem Tag. */
const versatz = (d: Date) => new Intl.DateTimeFormat("en", { timeZone: ZONE, timeZoneName: "longOffset" }).formatToParts(d).find((p) => p.type === "timeZoneName")!.value.replace("GMT", "") || "+00:00";

const server = new Server({ name: "vorfuehrung", version: "1" }, { capabilities: { tools: {} } });
const S = (p: Record<string, unknown>) => ({ type: "object" as const, properties: p });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: "mails", description: "Mails ab einem Datum", inputSchema: S({ seit: { type: "string" } }) },
  { name: "dokumente", description: "Dokumente ab einem Datum", inputSchema: S({ seit: { type: "string" } }) },
  { name: "lesen", description: "Ein Eintrag mit Text", inputSchema: S({ id: { type: "string" } }) },
  { name: "termine", description: "Termine zwischen zwei Zeitpunkten", inputSchema: S({ von: { type: "string" }, bis: { type: "string" } }) },
] }));
server.setRequestHandler(CallToolRequestSchema, async (anfrage) => {
  const a = (anfrage.params.arguments ?? {}) as { id?: string; von?: string; bis?: string };
  const liste = (l: Eintrag[]) => ({ eintraege: l.map((e) => ({ id: e.id, titel: e.titel, absender: e.absender, datum: tag(-e.vor_tagen).toISOString() })) });
  let antwort: unknown;
  if (anfrage.params.name === "mails") antwort = liste(alles.mails);
  else if (anfrage.params.name === "dokumente") antwort = liste(alles.dokumente);
  else if (anfrage.params.name === "termine") {
    antwort = { termine: alles.termine.map((t) => {
      const d = t.in_tagen ? arbeitstag(t.in_tagen) : tag(0), um = (z: string) => `${iso(d)}T${z}:00${versatz(d)}`;
      return { id: t.id, titel: t.titel, beginn: um(t.von), ende: um(t.bis), ort: t.ort };
    }).filter((t) => (!a.bis || Date.parse(t.beginn) < Date.parse(a.bis)) && (!a.von || Date.parse(t.ende) > Date.parse(a.von))) };
  } else {
    const e = [...alles.mails, ...alles.dokumente].find((x) => x.id === a.id);
    if (!e) return { isError: true, content: [{ type: "text", text: "gibt es nicht" }] };
    antwort = { id: e.id, text: mitDatum(e.text) };
  }
  return { content: [{ type: "text", text: JSON.stringify(antwort) }] };
});
await server.connect(new StdioServerTransport());
