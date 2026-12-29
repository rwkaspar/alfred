// Einrichtung: bei Microsoft anmelden (Outlook.com, Hotmail, Microsoft 365), eine Anmeldung für Mails und Kalender.
//
// Zwei Wege, beide ohne Passwort bei Alfred:
// - Mit einem Code: Alfred zeigt ihn, der Mensch gibt ihn auf Microsofts Seite ein, auf welchem Gerät er mag. Alfred fragt währenddessen nach,
//   ob es geklappt hat. Das ist der einfache Weg.
// - Mit der Adresszeile: Viele Firmen sperren den Weg mit dem Code. Dann meldet man sich über einen Link an und kopiert danach die Adresse,
//   wie bei der Google-Anmeldung. Der Link gehört zu demselben Versuch, es gilt, was zuerst fertig ist.
//
// Wer Alfred gegenüber Microsoft ist, sagt eine Anwendungs-ID. Sie ist kein Geheimnis. ALFREDS_APP ist die, die Alfred mitbringt. Ohne sie trägt
// man in der Einrichtung eine eigene ein (MICROSOFT_CLIENT_ID).
import { createHash, randomBytes } from "node:crypto";
import { db, env, envSetzen, heute, log, merkerLesen, merkerSetzen, spr } from "./grundlagen.ts";
import { einmal, konfig, teile } from "./mcp.ts";
import { Hinweis } from "./einrichten.ts";
import { anmeldungUngueltig, graphGrund, LOGIN, profil, rechteAus, tokenHolen, zugangMerken, zugangsdaten, zugangsdatenSetzen, type TokenAntwort } from "./microsoft.ts";
import { MICROSOFT } from "./gmail.ts";
import * as vorstellung from "./vorstellung.ts";

/** Alfreds eigene App-Anmeldung bei Microsoft (Entra, „Konten in jedem Verzeichnis und persönliche Konten“). Leer: noch keine. */
const ALFREDS_APP = "";
const app = () => env("MICROSOFT_CLIENT_ID").trim() || ALFREDS_APP;
/** Bei Microsoft als „http://localhost“ eingetragen, der Port zählt dort nicht. Unter diesem antwortet auf keinem Rechner etwas. */
const RUECKWEG = "http://localhost:8765";
const EWIG = "offline_access", ICH = "User.Read", MAIL = "Mail.Read", ENTWURF = "Mail.ReadWrite", KALENDER = "Calendars.Read";

type Wofuer = "mail" | "kalender";
type Versuch = {
  wofuer: Wofuer; client: string; scope: string; code: string; seite: string; bis: number; geraet: string; abstand: number;
  state: string; pruefer: string; link: string;
};
type Kalender = { id: string; name: string; haupt?: boolean };
let versuch: Versuch | null = null;
let fehler = "";

const moeglich = () => !!konfig().mcpServers[MICROSOFT];
const quelle = (art: "eingang" | "termine") => konfig().quellen.find((q) => q.server === MICROSOFT && q.art === art);

/** Was die Karten „Mail“ und „Kalender“ zeigen. */
export async function stand() {
  if (!moeglich()) return null;
  const z = zugangsdaten(), rechte = rechteAus(z?.scope);
  if (versuch && versuch.bis < Date.now()) { versuch = null; fehler = spr`Der Code ist abgelaufen. Hol dir einen neuen.`; }
  const gewaehlt = teile(env("MICROSOFT_KALENDER"));
  const maske = (a: string) => a.replace(/^(.).*(@.*)$/, "$1…$2");
  return {
    app: !!app(), eigene: !!env("MICROSOFT_CLIENT_ID"), angemeldet: !!z, konto: maske(z?.adresse ?? ""), ungueltig: !!z && anmeldungUngueltig(),
    mail: !!z && !!env("MICROSOFT_MAIL_BEREIT"), entwuerfe: rechte.includes(ENTWURF),
    kalender: z && rechte.includes(KALENDER) ? ((await merkerLesen<Kalender[]>("microsoft_kalender")) ?? []).map((k) => ({ id: k.id, name: k.haupt ? spr`Dein Hauptkalender` : k.name, an: gewaehlt.includes(k.id) })) : [],
    gewaehlt: gewaehlt.length,
    versuch: versuch ? { wofuer: versuch.wofuer, code: versuch.code, seite: versuch.seite, link: versuch.link, freigabe: freigabeLink(versuch) } : null,
    fehler,
  };
}

/** Der Link, mit dem die IT einer Firma Alfred für alle freigibt. */
const freigabeLink = (v: Versuch) => `${LOGIN().replace(/\/[^/]+\/oauth2\/v2\.0$/, "")}/organizations/v2.0/adminconsent?${new URLSearchParams({
  client_id: v.client, redirect_uri: "http://localhost", scope: v.scope.split(" ").filter((r) => r !== EWIG).map((r) => `https://graph.microsoft.com/${r}`).join(" ") })}`;

/** Was Microsoft an der App-Anmeldung auszusetzen hat, so gesagt, dass man es beheben kann. */
export function anmeldeFehler(a: TokenAntwort): string {
  const nr = a.error_codes?.[0] ?? Number(String(a.error_description ?? "").match(/AADSTS(\d+)/)?.[1] ?? 0);
  if (nr === 50059 || nr === 700016 || nr === 900971 || a.error === "unauthorized_client") return spr`Microsoft kennt diese Anwendungs-ID nicht oder lässt sie hier nicht zu. Steht bei der App unter „Unterstützte Kontotypen“ die Auswahl mit allen Verzeichnissen und persönlichen Konten?`;
  if (nr === 7000218 || a.error === "invalid_client") return spr`In deiner App-Anmeldung bei Microsoft ist „Öffentliche Clientflows zulassen“ noch aus. Du findest es dort unter „Authentifizierung“.`;
  if (nr === 65001 || nr === 90094 || nr === 90095 || a.error === "consent_required") return spr`Deine Firma lässt das nur zu, wenn ihre IT zustimmt. Schick ihr den Link zum Freigeben.`;
  if (a.error === "authorization_declined" || a.error === "access_denied") return spr`Die Anmeldung wurde abgebrochen. Versuch es noch einmal und stimm zu.`;
  if (a.error === "expired_token" || a.error === "bad_verification_code") return spr`Der Code ist abgelaufen. Hol dir einen neuen.`;
  if (nr === 53003 || nr === 50105) return spr`Deine Firma sperrt diese Anmeldung. Nimm den anderen Weg mit der Adresszeile, oder frag eure IT.`;
  return spr`Microsoft hat die Anmeldung nicht angenommen (${nr ? `AADSTS${nr}` : a.error ?? "?"}).`;
}

/** Eine eigene Anwendungs-ID merken, leer = wieder herausnehmen. */
export function appSetzen(b: { client_id?: unknown }) {
  const nr = String(b.client_id ?? "").trim().toLowerCase();
  if (nr && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(nr)) throw new Hinweis(spr`Das sieht nicht nach einer Anwendungs-ID aus. Sie hat die Form 1234abcd-12ab-34cd-56ef-1234567890ab.`);
  versuch = null; fehler = "";
  envSetzen({ MICROSOFT_CLIENT_ID: nr });
  return { gespeichert: true };
}

/** Eine Anmeldung beginnen. Gefragt wird nur, was gebraucht wird: für den Kalender nicht die Mails, Entwürfe nur mit Haken. */
export async function anmelden(b: { wofuer?: unknown; entwuerfe?: unknown }) {
  const client = app();
  if (!moeglich() || !client) throw new Hinweis(spr`Trag zuerst die Anwendungs-ID ein.`);
  const wofuer: Wofuer = b.wofuer === "kalender" ? "kalender" : "mail";
  // Was schon erlaubt ist, bleibt: Sonst nähme die Anmeldung für den Kalender der Karte „Mail“ ihr Recht weg
  const da = env("MICROSOFT_MAIL_BEREIT") ? rechteAus(zugangsdaten()?.scope) : [];
  const schreibt = wofuer === "mail" ? b.entwuerfe === true : da.includes(ENTWURF);
  const scope = [EWIG, ICH, ...(wofuer === "mail" || da.length ? [schreibt ? ENTWURF : MAIL] : []), KALENDER].join(" ");
  versuch = null; fehler = "";
  let a: TokenAntwort & { device_code?: string; user_code?: string; verification_uri?: string; interval?: number };
  try {
    a = await (await fetch(`${LOGIN()}/devicecode`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: client, scope }), signal: AbortSignal.timeout(20_000) })).json() as typeof a;
  } catch { throw new Hinweis(spr`Microsoft ist gerade nicht erreichbar. Versuch es gleich noch einmal.`); }
  if (!a.device_code || !a.user_code) throw new Hinweis(anmeldeFehler(a));
  const state = randomBytes(16).toString("hex"), pruefer = randomBytes(48).toString("base64url");
  const v: Versuch = { wofuer, client, scope, code: a.user_code, seite: a.verification_uri ?? "https://microsoft.com/devicelogin", bis: Date.now() + (a.expires_in ?? 900) * 1000,
    geraet: a.device_code, abstand: Math.max(1, a.interval ?? 5), state, pruefer,
    link: `${LOGIN()}/authorize?${new URLSearchParams({ client_id: client, response_type: "code", redirect_uri: RUECKWEG, response_mode: "query", scope, state, prompt: "select_account",
      code_challenge: createHash("sha256").update(pruefer).digest("base64url"), code_challenge_method: "S256" })}` };
  versuch = v;
  void nachfragen(v);
  return { code: v.code };
}

/** Microsoft fragen, ob der Code eingegeben ist, bis es klappt, abläuft oder ein neuer Versuch beginnt. */
async function nachfragen(v: Versuch) {
  while (versuch === v && Date.now() < v.bis) {
    await new Promise((r) => setTimeout(r, v.abstand * 1000));
    if (versuch !== v) return;
    let a: TokenAntwort;
    try { a = await tokenHolen({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: v.client, device_code: v.geraet }); }
    catch { continue; }   // gerade nicht erreichbar
    if (versuch !== v) return;
    if (a.error === "slow_down") { v.abstand += 5; continue; }
    if (a.error === "authorization_pending" || /^HTTP 5/.test(a.error ?? "")) continue;
    versuch = null;
    if (!a.access_token) { fehler = anmeldeFehler(a); log(`Einrichtung: Anmeldung bei Microsoft ging nicht (${a.error ?? "?"})`); return; }
    await abschliessen(v, a).catch((e) => { fehler = e instanceof Hinweis ? e.message : graphGrund(e); });
    return;
  }
}

/** Der andere Weg: die Adresse, auf der der Browser nach der Anmeldung stehen bleibt. */
export async function adresse(roh: unknown) {
  const v = versuch;
  if (!v) throw new Hinweis(spr`Die Anmeldung ist abgelaufen. Beginn sie noch einmal.`);
  let u: URL;
  try { u = new URL(String(roh ?? "").trim()); } catch { throw new Hinweis(spr`Die Adresse konnte ich nicht lesen. Kopier sie bitte ganz aus der Adresszeile.`); }
  if (u.searchParams.get("error")) throw new Hinweis(anmeldeFehler({ error: u.searchParams.get("error")!, error_description: u.searchParams.get("error_description") ?? "" }));
  if (u.searchParams.get("state") !== v.state) throw new Hinweis(spr`Diese Adresse gehört zu einem älteren Versuch. Klick den Link oben noch einmal an und kopier die neue Adresse.`);
  let a: TokenAntwort;
  try { a = await tokenHolen({ grant_type: "authorization_code", client_id: v.client, code: u.searchParams.get("code") ?? "", redirect_uri: RUECKWEG, code_verifier: v.pruefer, scope: v.scope }); }
  catch { throw new Hinweis(spr`Microsoft ist gerade nicht erreichbar. Versuch es gleich noch einmal.`); }
  if (a.error === "invalid_grant") throw new Hinweis(spr`Microsoft nimmt diesen Code nicht mehr an. Er gilt nur einmal und nur kurz. Klick den Link oben noch einmal an und kopier die neue Adresse.`);
  if (!a.access_token) throw new Hinweis(anmeldeFehler(a));
  if (versuch === v) versuch = null;
  await abschliessen(v, a);
  return { fertig: true };
}

/** Den Zugang speichern und gleich nachsehen, ob sich damit lesen lässt, was gelesen werden soll. */
async function abschliessen(v: Versuch, a: TokenAntwort) {
  if (!a.refresh_token) throw new Hinweis(spr`Microsoft hat keinen dauerhaften Zugang herausgegeben. Versuch es noch einmal und stimm allem zu.`);
  const vorher = zugangsdaten(), hatte = !!env("MICROSOFT_MAIL_BEREIT");
  zugangsdatenSetzen({ client_id: v.client, refresh_token: a.refresh_token, scope: [EWIG, ...rechteAus(a.scope || v.scope).filter((r) => r !== EWIG)].join(" ") });
  zugangMerken(a);
  try {
    const wer = await profil();
    const neuesKonto = !!vorher && vorher.adresse !== wer.adresse;
    zugangsdatenSetzen({ ...zugangsdaten()!, ...wer });
    zugangMerken(a);
    if (v.wofuer === "mail") {
      const q = quelle("eingang");
      if (!q) throw new Hinweis(spr`In alfred.json fehlt die Quelle für Outlook. Die Vorlage dafür steht in alfred.beispiel.json.`);
      await einmal(MICROSOFT, (ruf) => ruf(q.liste.tool, { since: heute(), pageSize: 1 }));
    }
    const liste = await kalenderHolen().catch((e) => { if (v.wofuer === "kalender") throw e; log("Einrichtung: Kalender bei Microsoft:", (e as Error).message); return null; });
    envSetzen({ ...(v.wofuer === "mail" ? { MICROSOFT_MAIL_BEREIT: "ja" } : {}), ...(neuesKonto && liste ? { MICROSOFT_KALENDER: "" } : {}) });
    // Ein anderes Postfach als bisher: die eigene Adresse neu nachsehen, und beim ersten Mal wieder so weit zurücklesen wie bei jedem neuen
    if (neuesKonto || (v.wofuer === "mail" && !hatte)) await db.query("DELETE FROM zustand WHERE schluessel IN ('eigene_adresse', 'erstlauf:mail')");
    log(`Einrichtung: bei Microsoft angemeldet (${v.wofuer}${liste ? `, ${liste.length} Kalender` : ""})`);
    void vorstellung.neuSuchen().catch((e) => log("Vorstellung nach der Anmeldung:", (e as Error).message));
  } catch (e) {
    zugangsdatenSetzen(vorher);
    throw e instanceof Hinweis ? e : new Hinweis(graphGrund(e));
  }
}

async function kalenderHolen(): Promise<Kalender[]> {
  const roh = (await einmal(MICROSOFT, (ruf) => ruf("list-calendars"))).calendars as { id: string; summary?: string; primary?: boolean }[];
  const liste = roh.filter((k) => k.id && !k.id.includes(",")).map((k) => ({ id: k.id, name: String(k.summary || k.id).slice(0, 80), ...(k.primary ? { haupt: true } : {}) }))
    .sort((a, b) => Number(!!b.haupt) - Number(!!a.haupt) || a.name.localeCompare(b.name, "de"));
  await merkerSetzen("microsoft_kalender", liste);
  return liste;
}
export async function kalenderNeu() {
  try { return { kalender: (await kalenderHolen()).length }; } catch (e) { throw new Hinweis(graphGrund(e)); }
}

/** Welche Kalender Alfred liest. Alle anderen sieht er nicht. */
export async function kalenderAuswahl(roh: unknown) {
  const q = quelle("termine");
  if (!q) throw new Hinweis(spr`In alfred.json fehlt die Quelle für Outlook. Die Vorlage dafür steht in alfred.beispiel.json.`);
  const ids = Array.isArray(roh) ? roh.map(String) : [];
  const gewaehlt = ((await merkerLesen<Kalender[]>("microsoft_kalender")) ?? []).filter((k) => ids.includes(k.id));
  try {
    const tag = heute();
    let termine = 0;
    await einmal(MICROSOFT, async (ruf) => {
      for (const k of gewaehlt) termine += (await ruf(q.liste.tool, { calendarId: k.id, timeMin: `${tag}T00:00:00`, timeMax: `${tag}T23:59:59` })).events.length;
    });
    envSetzen({ MICROSOFT_KALENDER: gewaehlt.map((k) => k.id).join(",") });
    log(`Einrichtung: ${gewaehlt.length} Kalender bei Microsoft freigegeben`);
    return { kalender: gewaehlt.length, heute: termine };
  } catch (e) { throw new Hinweis(graphGrund(e)); }
}

export function abbrechen() { versuch = null; fehler = ""; return { abgebrochen: true }; }

/** Den Zugang wegnehmen. Eingelesenes bleibt. */
export async function trennen() {
  versuch = null; fehler = "";
  zugangsdatenSetzen(null);
  envSetzen({ MICROSOFT_MAIL_BEREIT: "", MICROSOFT_KALENDER: "" });
  await db.query("DELETE FROM zustand WHERE schluessel IN ('microsoft_kalender','eigene_adresse')");
}
