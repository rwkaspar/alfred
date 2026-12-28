// Alfred auf dem Handy: Mitteilungen an die App (Web Push). Alfred soll sich auch ohne Telegram melden können. Die App ist die Chat-Seite,
// auf dem Handy installiert. Eine Mitteilung geht verschlüsselt an den Zustelldienst des Browsers (bei Android Google, bei Apple Apple): Er
// sieht, dass etwas kommt, nicht was. Den Schlüssel dazu haben nur Alfred und das Handy (RFC 8291). Bei Telegram steht der Text dagegen
// lesbar auf fremden Servern.
import webpush from "web-push";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { env, envSetzen, log, merkerLesen, merkerSetzen, mitName } from "./grundlagen.ts";

export type Abo = { endpoint: string; keys: { p256dh: string; auth: string }; name: string; seit: string };
const MERKER = "app_geraete";
const HOECHSTENS = 10;
let abos: Abo[] = [];

/** Ist die App auf mindestens einem Handy eingerichtet? Dann erreicht Alfred seinen Menschen auch ohne Telegram. */
export const appDa = () => abos.length > 0;
export const kennung = (a: { endpoint: string }) => createHash("sha256").update(a.endpoint).digest("hex").slice(0, 12);

export async function laden() { abos = (await merkerLesen<Abo[]>(MERKER)) ?? []; return abos.length; }

/** Das Schlüsselpaar, mit dem sich Alfred beim Zustelldienst ausweist. Entsteht beim ersten Mal von selbst. */
function schluessel() {
  if (!env("APP_OEFFENTLICH") || !env("APP_GEHEIM")) {
    const k = webpush.generateVAPIDKeys();
    envSetzen({ APP_OEFFENTLICH: k.publicKey, APP_GEHEIM: k.privateKey });
  }
  return { publicKey: env("APP_OEFFENTLICH"), privateKey: env("APP_GEHEIM") };
}

/** Was die Seite mitschickt, wenn jemand Mitteilungen einschaltet. Nur https zu einem Rechner mit richtigem Namen: Sonst ließe sich
 * Alfred dazu bringen, Adressen im eigenen Netz aufzurufen. */
export function aboLesen(roh: unknown): Pick<Abo, "endpoint" | "keys"> | null {
  const b = roh as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = String(b?.endpoint ?? ""), p256dh = String(b?.keys?.p256dh ?? ""), auth = String(b?.keys?.auth ?? "");
  if (endpoint.length > 1000 || !/^[\w-]{80,100}=?$/.test(p256dh) || !/^[\w-]{20,30}={0,2}$/.test(auth)) return null;
  try {
    const u = new URL(endpoint);
    const rechner = u.hostname.replace(/^\[|\]$/g, "");
    if (u.protocol !== "https:" || u.port || isIP(rechner) || !rechner.includes(".") || /\.(local|lan|internal|home|ts\.net)$/i.test(rechner)) return null;
  } catch { return null; }
  return { endpoint, keys: { p256dh, auth } };
}

export function stand() {
  return { schluessel: schluessel().publicKey, geraete: abos.map((a) => ({ id: kennung(a), name: a.name, seit: a.seit })) };
}

export async function anmelden(roh: unknown, name: unknown): Promise<boolean> {
  const a = aboLesen(roh);
  if (!a) return false;
  const bisher = abos.find((x) => x.endpoint === a.endpoint);
  const neu: Abo = { ...a, name: String(name ?? "").replace(/[\x00-\x1f<>]/g, "").trim().slice(0, 40) || "Handy", seit: bisher?.seit ?? new Date().toISOString() };
  abos = [...abos.filter((x) => x.endpoint !== a.endpoint), neu].slice(-HOECHSTENS);
  await merkerSetzen(MERKER, abos);
  return true;
}

export async function abmelden(id: unknown) {
  abos = abos.filter((a) => kennung(a) !== String(id ?? ""));
  await merkerSetzen(MERKER, abos);
}

const klartext = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
/** Aus Alfreds Nachricht (mit <b> und <i>) wird die Mitteilung: die erste Zeile als Überschrift, wenn darunter noch etwas steht. */
export function mitteilung(roh: string): { titel: string; text: string } {
  const zeilen = klartext(mitName(roh)).split("\n").map((z) => z.trim()).filter(Boolean);
  const name = mitName("Alfred");
  if (zeilen.length > 1 && zeilen[0].length <= 60) return { titel: zeilen[0], text: zeilen.slice(1).join("\n").slice(0, 400) };
  return { titel: name, text: zeilen.join("\n").slice(0, 400) };
}

type Senden = (abo: Abo, inhalt: string, wahl: object) => Promise<unknown>;
const zustellen: Senden = (abo, inhalt, wahl) => webpush.sendNotification(abo, inhalt, wahl);

/** Eine Mitteilung an alle Handys mit der App. Zurück kommt, wie viele sie angenommen haben. Handys, auf denen die App gelöscht wurde
 * (404, 410), streicht Alfred selbst. */
export async function pushen(roh: string, eilig = false, senden: Senden = zustellen): Promise<number> {
  if (!abos.length) return 0;
  const k = schluessel(), inhalt = JSON.stringify(mitteilung(roh));
  const wahl = { vapidDetails: { subject: "https://alfre.de", ...k }, TTL: eilig ? 3600 : 43_200, urgency: eilig ? "high" : "normal", timeout: 15_000 };
  const weg = new Set<string>();
  let da = 0;
  await Promise.all(abos.map(async (a) => {
    try { await senden(a, inhalt, wahl); da++; }
    catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) weg.add(a.endpoint);
      else log("Mitteilung an die App:", status ? `HTTP ${status}` : (e as Error).message);
    }
  }));
  if (weg.size) { abos = abos.filter((a) => !weg.has(a.endpoint)); await merkerSetzen(MERKER, abos).catch((e) => log("App, merken:", (e as Error).message)); log(`App: ${weg.size} Handy abgemeldet (die App gibt es dort nicht mehr).`); }
  return da;
}

/** Nur für Tests. */
export const setzenFuerTest = (l: Abo[]) => { abos = l; };
