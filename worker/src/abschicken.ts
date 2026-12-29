// Alfred sendet selbst, aber nur an Bekannte.
// - An Leute, mit denen Kim schon geschrieben hat, und ohne Geld und ohne Zusage: Alfred sendet und meldet es danach.
// - Sonst (unbekannt, es geht um Geld): Der fertige Text kommt per Telegram mit „Senden“ und „in Entwürfe“.
// - Mit Lücken in eckigen Klammern („[Termin wählen]“): nur als Entwurf, die füllt Kim.
// - Erführe der Absender aus der Antwort etwas über Kim (Termine, Nummern, Vorhaben): auch über Telegram.
// - Passt die Antwort laut der Prüfung vor dem Senden nicht genau zur Mail: auch über Telegram. Nie zahlen, nie löschen,
// nichts zusagen (das prüft die Vorarbeit vorher, siehe ENTWURF_FRAGE).
//
// Gesendet wird mit Googles Schnittstelle und dem Recht gmail.send, als Antwort in derselben Unterhaltung. Ohne dieses Recht oder mit
// GOOGLE_SENDEN=aus bleibt alles beim Entwurf. Der Text liegt bis zum Senden nur in Alfreds Datenbank, nie im Protokoll.
import { readFileSync } from "node:fs";
import { env, log, merkerLesen, merkerSetzen, spr } from "./grundlagen.ts";
import { aufrufen, googleZugangAus } from "./mcp.ts";
import { gmailAn, mailEntwurf, SERVER, type GMail } from "./gmail.ts";

const SENDEN_RECHT = "https://www.googleapis.com/auth/gmail.send";
const tokenPfad = () => env("GOOGLE_KONTO_TOKEN", "/konfig/google-konto/tokens.json");
const AUFHEBEN_TAGE = 7;            // so lange wartet ein Text in Telegram auf „Senden“
export const SELBST_JE_TAG = 5;     // mehr sendet Alfred an einem Tag nicht von selbst: Läuft etwas schief, bleibt es klein

/** Darf Alfred überhaupt senden? Nur mit Kims Erlaubnis (GOOGLE_SENDEN) und dem Recht dazu in der Google-Anmeldung. */
export function sendenMoeglich(): boolean {
  if (env("GOOGLE_SENDEN") !== "an" || !gmailAn()) return false;
  try { return String(JSON.parse(readFileSync(tokenPfad(), "utf8")).scope ?? "").split(" ").includes(SENDEN_RECHT); } catch { return false; }
}

/** Stehen Lücken im Text, die Kim füllen muss („[Uhrzeit]“, „[Ja/Nein]“)? */
export const luecken = (text: string): boolean => /\[[^\]\n]{1,120}\]/.test(text);

export type Wahl = "selbst" | "fragen" | "entwurf";
/** Was mit einer fertigen Antwort geschieht. `entscheidet`: Der Text sagt etwas für Kim zu oder ab (die Vorarbeit lässt so
 * einen gar nicht erst durch, hier nur zur Sicherheit). */
export function wahl(w: { moeglich: boolean; bekannt: boolean; geld: boolean; entscheidet: boolean; passt?: boolean; verraet?: boolean; text: string; heuteSchon?: number }): Wahl {
  if (!w.moeglich || luecken(w.text)) return "entwurf";
  // `passt` false: Die Prüfung vor dem Senden sieht, dass die Antwort nicht genau zur Mail passt. Dann entscheidet Kim
  // `verraet`: Der Absender erführe etwas über Kim, das er nicht selbst geschrieben hat
  return w.bekannt && !w.geld && !w.entscheidet && w.passt !== false && !w.verraet && (w.heuteSchon ?? 0) < SELBST_JE_TAG ? "selbst" : "fragen";
}

/** Wie viele Antworten Alfred heute schon von selbst gesendet hat. */
export async function selbstHeute(tag: string): Promise<number> {
  const z = await merkerLesen<{ tag: string; n: number }>("selbst_gesendet");
  return z?.tag === tag ? z.n : 0;
}
export async function selbstGezaehlt(tag: string): Promise<void> {
  await merkerSetzen("selbst_gesendet", { tag, n: (await selbstHeute(tag)) + 1 });
}

// ── Die Mail selbst ──

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
/** Ein Kopf mit Umlauten nach RFC 2047, sonst wie er ist. */
const kopfWert = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const ohneZeilen = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** Die Antwort als Mail (RFC 2822), base64url für Googles „raw“. `vorher`: Message-ID der Mail, auf die geantwortet wird, und ihre
 * References, damit die Antwort bei jedem Mailprogramm in der Unterhaltung steht. */
export function rohMail(an: string, betreff: string, text: string, vorher: { messageId?: string; references?: string } = {}): string {
  const kette = [vorher.references, vorher.messageId].filter(Boolean).join(" ").trim();
  const koerper = b64(text.replace(/\r?\n/g, "\r\n")).replace(/.{76}/g, "$&\r\n");
  const zeilen = [
    `To: ${ohneZeilen(an)}`,
    `Subject: ${kopfWert(ohneZeilen(betreff))}`,
    ...(vorher.messageId ? [`In-Reply-To: ${ohneZeilen(vorher.messageId)}`] : []),
    ...(kette ? [`References: ${ohneZeilen(kette)}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    koerper,
  ];
  return Buffer.from(zeilen.join("\r\n"), "utf8").toString("base64url");
}

/** Message-ID und References aus dem Kopf einer Mail (RAW, Base64). */
export function kopfAngaben(raw: string): { messageId?: string; references?: string } {
  const text = Buffer.from(String(raw ?? "").slice(0, 96_000).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  const kopf = text.split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, " ");
  const feld = (n: string) => kopf.match(new RegExp(`^${n}:[ \\t]*(.*)$`, "im"))?.[1]?.trim() || undefined;
  return { messageId: feld("Message-ID"), references: feld("References") };
}

/** Eine Antwort senden, in der Unterhaltung der Mail `antwortAuf` (Googles Kennung). */
export async function antwortSenden(antwortAuf: string, an: string, betreff: string, text: string): Promise<void> {
  const mail = await aufrufen(SERVER, "get_message", { messageId: antwortAuf }) as GMail;
  const roh = await aufrufen(SERVER, "get_message", { messageId: antwortAuf, messageFormat: "RAW" }).catch(() => null) as { raw?: string } | null;
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { authorization: `Bearer ${await googleZugangAus(tokenPfad())}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: rohMail(an, betreff, text, roh?.raw ? kopfAngaben(roh.raw) : {}), ...(mail.threadId ? { threadId: mail.threadId } : {}) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`Senden: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
}

// ── Warten auf „Senden“ ──

export type Wartend = { an: string; betreff: string; text: string; antwortAuf: string; aufgabe: number; um: number };

/** Einen Text für „Senden“ in Telegram bereitlegen. Gibt die Kennung für die Tasten zurück. */
export async function bereitlegen(w: Omit<Wartend, "um">, jetzt = Date.now()): Promise<string> {
  const alle = (await merkerLesen<Record<string, Wartend>>("zu_senden")) ?? {};
  for (const [k, v] of Object.entries(alle)) if (jetzt - v.um > AUFHEBEN_TAGE * 86_400_000) delete alle[k];
  const id = `${w.aufgabe}-${(jetzt % 1_000_000).toString(36)}`;
  alle[id] = { ...w, um: jetzt };
  await merkerSetzen("zu_senden", alle);
  return id;
}

/** Die Tasten unter einem bereitgelegten Text: „senden“ oder „in Entwürfe“. Danach ist er weg (nichts wird zweimal gesendet). */
export async function wartendErledigen(id: string, was: "senden" | "entwurf"): Promise<string | null> {
  const alle = (await merkerLesen<Record<string, Wartend>>("zu_senden")) ?? {};
  const w = alle[id];
  if (!w) return null;
  delete alle[id];
  await merkerSetzen("zu_senden", alle);
  try {
    if (was === "senden") {
      if (!sendenMoeglich()) throw new Error(spr`Senden ist gerade nicht erlaubt.`);
      await antwortSenden(w.antwortAuf, w.an, w.betreff, w.text);
      log(`Abschicken: Antwort zu Aufgabe ${w.aufgabe} auf Knopfdruck gesendet`);
      return spr`Gesendet an ${w.an} 📤`;
    }
    await mailEntwurf(w.antwortAuf, w.an, w.betreff, w.text);
    return spr`Liegt in deinen Entwürfen ✏️`;
  } catch (e) {
    // Ging es schief, liegt der Text wieder bereit
    alle[id] = w;
    await merkerSetzen("zu_senden", alle);
    throw e;
  }
}
