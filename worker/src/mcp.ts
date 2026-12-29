// Alfred als MCP-Client. Welche Server es gibt und wie Alfred sie benutzt, steht in der Konfiguration
// (~/.config/alfred/alfred.json, Abschnitt "mcpServers" im üblichen Format: command/args/env oder url/headers).
// Zugänge stehen dort nur als ${NAME} und kommen aus ~/.config/alfred/env.
import { existsSync, readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { env, log, spr } from "./grundlagen.ts";

export type ServerKonfig = {
  command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string>;
  /** Nur bei url: eine Google-Anmeldung (Datei im Format authorized_user, wie sie die Einrichtung ablegt). Alfred holt daraus
   * selbst den Zugangsschlüssel, legt ihn jeder Anfrage bei und holt vor Ablauf einen neuen (z. B. für Googles Gmail-MCP). */
  anmeldung?: string;
  /** Statt command oder url: ein Server, der in Alfred selbst läuft (siehe EINGEBAUT). */
  eingebaut?: string;
};
export type Aufruf = {
  /** `eintraege` ist der Pfad zur Liste in der Antwort. "a[].b" sammelt die Listen b aus allen Elementen von a
   * (z. B. die Mails aus jeder Unterhaltung). */
  tool: string; args?: Record<string, unknown>; eintraege?: string; id?: string;
  /** Einträge, bei denen das Feld (Text oder Liste) einen dieser Werte hat, liest Alfred nicht ein
   * (z. B. Kims eigene gesendete Mails in einer Unterhaltung: { "labelIds": ["SENT"] }). */
  weglassen?: Record<string, string[]>;
  /** Mehrere Seiten: `naechste` ist das Feld der Antwort, das sagt, wie es weitergeht, `arg` das Argument dafür.
   * Mit `zaehlen` zählt Alfred die Seite selbst hoch (1, 2, 3 …), solange `naechste` nicht leer ist (z. B. wenn dort nur eine Adresse steht). */
  blaettern?: { arg: string; naechste: string; zaehlen?: boolean };
  /** Nur bei Termin-Quellen: Liste mit Komma. Das Werkzeug wird je Wert einmal aufgerufen, der Wert steht als {je} bereit
   * (z. B. mehrere Kalender-IDs). Fällt ein Wert aus, kommen die anderen trotzdem. */
  je?: string;
};
export type Quelle = {
  name: string;
  art: "eingang" | "termine";
  server: string;
  /** Umgebungsvariablen, die gesetzt sein müssen, sonst gilt die Quelle als "fehlt" */
  braucht?: string[];
  /** Ist eine dieser Umgebungsvariablen gesetzt, ruht die Quelle: Dann liest eine andere dasselbe
   * (z. B. Mails über die Google-Anmeldung statt über IMAP). */
  ausser_wenn?: string[];
  alle_minuten?: number;
  erstlauf_tage?: number;
  auswerten_tage?: number;
  liste: Aufruf;
  /** Name → zusätzliche Argumente für "liste": was dabei gefunden wird, geht nicht zur KI */
  ausfiltern?: Record<string, Record<string, unknown>>;
  lesen?: Aufruf;
  felder: Record<string, string>;
  link?: string;
  /** Wer die Einträge dieser Quelle sehen darf, wenn die Quelle es nicht je Eintrag sagt (felder.sichtbar_fuer). Ohne Angabe: alle. */
  sichtbar_fuer?: string[];
  /** Für Aufgabenlisten: Die Liste zeigt alles, was dort offen ist. Was Alfred kennt und dort fehlt
   * (abgehakt oder gelöscht), gilt auch bei Alfred als erledigt. */
  abgleich?: boolean;
  /** Rückweg für Aufgabenlisten: Wird ein Ding aus dieser Quelle bei Alfred abgehakt, ruft Alfred dieses Werkzeug auf
   * ({id} = die Aufgabe dort, {je} = ihre Liste). `oeffnen` nimmt den Haken dort wieder zurück. */
  erledigen?: Aufruf;
  oeffnen?: Aufruf;
  /** Was nur bei einem bestimmten Anbieter gilt: Ist "wenn" (z. B. ${MAIL_ANBIETER}) gleich einem Namen unter "ist",
   * wird dessen Inhalt über die Quelle gelegt (z. B. die Gmail-Suche nur bei Gmail). */
  zusatz?: { wenn: string; ist: Record<string, Record<string, unknown>> };
};
/** Alfreds eigene Liste in einer Aufgaben-App (z. B. „Alfred“ in Google Tasks): Dort steht, was heute auf dem Brett steht.
 * Alfred legt die Punkte an und nimmt sie wieder heraus. Ein Haken dort gilt auch bei Alfred.
 * In den Argumenten stehen {titel}, {notiz}, {faellig} (Tag), {faellig_zeit} (Tag mit Uhrzeit 00:00) und {id} (der Punkt dort) bereit. */
export type Spiegel = {
  server: string;
  braucht?: string[];
  /** Dinge aus diesen Quellen werden nicht gespiegelt (sie stehen schon in derselben App). */
  nicht_aus?: string[];
  /** Zeigt, was in der Liste noch offen ist. */
  offen: Aufruf;
  anlegen: Aufruf;
  erledigen: Aufruf;
  entfernen: Aufruf;
};
export type Konfig = {
  mcpServers: Record<string, ServerKonfig>;
  quellen: Quelle[];
  spiegel?: Spiegel;
  zeiten: { auswerten: string[]; tagesplan: string; rueckblick: string };
};

const STANDARD_ZEITEN = { auswerten: ["05:30", "12:00", "17:00"], tagesplan: "06:00", rueckblick: "20:00" };

let geladen: Konfig | null = null;
export function konfig(): Konfig {
  if (geladen) return geladen;
  const pfad = env("ALFRED_KONFIG", "/konfig/alfred.json");
  let roh: Partial<Konfig> = {};
  // Ohne eigene Datei gilt die Vorlage aus dem Paket: Dann kommen neue Quellen mit dem nächsten Update von selbst
  try { roh = JSON.parse(readFileSync(existsSync(pfad) ? pfad : env("ALFRED_VORLAGE", "/vorlage/alfred.json"), "utf8")); }
  catch (e) { log(`Konfiguration ${pfad} nicht lesbar:`, (e as Error).message); }
  geladen = { mcpServers: roh.mcpServers ?? {}, quellen: roh.quellen ?? [], spiegel: roh.spiegel, zeiten: { ...STANDARD_ZEITEN, ...roh.zeiten } };
  return geladen;
}

/** Setzt ${NAME} aus der Umgebung und {name} aus den Werten ein, auch in verschachtelten Argumenten.
 * Besteht ein Wert nur aus einem Platzhalter, bleibt der Typ erhalten (z. B. eine Zahl als ID). */
export function einsetzen<T>(vorlage: T, werte: Record<string, unknown> = {}): T {
  if (typeof vorlage === "string") {
    const ganz = vorlage.match(/^\{(\w+)\}$/);
    if (ganz && ganz[1] in werte) return werte[ganz[1]] as T;
    return vorlage
      .replace(/\$\{(\w+)\}/g, (_, n) => env(n))
      .replace(/\{(\w+)\}/g, (alles, n) => (n in werte ? String(werte[n]) : alles)) as T;
  }
  if (Array.isArray(vorlage)) return vorlage.map((v) => einsetzen(v, werte)) as T;
  if (vorlage && typeof vorlage === "object") {
    return Object.fromEntries(Object.entries(vorlage).map(([k, v]) => [k, einsetzen(v, werte)])) as T;
  }
  return vorlage;
}

/** Wert an einem Pfad wie "start.dateTime|start.date" (erste Angabe, die es gibt). */
export function amPfad(objekt: unknown, pfad: string): unknown {
  for (const weg of pfad.split("|")) {
    let o: any = objekt;
    for (const teil of weg.trim().split(".")) o = o?.[teil];
    if (o !== undefined && o !== null && o !== "") return o;
  }
  return undefined;
}

/** Die Einträge an einem Pfad der Antwort (siehe Aufruf.eintraege, auch mit "[]."). Ohne Pfad: die Antwort selbst. */
export function eintraegeAus(antwort: unknown, pfad?: string): unknown {
  if (!pfad) return antwort;
  const i = pfad.indexOf("[].");
  if (i < 0) return amPfad(antwort, pfad);
  const aussen = amPfad(antwort, pfad.slice(0, i));
  if (!Array.isArray(aussen)) return aussen;
  return aussen.flatMap((x) => { const teil = eintraegeAus(x, pfad.slice(i + 3)); return Array.isArray(teil) ? teil : []; });
}

/** Bleibt ein Eintrag, oder lässt Alfred ihn weg (Aufruf.weglassen)? */
export function behalten(eintrag: unknown, weglassen: Aufruf["weglassen"]): boolean {
  return !Object.entries(weglassen ?? {}).some(([feld, werte]) => {
    const w = amPfad(eintrag, feld);
    return (Array.isArray(w) ? w : [w]).some((x) => werte.includes(String(x)));
  });
}

export const quelleBereit = (q: Quelle) => !!konfig().mcpServers[q.server] && (q.braucht ?? []).every((n) => !!env(n))
  && !(q.ausser_wenn ?? []).some((n) => !!env(n));

const zugaenge = new Map<string, { schluessel: string; bis: number }>();
/** Nach einer neuen Anmeldung (oder dem Trennen): den gemerkten Zugangsschlüssel nicht mehr nehmen. */
export const googleZugangVergessen = (pfad: string) => { zugaenge.delete(pfad); };
/** Ein gültiger Zugangsschlüssel zu einer Google-Anmeldung (Datei im Format authorized_user). Er gilt eine Stunde. Alfred nimmt
 * ihn wieder, bis zwei Minuten vor Ablauf, dann holt er mit dem Dauerschlüssel einen neuen. */
export async function googleZugangAus(pfad: string): Promise<string> {
  const da = zugaenge.get(pfad);
  if (da && da.bis - Date.now() > 120_000) return da.schluessel;
  let a: { client_id?: string; client_secret?: string; refresh_token?: string } = {};
  try { a = JSON.parse(readFileSync(pfad, "utf8")); } catch { /* unten */ }
  if (!a.refresh_token || !a.client_id) throw new Error(spr`Die Google-Anmeldung fehlt. Melde dich in der Einrichtung unter „Aufgabenliste“ bei Google an.`);
  const r = await fetch(env("GOOGLE_TOKEN_URL", "https://oauth2.googleapis.com/token"), {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: a.refresh_token, client_id: a.client_id, client_secret: a.client_secret ?? "" }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string };
  if (!j.access_token) throw new Error(spr`Google gibt keinen Zugang heraus (${j.error ?? `HTTP ${r.status}`}). Ist die Anmeldung zurückgezogen, bitte neu anmelden.`);
  zugaenge.set(pfad, { schluessel: j.access_token, bis: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

/** Angaben, deren Platzhalter leer geblieben ist, fallen weg. So bleibt beim Server dessen eigener Standard. */
export const ohneLeere = <T,>(werte: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(werte).filter(([, v]) => v !== "" && v !== undefined && v !== null));

/** Liste mit Komma, ohne Leeres. */
export const teile = (wert: string) => wert.split(",").map((w) => w.trim()).filter(Boolean);

/** Die Werte, für die ein Aufruf je einmal läuft. Ohne "je" genau einmal. */
export const jeWerte = (a: Aufruf): (string | undefined)[] => (a.je === undefined ? [undefined] : teile(einsetzen(a.je)));

const istObjekt = (w: unknown): w is Record<string, unknown> => !!w && typeof w === "object" && !Array.isArray(w);
function drauflegen<T>(unten: T, oben: unknown): T {
  if (!istObjekt(unten) || !istObjekt(oben)) return (oben === undefined ? unten : oben) as T;
  const aus: Record<string, unknown> = { ...unten };
  for (const [k, v] of Object.entries(oben)) aus[k] = drauflegen(aus[k], v);
  return aus as T;
}

/** Die Quelle mit dem, was nur für den eingestellten Anbieter gilt (siehe Quelle.zusatz). */
export function mitZusatz(q: Quelle): Quelle {
  const drauf = q.zusatz?.ist?.[einsetzen(q.zusatz.wenn)];
  return drauf ? drauflegen(q, drauf) : q;
}

// Gemerkt wird schon der Verbindungsaufbau, nicht erst die fertige Verbindung: Einmal fragten mehrere Teile von Alfred zugleich nach
// dem Kalender, während der Server bei langsamer Leitung noch startete. Jeder startete einen eigenen, nur der letzte wurde je wieder
// beendet, und der Speicher lief voll.
const offen = new Map<string, Promise<Client>>();

/** Server, die Alfred mitbringt. Erst geladen, wenn sie jemand benutzt. */
const EINGEBAUT: Record<string, () => Promise<Transport>> = { microsoft: async () => (await import("./microsoft.ts")).microsoftServer() };

async function neuerClient(name: string, anders: Record<string, string> = {}): Promise<Client> {
  const s = konfig().mcpServers[name];
  if (!s) throw new Error(`MCP-Server „${name}“ steht nicht in der Konfiguration`);
  const client = new Client({ name: "alfred", version: "1" });
  if (s.eingebaut) {
    if (!EINGEBAUT[s.eingebaut]) throw new Error(`MCP-Server „${name}“: Einen eingebauten Server „${s.eingebaut}“ gibt es nicht`);
    await client.connect(await EINGEBAUT[s.eingebaut]());
  } else if (s.url) {
    const anmeldung = s.anmeldung ? einsetzen(s.anmeldung) : "";
    // Mit Anmeldung bekommt jede Anfrage den gerade gültigen Zugangsschlüssel, auch wenn die Verbindung länger als eine Stunde offen ist
    const mitZugang = anmeldung ? async (u: string | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      h.set("authorization", `Bearer ${await googleZugangAus(anmeldung)}`);
      return fetch(u, { ...init, headers: h });
    } : undefined;
    await client.connect(new StreamableHTTPClientTransport(new URL(einsetzen(s.url)),
      { requestInit: { headers: einsetzen(s.headers ?? {}) }, ...(mitZugang ? { fetch: mitZugang } : {}) }));
  } else if (s.command) {
    // Jeder Server bekommt nur seine eigenen Zugänge, nicht Alfreds ganze Umgebung
    await client.connect(new StdioClientTransport({
      command: s.command, args: einsetzen(s.args ?? []),
      env: { ...getDefaultEnvironment(), ...ohneLeere({ ...einsetzen(s.env ?? {}), ...anders }) }, stderr: "ignore",
    }));
  } else throw new Error(`MCP-Server „${name}“ braucht command, url oder eingebaut`);
  return client;
}

function verbinden(name: string): Promise<Client> {
  const da = offen.get(name);
  if (da) return da;
  const neu = neuerClient(name);
  offen.set(name, neu);
  // Klappt der Aufbau nicht oder endet der Server, startet der nächste Aufruf einen neuen
  const weg = () => { if (offen.get(name) === neu) offen.delete(name); };
  neu.then((c) => { c.onclose = weg; }, weg);
  return neu;
}

/** Gibt die strukturierte Antwort zurück, sonst den als JSON gelesenen Text. */
async function rufen(client: Client, server: string, tool: string, args: Record<string, unknown>, sekunden: number): Promise<any> {
  const r = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: sekunden * 1000 }) as
    { isError?: boolean; structuredContent?: unknown; content?: { type: string; text?: string }[] };
  const text = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  if (r.isError) throw new Error(`${server}.${tool}: ${text.slice(0, 300)}`);
  if (r.structuredContent) return r.structuredContent;
  try { return JSON.parse(text); } catch { return { text }; }
}

/** Ein Werkzeug aufrufen. */
export const aufrufen = async (server: string, tool: string, args: Record<string, unknown> = {}): Promise<any> =>
  rufen(await verbinden(server), server, tool, args, 120);

/** Eine eigene, frische Verbindung nur für diese Aufrufe, z. B. um neue Zugänge zu prüfen. Laufende Läufe stört das nicht.
 * `anders` überschreibt für diese eine Verbindung Werte aus der Umgebung des Servers (leer = weglassen). */
export async function einmal<T>(server: string, tun: (aufruf: (tool: string, args?: Record<string, unknown>) => Promise<any>) => Promise<T>,
  anders: Record<string, string> = {}): Promise<T> {
  const client = await neuerClient(server, anders);
  try { return await tun((tool, args = {}) => rufen(client, server, tool, args, 60)); }
  finally { await client.close().catch(() => {}); }
}

export async function werkzeuge(server: string) {
  return (await (await verbinden(server)).listTools()).tools.map((t) => ({
    name: t.name, argumente: Object.keys(t.inputSchema.properties ?? {}).join(", "), beschreibung: (t.description ?? "").split("\n")[0].slice(0, 90) }));
}

/** Alle Verbindungen schließen (beendet auch die gestarteten Server-Prozesse). */
export async function mcpSchliessen() {
  const alle = [...offen.values()];
  offen.clear();
  await Promise.all(alle.map((p) => p.then((c) => c.close()).catch(() => {})));
}
