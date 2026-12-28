// Die KI bei der Einrichtung: Wo rechnet sie, und welches Modell nimmt Alfred? Alfred fragt den Rechner, zeigt, was dort liegt, holt auf
// Wunsch das empfohlene Modell und
// probiert es aus, bevor er es speichert. Vektoren (bge-m3) rechnet derselbe Rechner, wenn nichts anderes eingetragen ist.
import { env, envSetzen, log, spr } from "./grundlagen.ts";
import { halten, kontextFuer, ohneDenken } from "./denker.ts";

/** Gemessen: Kleine Modelle erfanden Listeninhalte oder wichen aus, dieses war in allen Fällen richtig. Es hat 26 Milliarden
 * Werte, rechnet aber je Wort nur mit 4 davon, deshalb läuft es auch ohne große Grafikkarte flott. */
export const EMPFOHLEN = { name: "gemma4:26b", gb: 17, speicher: 24 };
const VEKTOR = "bge-m3";

export class KiFehler extends Error {}

/** „192.168.1.20“ oder „rechner:11434“ wird eine ganze Adresse. Wirft, wenn es keine ist. */
export function adresseLesen(roh: unknown): string {
  const t = String(roh ?? "").trim();
  if (!t) throw new KiFehler(spr`Trag die Adresse des Rechners ein, auf dem Ollama läuft.`);
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(t) ? t : `http://${t}`); } catch { throw new KiFehler(spr`Das ist keine Adresse. So sieht eine aus: 192.168.1.20:11434`); }
  if (u.username || u.password || !u.hostname) throw new KiFehler(spr`Das ist keine Adresse. So sieht eine aus: 192.168.1.20:11434`);
  if (!u.port && u.protocol === "http:") u.port = "11434";
  return `${u.protocol}//${u.host}`;
}

type Modell = { name: string; groesse: number };
/** Welche Modelle sich zum Denken eignen, das empfohlene zuerst, dann die großen. Vektor-Modelle und sehr kleine stehen nicht zur Wahl:
 * Mit ihnen verspricht Alfred Dinge, die er nicht getan hat. */
export function zurWahl(da: Modell[]): { name: string; gb: number; empfohlen: boolean; klein: boolean }[] {
  return da.filter((m) => !/embed|bge-|minilm|rerank/i.test(m.name) && m.groesse > 2e9)
    .map((m) => ({ name: m.name, gb: Math.round(m.groesse / 1e9), empfohlen: m.name === EMPFOHLEN.name, klein: m.groesse < 12e9 }))
    .sort((a, b) => Number(b.empfohlen) - Number(a.empfohlen) || Number(a.klein) - Number(b.klein) || b.gb - a.gb);
}

async function modelle(adresse: string, ms = 5000): Promise<Modell[]> {
  let r: Response;
  try { r = await fetch(`${adresse}/api/tags`, { signal: AbortSignal.timeout(ms) }); }
  catch { throw new KiFehler(spr`Unter ${adresse} antwortet niemand. Läuft Ollama dort, und hört es auch auf andere Rechner (OLLAMA_HOST=0.0.0.0)?`); }
  const l = r.ok ? ((await r.json().catch(() => null)) as { models?: { name: string; size?: number }[] } | null) : null;
  if (!l?.models) throw new KiFehler(spr`Unter ${adresse} antwortet etwas, aber kein Ollama.`);
  return l.models.map((m) => ({ name: m.name, groesse: m.size ?? 0 }));
}

// Was gerade geladen wird: Die Seite zeigt den Fortschritt
let holt: { modell: string; prozent: number; fehler: string } | null = null;
let gesehen = { um: 0, da: false, adresse: "" };

export async function lage() {
  const adresse = env("OLLAMA_DENKER").trim().replace(/\/+$/, "");
  if (adresse && (gesehen.adresse !== adresse || Date.now() - gesehen.um > 60_000)) {
    gesehen = { um: Date.now(), adresse, da: await modelle(adresse, 3000).then(() => true, () => false) };
  }
  return { da: !!adresse, erreichbar: !!adresse && gesehen.da, adresse: adresse.replace(/^https?:\/\//, ""), modell: adresse ? env("DENKER_MODELL", EMPFOHLEN.name) : "", holt, empfohlen: EMPFOHLEN };
}

/** Den Rechner fragen, was dort liegt. Ohne Angabe sieht Alfred auf dem eigenen Rechner nach. */
export async function pruefen(roh: unknown) {
  const adresse = adresseLesen(String(roh ?? "").trim() || "host.docker.internal:11434");
  const da = await modelle(adresse);
  return { adresse, wahl: zurWahl(da), vektoren: da.some((m) => m.name.startsWith(VEKTOR)), empfohlen: EMPFOHLEN };
}

/** Ein Modell auf den Rechner holen. Läuft im Hintergrund weiter, `lage` zeigt, wie weit es ist. */
export async function holen(rohAdresse: unknown, modell: string = EMPFOHLEN.name) {
  if (holt && !holt.fehler && holt.prozent < 100) throw new KiFehler(spr`Es wird schon ein Modell geladen.`);
  const adresse = adresseLesen(rohAdresse);
  await modelle(adresse);
  const stand = (holt = { modell, prozent: 0, fehler: "" });
  void (async () => {
    try {
      const r = await fetch(`${adresse}/api/pull`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: modell, stream: true }) });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const lesen = new TextDecoder();
      let rest = "", fertig = false;
      const teile = new Map<string, [number, number]>();
      for await (const s of r.body as unknown as AsyncIterable<Uint8Array>) {
        rest += lesen.decode(s, { stream: true });
        for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
          const z = JSON.parse(rest.slice(0, i) || "{}") as { error?: string; status?: string; digest?: string; total?: number; completed?: number };
          rest = rest.slice(i + 1);
          if (z.error) throw new Error(/newer version/i.test(z.error) ? spr`Ollama ist dort zu alt für dieses Modell` : z.error.split("\n")[0].slice(0, 160));
          if (z.digest && z.total) teile.set(z.digest, [z.completed ?? 0, z.total]);
          const [a, b] = [...teile.values()].reduce(([x, y], [c, t]) => [x + c, y + t], [0, 0]);
          if (b) stand.prozent = Math.min(99, Math.floor((a / b) * 100));
          if (z.status === "success") fertig = true;
        }
      }
      if (!fertig) throw new Error(spr`die Verbindung brach ab`);
      stand.prozent = 100;
    } catch (e) { stand.fehler = (e as Error).message; log(`KI, Modell ${modell} holen:`, stand.fehler); }
  })();
}

/** Das gewählte Modell ausprobieren und speichern. Danach startet Alfred neu, damit alle Teile dasselbe Modell nehmen. */
export async function setzen(b: { adresse?: unknown; modell?: unknown }, neustart: () => void = () => setTimeout(() => process.exit(0), 1500)) {
  const adresse = adresseLesen(b.adresse), modell = String(b.modell ?? "").trim();
  const da = await modelle(adresse);
  if (!da.some((m) => m.name === modell)) throw new KiFehler(spr`Dieses Modell liegt dort nicht.`);
  // Gestreamt, mit Frist: Nur so hört Ollama wirklich auf, wenn hier niemand mehr wartet. Einmal hing ein zu großes Modell an dieser einen
  // Frage und verdrängte sieben Minuten lang das, mit dem alle anderen arbeiteten. Der Kontext ist der, mit dem Alfred danach fragt
  let antwort = "";
  try {
    const ps = (await fetch(`${adresse}/api/ps`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => null)) as { models?: { name: string; context_length?: number }[] } | null;
    const geladen = Number(ps?.models?.find((m) => m.name === modell)?.context_length) || 0;
    const r = await fetch(`${adresse}/api/chat`, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(180_000),
      body: JSON.stringify({ model: modell, stream: true, ...(ohneDenken(modell) ? { think: false } : {}), keep_alive: halten(),
        options: { num_ctx: kontextFuer(Number(env("DENKER_CTX", "32768")), geladen), num_predict: 20, temperature: 0 },
        messages: [{ role: "user", content: "Welcher Tag kommt nach Montag? Antworte nur mit dem Wort." }] }),
    });
    for (const z of (await r.text()).split("\n").filter(Boolean)) antwort += (JSON.parse(z) as { message?: { content?: string } }).message?.content ?? "";
  } catch { throw new KiFehler(spr`Das Modell hat drei Minuten lang nicht geantwortet. Der Rechner ist dafür wohl zu klein.`); }
  if (!/dienstag/i.test(antwort)) throw new KiFehler(spr`Das Modell antwortet, aber nicht brauchbar. Nimm lieber das empfohlene.`);
  if (!da.some((m) => m.name.startsWith(VEKTOR))) await holen(adresse, VEKTOR);
  envSetzen({ OLLAMA_DENKER: adresse, DENKER_MODELL: modell, ...(env("OLLAMA_VEKTOR") && env("OLLAMA_DENKER") !== env("OLLAMA_VEKTOR") ? {} : { OLLAMA_VEKTOR: adresse }) });
  // Erst neu starten, wenn die Vektoren da sind, sonst bräche das Laden ab
  const warten = async () => { while (holt && !holt.fehler && holt.prozent < 100) await new Promise((r) => setTimeout(r, 1000)); neustart(); };
  void warten();
  return { modell };
}
