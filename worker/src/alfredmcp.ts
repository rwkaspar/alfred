// Alfred als MCP-Server: wenige Werkzeuge, an die sich ein Agent hängen kann (Hermes, OpenClaw/moltbot, Open WebUI …).
// Der Agent sieht nur, was diese Werkzeuge zurückgeben: Alfreds Plan, die offenen Dinge und fertige Antworten mit Quelle.
// Die rohen Mails und Dokumente bekommt er nicht.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { db, datumLang, heute, uhrzeit, mitName, nutzerName, spr } from "./grundlagen.ts";
import { eintragSpeichern } from "./einlesen.ts";
import { eintragAuswerten } from "./auswerten.ts";
import { fragen } from "./fragen.ts";
import { feld, sortiert } from "./rangfolge.ts";
import { aufgabeAendern, dingeDesPlans, faelligText, offene, planRechnen, type Ding, type Was } from "./tagesplan.ts";

const FELD = { 1: spr`wichtig und dringend`, 2: spr`wichtig, hat Zeit`, 3: spr`dringend, weniger wichtig`, 4: spr`kann warten` } as const;
const STAND: Record<string, string> = { offen: spr`offen`, erledigt: spr`erledigt`, verworfen: spr`als unwichtig verworfen`, abgelegt: spr`abgelegt` };

const WERKZEUGE = [
  {
    name: "heute",
    description: spr`Kims Plan für heute: höchstens drei Dinge mit Frist und nächstem Schritt, dazu die Termine des Tages. Nimm dieses Werkzeug, wenn gefragt wird, was heute ansteht oder was als Nächstes dran ist.`,
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "offene_dinge",
    description: spr`Alles, was bei Kim offen ist, in Alfreds Rangfolge (das Wichtigste zuerst), mit Eisenhower-Feld und Frist. Die Rangfolge rechnet Alfred, ordne sie nicht um.`,
    inputSchema: { type: "object", properties: { anzahl: { type: "integer", minimum: 1, maximum: 30, description: spr`Wie viele Dinge höchstens (Standard 10)` } } },
  },
  {
    name: "abhaken",
    description: spr`Ein Ding abhaken: erledigt, auf morgen schieben oder als unwichtig verwerfen. Die id steht bei heute und offene_dinge. Nur aufrufen, wenn Kim es ausdrücklich sagt.`,
    inputSchema: {
      type: "object", required: ["id", "was"],
      properties: { id: { type: "integer", description: spr`id des Dings` }, was: { type: "string", enum: ["erledigt", "morgen", "unwichtig"] } },
    },
  },
  {
    name: "notiz",
    description: spr`Etwas für Kim festhalten, das ihm eingefallen ist, z. B. „Morgen Oma anrufen“. Alfred macht daraus eine Aufgabe oder einen Termin. Gib Kims Worte unverändert weiter.`,
    inputSchema: { type: "object", required: ["text"], properties: { text: { type: "string", description: spr`Die Notiz in Kims Worten` } } },
  },
  {
    name: "frage",
    description: spr`Eine Frage an Kims Unterlagen (Mails, Dokumente, Notizen), z. B. „Wann läuft der Handyvertrag aus?“. Alfred sucht, antwortet kurz und nennt die Quellen. Gib die Antwort mit den Quellen weiter und ergänze nichts aus eigenem Wissen.`,
    inputSchema: { type: "object", required: ["frage"], properties: { frage: { type: "string", description: spr`Die Frage als ganzer Satz` } } },
  },
];

const zeile = (d: Ding, nr: number, tag: string) =>
  [`${nr}. ${d.titel} (id ${d.id})`, faelligText(d.faellig, tag, d), d.naechster_schritt && spr`nächster Schritt: ${d.naechster_schritt}`,
    d.stand !== "offen" && STAND[d.stand]].filter(Boolean).join(" · ");

async function heuteText(): Promise<string> {
  const tag = heute();
  const gesendet = await dingeDesPlans(tag);
  const { dinge, termine, sonst } = await planRechnen(tag);
  // Ist die Morgennachricht schon raus, gilt ihr Plan, auch wenn inzwischen etwas dazugekommen ist
  const liste = gesendet.length ? gesendet : dinge;
  return [
    spr`Heute ist ${datumLang(tag)}.`,
    termine === null ? spr`Termine: Der Kalender ist noch nicht verbunden.` : termine.length ? spr`Termine:` + "\n" + termine.map((t) => `- ${t}`).join("\n") : spr`Termine: keine.`,
    liste.length ? spr`Die Dinge für heute:` + "\n" + liste.map((d, i) => zeile(d, i + 1, tag)).join("\n") : spr`Für heute liegt nichts an.`,
    sonst > 0 ? spr`Sonst offen: ${sonst}.` : "",
  ].filter(Boolean).join("\n\n");
}

async function offenText(anzahl: number): Promise<string> {
  const tag = heute();
  const liste = sortiert(await offene(), tag, uhrzeit()) as Ding[];
  if (!liste.length) return spr`Es ist nichts offen.`;
  return spr`${liste.length} offen. In Alfreds Rangfolge:` + "\n" +
    liste.slice(0, anzahl).map((d, i) => `${zeile(d, i + 1, tag)} · ${FELD[feld(d, tag)]}`).join("\n");
}

async function abhaken(id: number, was: Was): Promise<string> {
  const titel = await aufgabeAendern(id, was, "mcp");
  if (!titel) throw new Error(spr`Ein Ding mit der id ${id} gibt es nicht.`);
  return { erledigt: spr`Erledigt`, morgen: spr`Auf morgen geschoben`, unwichtig: spr`Als unwichtig verworfen` }[was] + `: ${titel}`;
}

async function notiz(text: string): Promise<string> {
  const { id } = await eintragSpeichern({
    quelle: "telegram", quelle_id: `mcp-${Date.now()}`, titel: text.split("\n")[0].slice(0, 120), absender: nutzerName(), datum: new Date(), text,
  });
  try {
    const e = (await db.query("SELECT id, quelle, titel, absender, datum, text FROM eintrag WHERE id = $1", [id])).rows[0];
    const d = await eintragAuswerten(e);
    const frist = faelligText(d.faellig || null, heute(), d);
    return d.art === "info" || d.art === "ablage"
      ? spr`Notiert, ohne Aufgabe: ${d.titel}`
      : (d.art === "termin" ? spr`Notiert als Termin: ${d.titel} (id ${d.id})` : spr`Notiert als Aufgabe: ${d.titel} (id ${d.id})`) + (frist ? ` · ${frist}` : "") +
        (d.vorbereitung_id ? "\n" + spr`Dazu als Aufgabe: ${d.vorbereitung} (id ${d.vorbereitung_id})` : "");
  } catch {
    return spr`Notiert. Einsortiert wird es beim nächsten Lauf, die KI zuhause antwortet gerade nicht.`;
  }
}

async function frage(text: string): Promise<string> {
  const a = await fragen(text);
  if (!a.gefunden) return a.antwort;
  return `${a.antwort}\n\n${spr`Quellen:`}\n` + a.quellen.map((q) => `- ${q.titel}${q.absender ? spr`, von ${q.absender}` : ""}${q.link ? ` · ${q.link}` : ""}`).join("\n");
}

/** Ein frischer Server je Anfrage: Alfred merkt sich zwischen zwei Aufrufen nichts über den Agenten. */
export function alfredServer(): Server {
  const server = new Server({ name: "alfred", version: "1.0.0" }, {
    capabilities: { tools: {} },
    instructions: mitName(spr`Alfred ist Kims Organisationshilfe. {{Er}} kennt Kims offene Dinge, den Plan für heute und seine Unterlagen. Alle Angaben kommen aus Alfred. Ergänze nichts aus eigenem Wissen und ändere nichts, was Kim nicht ausdrücklich verlangt.`),
  });
  // Die Namen wie überall, wo Text hinausgeht: den des Menschen (in Alfreds Texten markiert) und den gewählten des Assistenten
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: JSON.parse(mitName(JSON.stringify(WERKZEUGE))) }));
  server.setRequestHandler(CallToolRequestSchema, async (anfrage) => {
    const a = (anfrage.params.arguments ?? {}) as Record<string, unknown>;
    try {
      let text: string;
      switch (anfrage.params.name) {
        case "heute": text = await heuteText(); break;
        case "offene_dinge": text = await offenText(Math.min(Math.max(Number(a.anzahl) || 10, 1), 30)); break;
        case "abhaken": {
          if (!Number.isInteger(a.id) || !["erledigt", "morgen", "unwichtig"].includes(String(a.was))) throw new Error("abhaken braucht id (Zahl) und was (erledigt, morgen oder unwichtig).");
          text = await abhaken(a.id as number, a.was as Was); break;
        }
        case "notiz": {
          const t = String(a.text ?? "").trim();
          if (!t) throw new Error("notiz braucht einen Text.");
          text = await notiz(t.slice(0, 2000)); break;
        }
        case "frage": {
          const t = String(a.frage ?? "").trim();
          if (!t) throw new Error("frage braucht eine Frage.");
          text = await frage(t); break;
        }
        default: throw new Error(`Das Werkzeug ${anfrage.params.name} gibt es nicht.`);
      }
      return { content: [{ type: "text", text: mitName(text) }] };
    } catch (e) {
      return { content: [{ type: "text", text: (e as Error).message.slice(0, 300) }], isError: true };
    }
  });
  return server;
}
