// Kleiner MCP-Server mit erfundenen Eingängen (eingang.json). Zum Testen des ganzen Wegs ohne echte Daten
// und als Muster, wie eine Quelle aussehen muss: ein Werkzeug für die Liste, eines für den einzelnen Eintrag.
import { readFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

type Eingang = { id: string; titel: string; absender: string; vor_tagen?: number; text: string };
const alle = JSON.parse(readFileSync(new URL("./eingang.json", import.meta.url), "utf8")) as Eingang[];
const datum = (e: Eingang) => new Date(Date.now() - (e.vor_tagen ?? 0) * 86_400_000).toISOString();

const server = new Server({ name: "beispiel", version: "1" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    { name: "liste", description: "Eingänge ab einem Datum, seitenweise", inputSchema: { type: "object", properties: { seit: { type: "string" }, ab: { type: "integer" }, nur_werbung: { type: "boolean" } } } },
    { name: "lesen", description: "Ein Eingang mit Text", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  ],
}));
server.setRequestHandler(CallToolRequestSchema, async (anfrage) => {
  const a = (anfrage.params.arguments ?? {}) as { seit?: string; ab?: number; nur_werbung?: boolean; id?: string };
  let antwort: unknown;
  if (anfrage.params.name === "liste") {
    const passend = alle.filter((e) => !a.nur_werbung || /zugestellt/i.test(e.titel));
    const ab = a.ab ?? 0;
    // absichtlich nur drei je Seite, damit das Blättern mitgetestet wird
    antwort = { eingaenge: passend.slice(ab, ab + 3).map((e) => ({ id: e.id, betreff: e.titel, von: e.absender, am: datum(e) })), weiter: ab + 3 < passend.length ? ab + 3 : null };
  } else {
    const e = alle.find((x) => x.id === a.id);
    if (!e) return { isError: true, content: [{ type: "text", text: "gibt es nicht" }] };
    antwort = { id: e.id, inhalt: e.text };
  }
  return { content: [{ type: "text", text: JSON.stringify(antwort) }] };
});
await server.connect(new StdioServerTransport());
