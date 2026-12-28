// Nur für mcp.test.ts: ein kleiner MCP-Server, der langsam startet und jeden Start mit seiner Prozessnummer aufschreibt.
import { appendFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

appendFileSync(process.argv[2], `${process.pid}\n`);
await new Promise((r) => setTimeout(r, 400));
const server = new McpServer({ name: "probe", version: "1" });
server.registerTool("echo", { inputSchema: { n: z.number() } }, async ({ n }) => ({ content: [{ type: "text", text: JSON.stringify({ n }) }] }));
await server.connect(new StdioServerTransport());
