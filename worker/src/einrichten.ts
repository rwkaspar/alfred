// Einrichtung: Nachrichten (Telegram), Mail und Kalender verbinden, dazu wahlweise Aufgabenliste (Google Tasks) und Dokumente (Paperless).
// Jeder Zugang wird geprüft, bevor er bleibt.
// Gespeichert wird in ~/.config/alfred/env. Die Seite bekommt nie einen gespeicherten Zugang zurück, nur ob er da ist.
// Welche Anbieter es zur Auswahl gibt, steht in seite/anbieter.json.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { TZ, assistentName, db, env, envSetzen, FIGUREN, datumKurz, englisch, gebiet, heute, lauf, log, merkerLesen, merkerSetzen, NAME_MUSTER, plusTage, speicherbar, spr, zeitzoneGueltig } from "./grundlagen.ts";
import { einmal, einsetzen, amPfad, googleZugangVergessen, konfig, quelleBereit, teile, type Quelle } from "./mcp.ts";
import { api, chatId, h, senden, telegramBereit } from "./telegram.ts";
import { botLaufen, botNeuZaehlen, HILFE } from "./bot.ts";
import { morgenText, planRechnen, tasten } from "./tagesplan.ts";
import { spiegelBereit, spiegelnBald, spiegelRaeumen } from "./spiegel.ts";
import * as dauerauftrag from "./dauerauftrag.ts";
import * as gedaechtnis from "./gedaechtnis.ts";
import { sendenMoeglich } from "./abschicken.ts";
import { gmailAn, gmailEntwuerfe, microsoftAn, MICROSOFT, SERVER as GMAIL } from "./gmail.ts";
import * as microsoft from "./microsoftanmeldung.ts";
import { haushaltAn, haushaltLauf, montag, pflichten, TABELLEN_RECHT, tabellenId, tabellenRecht, tabelleLesen, welcheWoche } from "./haushalt.ts";
import * as vorstellung from "./vorstellung.ts";

/** Ein Fehler, dessen Text die Seite so anzeigen darf. */
export class Hinweis extends Error {}
/** So heißt die Liste, die Alfred in der Aufgaben-App selbst führt. */
const EIGENE_LISTE = "Alfred";

type Bot = { username: string; name: string };
type Kandidat = { chat_id: string; name: string; zeit: string };
// pruefstelle: der Name, unter dem der Anbieter seine Absenderprüfung (Authentication-Results) in die Mails schreibt. Nur dann
// zählt das Ergebnis der Prüfung, sonst könnte es der Absender selbst hineingeschrieben haben.
/** `muster`: So sieht ein App-Passwort des Anbieters aus. Passt die Eingabe nicht, war es wohl das normale Passwort: Dann fragt Alfred
 * den Server gar nicht erst damit und speichert es nicht. */
type MailAnbieter = { id: string; name: string; server: string; ordner?: "alle"; leerzeichen_raus?: boolean; abgelehnt?: string; pruefstelle?: string; muster?: string };
type KalenderAnbieter = { id: string; name: string; art: "google" | "caldav"; url?: string; abgelehnt?: string };
type CaldavKalender = { id: string; name: string };
type Aufgabenliste = { id: string; name: string };
/** Ein Kalender aus Kims eigenem Google-Konto (über dieselbe Anmeldung wie die Aufgaben). */
type KontoKalender = { id: string; name: string; haupt?: boolean };

let anbieterListe: { mail: MailAnbieter[]; kalender: KalenderAnbieter[] } | null = null;
const anbieterDatei = (name: string): { mail: MailAnbieter[]; kalender: KalenderAnbieter[] } => {
  const roh = JSON.parse(readFileSync(new URL(`../seite/${name}.json`, import.meta.url), "utf8"));
  return { mail: roh.mail ?? [], kalender: roh.kalender ?? [] };
};
/** Die Anbieter aus seite/anbieter.json (auf Englisch anbieter.en.json, mit denen, die es dort gibt). Die Seite zeigt daraus Auswahl, Schritte und Felder. */
export const anbieter = () => (anbieterListe ??= anbieterDatei(englisch() ? "anbieter.en" : "anbieter"));
/** Wie ein Postfach heißt und was bei ihm besonders ist, gilt in jeder Sprache: Wer GMX verbunden hat und auf Englisch umstellt, hat weiter GMX. */
const jederMailAnbieter = (passt: (a: MailAnbieter) => boolean) => anbieter().mail.find(passt) ?? anbieterDatei(englisch() ? "anbieter" : "anbieter.en").mail.find(passt);

const maske = (wert: string) => (wert.includes("@") ? wert.replace(/^(.{2})[^@]*/, "$1…") : wert.slice(0, 4) + "…");
/** Kalender-IDs von Google: Die langen, zufälligen behalten ihren Anfang, damit man sie auseinanderhalten kann. */
const maskeKalender = (id: string) => (/@group\./.test(id) ? id.replace(/^(.{6})[^@]*/, "$1…") : maske(id));
const kurz = (e: unknown) => (e as Error).message.replace(/\s+/g, " ").slice(0, 220);
// „Application-specific password required“: Gmail mit dem normalen Google-Passwort statt dem App-Passwort
const abgelehnt = (text: string) => /invalid credentials|authenticationfailed|authentication failed|login failed|unauthori[sz]ed|application-specific password|\b401\b/i.test(text);
const nichtErreichbar = (text: string) => /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|timed? ?out|getaddrinfo|fetch failed|certificate/i.test(text);
/** Die Quelle, die die Einrichtung mit Zugängen versorgt. Steht ein Name zweimal da (Mails über IMAP oder über die Google-Anmeldung),
 * ist es die mit der Liste nach Ordnern (IMAP): Den Weg über Google richtet die Karte „Aufgabenliste“ ein. */
const quelle = (name: string): Quelle => {
  const alle = konfig().quellen.filter((x) => x.name === name);
  const q = alle.find((x) => x.server !== GMAIL && x.server !== MICROSOFT) ?? alle[0];
  if (!q) throw new Hinweis(spr`In alfred.json fehlt die Quelle „${name}“. Die Vorlage dafür steht in alfred.beispiel.json.`);
  return q;
};

function dienstkonto(): string {
  try { return JSON.parse(readFileSync(env("GOOGLE_DIENSTKONTO", "/run/geheim/google.json"), "utf8")).client_email ?? ""; }
  catch { return ""; }
}

/** Die letzten Läufe in einfachen Worten. Läufe, bei denen nichts zu tun war, bleiben weg. */
async function laeufe() {
  const r = (await db.query(
    `SELECT art, to_char(beginn AT TIME ZONE '${TZ}', 'HH24:MI') AS zeit, to_char(beginn AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS tag,
            (beginn AT TIME ZONE '${TZ}')::date = (now() AT TIME ZONE '${TZ}')::date AS heute,
            ende IS NULL AND beginn > now() - interval '45 minutes' AS laeuft, ende IS NULL AS offen, ok, zahlen, fehler
     FROM lauf ORDER BY id DESC LIMIT 40`)).rows;
  const etwasGetan = (l: any) => l.laeuft || l.ok === false ||
    (l.ok && (l.art.startsWith("quelle:") ? (l.zahlen?.neu ?? 0) + (l.zahlen?.ausgefiltert ?? 0) > 0 : l.art === "auswerten" ? (l.zahlen?.ausgewertet ?? 0) > 0
      : l.art === "gedaechtnis" ? (l.zahlen?.neu ?? 0) + (l.zahlen?.berichtigt ?? 0) + (l.zahlen?.vergessen ?? 0) > 0 : true));
  return r.filter(etwasGetan).slice(0, 6).map((l) => {
    const z = l.zahlen ?? {};
    l.um = l.heute ? l.zeit : `${datumKurz(l.tag)} ${l.zeit}`;
    const was = l.art.startsWith("quelle:") ? spr`${l.art.slice(7)} einlesen` : ({ auswerten: spr`einsortieren`, tagesplan: spr`Morgennachricht`, rueckblick: spr`Rückblick`, gedaechtnis: spr`Gedächtnis` } as Record<string, string>)[l.art] ?? l.art;
    const ergebnis = l.laeuft ? spr`läuft gerade`
      : l.ok === false ? spr`ging nicht: ${String(l.fehler ?? "").slice(0, 120)}`
      : l.art.startsWith("quelle:") ? spr`${z.gefunden ?? 0} gefunden, ${z.neu ?? 0} neu${z.fehler ? spr`, ${z.fehler} nicht gelesen (${String(z.erster_fehler ?? spr`Grund unbekannt`).slice(0, 80)})` : ""}`
      : l.art === "auswerten" ? spr`${z.ausgewertet ?? 0} einsortiert, ${z.aufgaben ?? 0} Aufgaben`
      : l.art === "gedaechtnis" ? [z.neu ? spr`${z.neu} neu gemerkt` : "", z.berichtigt ? spr`${z.berichtigt} berichtigt` : "", z.vergessen ? spr`${z.vergessen} vergessen` : ""].filter(Boolean).join(", ")
      : spr`erledigt`;
    return { um: l.um, was, ergebnis, ok: l.ok !== false };
  });
}

export async function stand() {
  const zahl = async (sql: string) => Number((await db.query(sql)).rows[0].n);
  // Eine Quelle kann zweimal stehen (Mails über IMAP oder über Google): bereit, wenn einer der Wege bereit ist
  const bereit = (name: string) => konfig().quellen.some((x) => x.name === name && quelleBereit(x));
  const ueberGoogle = gmailAn();
  const telegramDa = telegramBereit() && !!chatId();
  const mailDa = bereit("mail"), ueberMicrosoft = microsoftAn();
  const kandidat = telegramBereit() && !chatId() ? await merkerLesen<Kandidat>("telegram_kandidat") : null;
  const mailAnbieter = jederMailAnbieter((a) => a.id === env("MAIL_ANBIETER"));

  const google = bereit("kalender") ? teile(env("GOOGLE_KALENDER")) : [];
  const caldavDa = !!env("CALDAV_URL") && !!env("CALDAV_USER") && !!env("CALDAV_PASSWORT");
  const gewaehlt = teile(env("CALDAV_KALENDER"));
  const caldavKalender = caldavDa ? (await merkerLesen<CaldavKalender[]>("caldav_kalender")) ?? [] : [];
  const caldavAnbieter = anbieter().kalender.find((a) => a.id === env("CALDAV_ANBIETER"));
  const kalenderDa = google.length > 0 || ["kalender-caldav", "kalender-konto", "kalender-microsoft"].some(bereit);
  const rechner = (url: string) => { try { return new URL(url).host; } catch { return spr`Kalender`; } };
  return {
    name: assistentName(), landessprache: landessprache(),
    telegram: {
      da: telegramDa, token: telegramBereit(), bot: telegramBereit() ? await merkerLesen<Bot>("telegram_bot") : null,
      kandidat: kandidat ? { name: kandidat.name } : null,
    },
    mail: {
      da: mailDa, google: ueberGoogle, entwuerfe: ueberGoogle && gmailEntwuerfe(), senden: ueberGoogle && sendenMoeglich(),
      anbieter: mailDa ? (ueberGoogle ? spr`Gmail über deine Google-Anmeldung` : ueberMicrosoft ? "Outlook" : mailAnbieter?.server ? mailAnbieter.name : env("MAIL_SERVER")) : "",
      microsoft: ueberMicrosoft,
      adresse: mailDa && !ueberGoogle && !ueberMicrosoft ? maske(env("MAIL_USER")) : "", ordner: mailDa && !ueberGoogle && !ueberMicrosoft ? env("MAIL_ORDNER") : "", eingelesen: await zahl("SELECT count(*) AS n FROM eintrag WHERE quelle = 'mail'"),
    },
    kalender: {
      da: kalenderDa,
      dienstkonto: dienstkonto(),
      konto: await kontoKalenderStand(google),
      google: google.map(maskeKalender),
      // Angemeldet heißt noch nicht gelesen: Erst die Auswahl sagt, welche Kalender Alfred lesen darf
      caldav: caldavDa ? {
        anbieter: caldavAnbieter?.url ? caldavAnbieter.name : rechner(env("CALDAV_URL")), nutzer: maske(env("CALDAV_USER")),
        kalender: caldavKalender.map((k) => ({ id: k.id, name: k.name, an: gewaehlt.includes(k.id) })),
      } : null,
    },
    microsoft: await microsoft.stand(),
    wir: await vorstellung.stand().catch((e) => { log("Vorstellung zeigen:", (e as Error).message); return null; }),
    aufgaben: await aufgabenStand(),
    haushalt: await haushaltStand(),
    paperless: {
      da: bereit("paperless"), moeglich: !!konfig().quellen.find((x) => x.name === "paperless"),
      adresse: env("PAPERLESS_TOKEN") ? rechner(env("PAPERLESS_URL")) : "", vorschlag: env("PAPERLESS_URL"),
      eingelesen: await zahl("SELECT count(*) AS n FROM eintrag WHERE quelle = 'paperless'"),
    },
    zeiten: konfig().zeiten,
    offen: await zahl("SELECT count(*) AS n FROM aufgabe WHERE stand = 'offen'"),
    laeufe: await laeufe(),
    gedaechtnis: await gedaechtnis.liste().then((g) => ({ da: g.anzahl > 0, ...g }))
      .catch((e) => { log("Gedächtnis zeigen:", (e as Error).message); return { da: false, an: false, anzahl: 0, offen: 0, wissen: [] }; }),
    // Was Alfred von selbst tut (dauerauftrag.ts)
    auftraege: await dauerauftrag.liste().catch((e) => { log("Daueraufträge zeigen:", (e as Error).message); return []; }),
    fertig: telegramDa && mailDa && kalenderDa,
    geraete: geraete(),
  };
}

// ── Welche Geräte es gibt ────────────────────────────────── Die Einrichtung fragt, ob es ein Brett an der Wand und ein
// Sprachgerät gibt. Die Seite zeigt danach nur, was es gibt. Gespeichert in ALFRED_GERAETE: "brett", "sprachgeraet", beide mit Komma,
// "keine". Leer: noch nicht gefragt, dann steht alles da.
export const GERAETE = ["brett", "sprachgeraet"] as const;
export function geraete() {
  const roh = env("ALFRED_GERAETE").trim().toLowerCase();
  const da = new Set(roh.split(",").map((x) => x.trim()));
  return { gefragt: roh !== "", da: roh !== "", brett: !roh || da.has("brett"), sprachgeraet: !roh || da.has("sprachgeraet") };
}
export function geraeteSetzen(b: { brett?: unknown; sprachgeraet?: unknown }) {
  const wahl = GERAETE.filter((g) => b[g] === true);
  envSetzen({ ALFRED_GERAETE: wahl.length ? wahl.join(",") : "keine" });
  log(`Einrichtung: Geräte ${wahl.length ? wahl.join(", ") : "keine"}`);
  return geraete();
}

// ── Telegram ────────────────────────────────────────────────────────────────

/** Schritt 1: Token prüfen (Telegram nennt den Bot) und speichern. Danach hört der Bot zu. */
export async function telegramToken(roh: unknown) {
  const token = String(roh ?? "").trim();
  if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Hinweis(spr`Das sieht nicht nach einem Bot-Token aus. Er hat die Form 123456789:AAH… und kommt von @BotFather.`);
  let bot: { username: string; first_name: string };
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(15_000) });
    const a = (await r.json()) as { ok: boolean; result: typeof bot };
    if (!a.ok) throw new Hinweis(spr`Telegram kennt diesen Token nicht. Kopier ihn bitte noch einmal ganz aus der Nachricht von @BotFather.`);
    bot = a.result;
  } catch (e) {
    if (e instanceof Hinweis) throw e;
    throw new Hinweis(spr`Telegram ist gerade nicht erreichbar. Versuch es gleich noch einmal.`);
  }
  envSetzen({ TELEGRAM_TOKEN: token, TELEGRAM_CHAT_ID: "" });
  await botNeuZaehlen();
  await merkerSetzen("telegram_bot", { username: bot.username, name: bot.first_name });
  void botLaufen();
  log(`Einrichtung: Telegram-Bot @${bot.username} hinterlegt`);
  return { bot: { username: bot.username, name: bot.first_name } };
}

/** Schritt 2: Wer dem Bot zuerst geschrieben hat, wird nach Bestätigung auf der Seite Alfreds Gegenüber. */
export async function telegramBestaetigen(ja: unknown) {
  const kandidat = await merkerLesen<Kandidat>("telegram_kandidat");
  if (!kandidat) throw new Hinweis(spr`Es hat noch niemand dem Bot geschrieben.`);
  await db.query("DELETE FROM zustand WHERE schluessel = 'telegram_kandidat'");
  if (ja !== true) return { verbunden: false };
  envSetzen({ TELEGRAM_CHAT_ID: kandidat.chat_id });
  await senden(`<b>Verbunden.</b> ${h(HILFE)}`).catch((e) => log("Begrüßung:", kurz(e)));
  log("Einrichtung: Telegram-Chat bestätigt");
  return { verbunden: true };
}

/** Wie der Assistent heißt. Der Bot in Telegram bekommt den Namen gleich mit, damit niemand ihn dort nachziehen muss. */
export async function nameSetzen(roh: unknown) {
  const name = String(roh ?? "").replace(/\s+/g, " ").trim() || "Alfred";
  if (!NAME_MUSTER.test(name)) throw new Hinweis(spr`Ein Name aus Buchstaben, höchstens 24 Zeichen.`);
  const vorher = assistentName();
  envSetzen({ ALFRED_NAME: name === "Alfred" ? "" : name });
  let bot = "";
  if (name !== vorher && telegramBereit()) {
    try { await api("setMyName", { name }); bot = spr` Der Bot in Telegram heißt jetzt auch so.`; }
    catch (e) { log("Name für den Bot:", (e as Error).message); bot = spr` Den Namen des Bots in Telegram konnte ich gerade nicht ändern, ich versuche es beim nächsten Speichern wieder.`; }
  }
  log(`Einrichtung: Name ${name === vorher ? "unverändert" : "geändert"}`);
  return { name, text: spr`Ab jetzt heiße ich ${name}.${bot}` };
}

/** Wie die Figur aussieht. Brett und Chat laden sich danach von selbst neu. */
export async function figurSetzen(roh: unknown) {
  const figur = String(roh ?? "").trim().toLowerCase();
  if (!(FIGUREN as readonly string[]).includes(figur)) throw new Hinweis(spr`Diese Figur kenne ich nicht.`);
  envSetzen({ ALFRED_FIGUR: figur === "herr" ? "" : figur });
  log(`Einrichtung: Figur ${figur}`);
  return { figur };
}

/** Sprache und Zeitzone, wie sie gelten, und ob sie jemand gewählt hat (sonst nimmt die Seite beim ersten Öffnen die des Browsers). */
export const landessprache = () => ({
  sprache: gebiet() === "de-DE" ? "de" : gebiet(), zeitzone: TZ,
  spracheGewaehlt: /^(de|en-GB|en-US)$/.test(env("ALFRED_SPRACHE").trim()), zeitzoneGewaehlt: !!env("ALFRED_ZEITZONE").trim(),
});
/** Setzt Sprache und Zeitzone. Seiten, feste Sätze und Datenbankabfragen lesen beides beim Start, deshalb startet Alfred kurz neu. */
export function landesspracheSetzen(b: { sprache?: unknown; zeitzone?: unknown }, neustart: () => void = () => setTimeout(() => process.exit(0), 1000)) {
  const vorher = landessprache();
  const sprache = b.sprache === undefined ? vorher.sprache : String(b.sprache), zeitzone = b.zeitzone === undefined ? vorher.zeitzone : String(b.zeitzone);
  if (!["de", "en-GB", "en-US"].includes(sprache)) throw new Hinweis(spr`Diese Sprache kann ich noch nicht.`);
  if (!zeitzoneGueltig(zeitzone)) throw new Hinweis(spr`Diese Zeitzone kenne ich nicht.`);
  envSetzen({ ALFRED_SPRACHE: sprache, ALFRED_ZEITZONE: zeitzone });
  const neu = sprache !== vorher.sprache || zeitzone !== vorher.zeitzone;
  log(`Einrichtung: Sprache ${sprache}, Zeitzone ${zeitzone}${neu ? ", Neustart" : ""}`);
  if (neu) neustart();
  return { neu };
}

/** Schickt die Morgennachricht, wie sie jetzt aussähe. Der Plan des Tages bleibt unberührt. */
export async function telegramProbe() {
  if (!telegramBereit() || !chatId()) throw new Hinweis(spr`Telegram ist noch nicht verbunden.`);
  const tag = heute();
  const { dinge, termine, sonst } = await planRechnen(tag);
  await senden(spr`<i>Probe von der Einrichtungsseite. So sähe deine Morgennachricht jetzt aus:</i>\n\n` + morgenText(tag, termine, dinge, sonst), tasten(dinge, tag));
  return { gesendet: true };
}

// ── Mail ────────────────────────────────────────────────────────────────────

/** Postfach speichern, anmelden und den Ordner finden, den Alfred liest. Klappt es nicht, bleibt alles beim Alten. */
export async function mail(roh: Record<string, unknown>) {
  const gewaehlt = anbieter().mail.find((a) => a.id === String(roh.anbieter ?? ""));
  if (!gewaehlt) throw new Hinweis(spr`Diesen Anbieter kenne ich nicht.`);
  const server = (gewaehlt.server || String(roh.server ?? "")).trim().toLowerCase();
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(server)) throw new Hinweis(spr`Der IMAP-Server sieht nicht richtig aus. Er heißt zum Beispiel imap.anbieter.de.`);
  // Wer bei „Anderes Postfach“ den Server eines bekannten Anbieters einträgt, bekommt dessen Besonderheiten
  const a = jederMailAnbieter((x) => x.server === server) ?? gewaehlt;
  const adresse = String(roh.adresse ?? "").trim();
  if (!/^[A-Za-z0-9._%+-]+(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})?$/.test(adresse) || (!!gewaehlt.server && !adresse.includes("@"))) throw new Hinweis(spr`Die Mail-Adresse sieht nicht richtig aus.`);
  const passwort = a.leerzeichen_raus ? String(roh.passwort ?? "").replace(/\s+/g, "") : String(roh.passwort ?? "").trim();
  if (passwort.length < 4) throw new Hinweis(spr`Das Passwort fehlt oder ist zu kurz.`);
  if (a.muster && !new RegExp(a.muster).test(passwort)) throw new Hinweis(a.abgelehnt ?? spr`Das sieht nicht nach einem App-Passwort aus.`);
  if (!speicherbar(passwort)) throw new Hinweis(spr`Ein Passwort mit einfachem Anführungszeichen (') kann Alfred nicht speichern. Leg bei deinem Anbieter ein App-Passwort an.`);
  const q = quelle("mail");

  const namen = ["MAIL_ANBIETER", "MAIL_SERVER", "MAIL_USER", "MAIL_PASSWORT", "MAIL_ORDNER", "MAIL_PRUEFSTELLE"];
  const vorher = Object.fromEntries(namen.map((n) => [n, env(n)]));
  envSetzen({ MAIL_ANBIETER: a.id, MAIL_SERVER: server, MAIL_USER: adresse, MAIL_PASSWORT: passwort, MAIL_PRUEFSTELLE: a.pruefstelle ?? "" });
  try {
    const ordner = await einmal(q.server, async (aufruf) => {
      let alle: string[] = [];
      try {
        const liste = (await aufruf("list_mailboxes")).mailboxes as { path?: string; specialUse?: string | null }[] | undefined;
        alle = (liste ?? []).filter((m) => /all/i.test(String(m.specialUse ?? "")) || /(Alle Nachrichten|All Mail)$/.test(String(m.path ?? ""))).map((m) => String(m.path));
      } catch (e) {
        const text = (e as Error).message;
        if (abgelehnt(text)) throw new Hinweis(spr`${a.server ? a.name : server} hat die Anmeldung abgelehnt. Stimmen Adresse und Passwort? ${a.abgelehnt ?? ""}`.trim());
        if (nichtErreichbar(text)) throw new Hinweis(spr`Den Server ${server} erreiche ich nicht. Stimmt der Name?`);
        throw new Hinweis(spr`Die Anmeldung hat nicht geklappt. (${kurz(e)})`);
      }
      // Der erste Ordner, der sich lesen lässt, gilt. Nur wo es einen Ordner mit allen Mails gibt und die Quelle Gesendetes auslässt, nimmt Alfred den.
      const moeglich = a.ordner === "alle" ? [...alle, vorher.MAIL_SERVER === server ? vorher.MAIL_ORDNER : "", "[Gmail]/Alle Nachrichten", "[Gmail]/All Mail"] : ["INBOX"];
      for (const o of [...new Set(moeglich)].filter(Boolean)) {
        try { await aufruf("list_messages", { mailbox: o, limit: 1 }); return o; } catch { /* nächster */ }
      }
      throw new Hinweis(a.ordner === "alle" ? spr`Angemeldet, aber ich finde den Ordner mit allen Mails nicht. Ist in Gmail „Alle Nachrichten“ für IMAP sichtbar?`
        : spr`Angemeldet, aber den Posteingang kann ich nicht lesen.`);
    });
    envSetzen({ MAIL_ORDNER: ordner });
    log(`Einrichtung: Mail verbunden (${a.id})`);
    return { ordner, tage: q.erstlauf_tage ?? 30 };
  } catch (e) {
    envSetzen(vorher);
    if (e instanceof Hinweis) throw e;
    const text = (e as Error).message;
    if (abgelehnt(text)) throw new Hinweis(spr`${a.server ? a.name : server} hat die Anmeldung abgelehnt. Stimmen Adresse und Passwort? ${a.abgelehnt ?? ""}`.trim());
    if (nichtErreichbar(text)) throw new Hinweis(spr`Den Server ${server} erreiche ich nicht. Stimmt der Name?`);
    throw new Hinweis(spr`Der Mail-Zugang lässt sich gerade nicht prüfen. (${kurz(e)})`);
  }
}

// ── Kalender: Google ────────────────────────────────────────────────────────

/** Einen Google-Kalender dazunehmen: Alfred fragt die Termine von heute ab. Nur was sich lesen lässt, kommt in die Liste. */
export async function kalenderGoogle(roh: unknown) {
  const id = String(roh ?? "").trim();
  if (!/^[A-Za-z0-9._%+@#-]+$/.test(id)) throw new Hinweis(spr`Die Kalender-ID sieht nicht richtig aus. Beim Hauptkalender ist es deine Gmail-Adresse. Sonst steht sie in den Einstellungen des Kalenders unter „Kalender integrieren“.`);
  const q = quelle("kalender");
  const bisher = teile(env("GOOGLE_KALENDER"));
  if (bisher.includes(id)) throw new Hinweis(spr`Diesen Kalender liest Alfred schon.`);
  if (bisher.length >= 20) throw new Hinweis(spr`Mehr als 20 Kalender nimmt Alfred nicht.`);
  try {
    const tag = heute();
    const antwort = await einmal(q.server, (aufruf) =>
      aufruf(q.liste.tool, einsetzen(q.liste.args ?? {}, { heute: tag, von: `${tag}T00:00:00`, bis: `${tag}T23:59:59`, je: id })));
    const termine = q.liste.eintraege ? amPfad(antwort, q.liste.eintraege) : antwort;
    if (!Array.isArray(termine)) throw new Error(JSON.stringify(antwort).slice(0, 200));
    envSetzen({ GOOGLE_KALENDER: [...bisher, id].join(",") });
    log("Einrichtung: Google-Kalender dazugenommen");
    return { heute: termine.length, anzahl: bisher.length + 1 };
  } catch (e) {
    const text = (e as Error).message;
    // Google nennt die Adresse, unter der sich die Kalender-Schnittstelle für das Projekt des Dienstkontos einschalten lässt
    const aus = text.match(/has not been used in project (\d+)|is disabled/i);
    if (aus) {
      const link = text.match(/https:\/\/console\.[a-z.]*google\.com\/[^\s"']+/)?.[0]?.replace(/[.,)]+$/, "")
        ?? "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com";
      throw new Hinweis(spr`Im Google-Projekt des Dienstkontos ist die Kalender-Schnittstelle noch ausgeschaltet. Schalte sie einmal ein: ${link} Danach hier noch einmal prüfen.`);
    }
    if (/not found|404/i.test(text))
      throw new Hinweis(spr`Diesen Kalender sehe ich nicht. Ist er für ${dienstkonto() || spr`das Dienstkonto`} freigegeben, und stimmt die Kalender-ID?`);
    throw new Hinweis(spr`Den Kalender kann ich nicht lesen. Ist er für ${dienstkonto() || spr`das Dienstkonto`} freigegeben? (${kurz(e)})`);
  }
}

/** Einen Google-Kalender wieder aus der Liste nehmen (Stelle in der Liste, wie die Seite sie zeigt). */
export async function kalenderGoogleWeg(roh: unknown) {
  const bisher = teile(env("GOOGLE_KALENDER"));
  const nr = Number(roh);
  if (!Number.isInteger(nr) || nr < 0 || nr >= bisher.length) throw new Hinweis(spr`Diesen Kalender gibt es nicht in der Liste.`);
  envSetzen({ GOOGLE_KALENDER: bisher.filter((_, i) => i !== nr).join(",") });
  return { anzahl: bisher.length - 1 };
}

// ── Kalender: CalDAV (iCloud, Nextcloud und andere) ─────────────────────────

const CALDAV = ["CALDAV_ANBIETER", "CALDAV_URL", "CALDAV_USER", "CALDAV_PASSWORT", "CALDAV_KALENDER"];

/** Alle Kalender des Kontos, unabhängig von der Auswahl. */
async function caldavListe(q: Quelle): Promise<CaldavKalender[]> {
  const antwort = await einmal(q.server, (aufruf) => aufruf("list_calendars"), { CALDAV_CALENDARS: "" });
  return ((antwort.calendars ?? []) as { id?: string; name?: string; components?: string[] }[])
    .filter((k) => k.id && (k.components ?? ["VEVENT"]).includes("VEVENT") && !String(k.id).includes(","))
    .map((k) => ({ id: String(k.id), name: String(k.name || k.id).slice(0, 80) }));
}

/** Schritt 1: anmelden und die Kalender des Kontos holen. Gelesen wird noch nichts, erst die Auswahl schaltet Kalender frei. */
export async function caldav(roh: Record<string, unknown>) {
  const a = anbieter().kalender.find((k) => k.art === "caldav" && k.id === String(roh.anbieter ?? ""));
  if (!a) throw new Hinweis(spr`Diesen Anbieter kenne ich nicht.`);
  const url = (a.url || String(roh.url ?? "")).trim();
  if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[^\s'"]*)?$/.test(url)) throw new Hinweis(spr`Die Adresse sieht nicht richtig aus. Sie beginnt mit https://`);
  if (url.startsWith("http://") && !env("CALDAV_OHNE_TLS"))
    throw new Hinweis(spr`Diese Adresse ist unverschlüsselt (http). Nimm die Adresse mit https. Nur für einen Server im eigenen Heimnetz: CALDAV_OHNE_TLS=true in ~/.config/alfred/env eintragen.`);
  const nutzer = String(roh.nutzer ?? "").trim();
  const passwort = String(roh.passwort ?? "").trim();
  if (!nutzer || /\s/.test(nutzer) || !speicherbar(nutzer)) throw new Hinweis(spr`Der Benutzername fehlt oder sieht nicht richtig aus.`);
  if (passwort.length < 4) throw new Hinweis(spr`Das Passwort fehlt oder ist zu kurz.`);
  if (!speicherbar(passwort)) throw new Hinweis(spr`Ein Passwort mit einfachem Anführungszeichen (') kann Alfred nicht speichern. Leg bei deinem Anbieter ein App-Passwort an.`);
  const q = quelle("kalender-caldav");

  const vorher = Object.fromEntries(CALDAV.map((n) => [n, env(n)]));
  envSetzen({ CALDAV_ANBIETER: a.id, CALDAV_URL: url, CALDAV_USER: nutzer, CALDAV_PASSWORT: passwort, CALDAV_KALENDER: "" });
  try {
    const kalender = await caldavListe(q);
    if (!kalender.length) throw new Hinweis(spr`Angemeldet, aber in diesem Konto finde ich keinen Kalender.`);
    await merkerSetzen("caldav_kalender", kalender);
    log(`Einrichtung: Kalender-Konto angemeldet (${a.id}), ${kalender.length} Kalender gefunden`);
    return { kalender: kalender.length };
  } catch (e) {
    envSetzen(vorher);
    if (e instanceof Hinweis) throw e;
    const text = (e as Error).message;
    if (abgelehnt(text)) throw new Hinweis(spr`${a.url ? a.name : "Der Server"} hat die Anmeldung abgelehnt. Stimmen Benutzername und Passwort? ${a.abgelehnt ?? ""}`.trim());
    if (nichtErreichbar(text)) throw new Hinweis(spr`Diese Adresse erreiche ich nicht. Stimmt sie?`);
    throw new Hinweis(spr`Die Anmeldung hat nicht geklappt. (${kurz(e)})`);
  }
}

/** Schritt 2: festlegen, welche Kalender Alfred lesen darf. Alle anderen bleiben für ihn unsichtbar. */
export async function caldavAuswahl(roh: unknown) {
  const q = quelle("kalender-caldav");
  const bekannt = (await merkerLesen<CaldavKalender[]>("caldav_kalender")) ?? [];
  const ids = Array.isArray(roh) ? roh.map(String) : [];
  const gewaehlt = bekannt.filter((k) => ids.includes(k.id));
  if (!gewaehlt.length) throw new Hinweis(spr`Wähl mindestens einen Kalender aus. Wenn Alfred keinen lesen soll, trenn das Konto.`);
  const vorher = { CALDAV_KALENDER: env("CALDAV_KALENDER") };
  envSetzen({ CALDAV_KALENDER: gewaehlt.map((k) => k.id).join(",") });
  try {
    const tag = heute();
    const antwort = await einmal(q.server, (aufruf) =>
      aufruf(q.liste.tool, einsetzen(q.liste.args ?? {}, { heute: tag, von: `${tag}T00:00:00`, bis: `${tag}T23:59:59` })));
    const termine = q.liste.eintraege ? amPfad(antwort, q.liste.eintraege) : antwort;
    log(`Einrichtung: ${gewaehlt.length} Kalender freigegeben`);
    return { kalender: gewaehlt.length, heute: Array.isArray(termine) ? termine.length : 0 };
  } catch (e) {
    envSetzen(vorher);
    throw new Hinweis(spr`Die Kalender lassen sich gerade nicht lesen. (${kurz(e)})`);
  }
}

/** Die Liste der Kalender neu holen, z. B. nachdem ein neuer angelegt wurde. Die Auswahl bleibt. */
export async function caldavNeuLaden() {
  if (!env("CALDAV_URL")) throw new Hinweis(spr`Es ist kein Kalender-Konto angemeldet.`);
  try {
    const kalender = await caldavListe(quelle("kalender-caldav"));
    await merkerSetzen("caldav_kalender", kalender);
    return { kalender: kalender.length };
  } catch (e) {
    throw new Hinweis(spr`Die Liste lässt sich gerade nicht holen. (${kurz(e)})`);
  }
}

// ── Aufgabenliste: Google Tasks ─────────────────────────────────────────────
// Aufgabenlisten lassen sich bei Google nicht für ein Dienstkonto freigeben. Deshalb meldet sich Kim einmal selbst an:
// mit einem eigenen OAuth-Client (Art „Desktop-App“) aus seinem Google-Cloud-Projekt. Alfred läuft auf einem anderen Rechner
// als der Browser, also kommt Googles Antwort nicht von selbst an: Kim kopiert die Adresse, auf der er nach der
// Anmeldung landet, hier hinein. Daraus holt Alfred den Zugang und legt ihn dort ab, wo der Anschluss ihn erwartet.

const GOOGLE_ANMELDUNG = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_RUECKWEG = "http://127.0.0.1:8765/";      // dort hört nichts: Die Adresse dient nur dazu, den Code abzulesen
const GOOGLE_RECHT = "https://www.googleapis.com/auth/tasks";
/** Mit derselben Anmeldung liest Alfred die Kalender in Kims Konto (jeden Kalender einzeln freizugeben und Kennungen abzutippen wäre
 * umständlich, und geteilte Kalender lassen sich gar nicht weiter freigeben). Nur lesen: Eintragen darf Alfred
 * weiter nur in seinen eigenen Kalender, über das Dienstkonto. */
const KALENDER_RECHT = "https://www.googleapis.com/auth/calendar.readonly";
/** Weitere Dienste im selben Google-Konto, jeder nur, wenn er eingeschaltet ist (`GOOGLE_MAIL=lesen`, `GOOGLE_KONTAKTE=lesen`): Wer sein
 * Postfach nicht bei Gmail hat, soll Google keinen Zugriff auf Mails geben müssen.
 * - Mails statt über ein App-Passwort, nur lesend. Senden, Ändern oder Löschen lässt Google mit diesem Recht gar nicht zu.
 * - Kontakte: Die Vorarbeit soll wissen, wen sie anrufen und welche Nummer sie nennen kann.
 * - Antwortentwürfe, mit `GOOGLE_ENTWUERFE=an`: Das Recht gmail.drafts.create erlaubt nur, Entwürfe anzulegen. Senden sperrt Google selbst
 * (anders als gmail.compose). Es gibt nichts, was sich ohne Entwurf prüfen ließe: Gilt das Recht als erteilt, ist der Dienst bereit. Der
 * Zugang liegt danach in einer Datei für alle (`GOOGLE_KONTO_TOKEN`). Was bereit ist, merkt sich Alfred in `bereit` (z. B.
 * `GOOGLE_MAIL_BEREIT`): Daran schalten die Mail-Quelle und die Vorarbeit auf Googles Gmail-MCP um. `pruefen` fragt nur eine Kennzahl ab,
 * nie eine Mail oder einen Kontakt. */
const KONTO_DIENSTE: { name: "mail" | "kontakte" | "entwuerfe" | "tabellen" | "senden" | "eintragen"; schalter: string; an: string; recht: string; pruefen?: string; bereit?: string }[] = [
  { name: "mail", schalter: "GOOGLE_MAIL", an: "lesen", recht: "https://www.googleapis.com/auth/gmail.readonly",
    pruefen: "https://gmail.googleapis.com/gmail/v1/users/me/profile", bereit: "GOOGLE_MAIL_BEREIT" },
  { name: "kontakte", schalter: "GOOGLE_KONTAKTE", an: "lesen", recht: "https://www.googleapis.com/auth/contacts.readonly",
    pruefen: "https://people.googleapis.com/v1/people/me/connections?pageSize=1&personFields=metadata" },
  { name: "entwuerfe", schalter: "GOOGLE_ENTWUERFE", an: "an", recht: "https://www.googleapis.com/auth/gmail.drafts.create", bereit: "GOOGLE_ENTWUERFE_BEREIT" },
  // Die Haushaltsaufteilung (haushalt.ts). Geprüft wird an der Tabelle selbst, die Karte „Haushalt“ schaltet das Recht dazu
  { name: "tabellen", schalter: "GOOGLE_TABELLEN", an: "lesen", recht: TABELLEN_RECHT },
  // Eine Anmeldung für alles, danach nie wieder: Beide Rechte kommen deshalb schon mit dieser Anmeldung. Was Alfred damit tut, bestimmt
  // allein sein Code.
  // - Mails in Kims Namen senden (`GOOGLE_SENDEN=an`).
  { name: "senden", schalter: "GOOGLE_SENDEN", an: "an", recht: "https://www.googleapis.com/auth/gmail.send" },
  // - Termine eintragen, nur in Kalender, die Alfred selbst in Kims Konto anlegt (`GOOGLE_KALENDER_EINTRAGEN=an`). Kims eigene Kalender
  // kann er damit weder ändern noch leeren, auch nicht aus Versehen.
  { name: "eintragen", schalter: "GOOGLE_KALENDER_EINTRAGEN", an: "an", recht: "https://www.googleapis.com/auth/calendar.app.created" },
];
type KontoDienst = (typeof KONTO_DIENSTE)[number]["name"];
const kontoDienste = () => KONTO_DIENSTE.filter((d) => env(d.schalter) === d.an);
const kontoTokenPfad = () => env("GOOGLE_KONTO_TOKEN", "/konfig/google-konto/tokens.json");

function kontoKalenderPfade() {
  const q = konfig().quellen.find((x) => x.name === "kalender-konto");
  const e = (q && konfig().mcpServers[q.server]?.env) || {};
  return { q, token: e.GOOGLE_CALENDAR_MCP_TOKEN_PATH || "/konfig/google-kalender/tokens.json" };
}

/** Alle Kalender in Kims Konto über den Anschluss holen. */
async function kontoKalenderListe(q: Quelle): Promise<KontoKalender[]> {
  const antwort = await einmal(q.server, (aufruf) => aufruf("list-calendars"));
  const roh = Array.isArray(antwort) ? antwort : (antwort?.calendars ?? antwort?.items ?? []);
  if (!Array.isArray(roh)) throw new Error(JSON.stringify(antwort).slice(0, 200));
  return roh.filter((k: { id?: string; deleted?: boolean }) => k.id && !k.deleted && !String(k.id).includes(","))
    .map((k: { id: string; summary?: string; summaryOverride?: string; primary?: boolean }) => ({
      id: String(k.id), name: String(k.summaryOverride || k.summary || k.id).slice(0, 80), ...(k.primary ? { haupt: true } : {}) }))
    .sort((a: KontoKalender, b: KontoKalender) => Number(!!b.haupt) - Number(!!a.haupt) || a.name.localeCompare(b.name, "de"));
}

async function kontoKalenderStand(google: string[]) {
  const { q, token } = kontoKalenderPfade();
  if (!q) return null;
  const angemeldet = existsSync(token);
  const gewaehlt = teile(env("GOOGLE_KONTO_KALENDER"));
  const liste = angemeldet ? (await merkerLesen<KontoKalender[]>("konto_kalender")) ?? [] : [];
  // Beim ersten Mal sind die Kalender angehakt, die Alfred schon liest: Dann muss Kim nur noch die übrigen dazunehmen
  const an = (id: string) => gewaehlt.length ? gewaehlt.includes(id) : google.includes(id);
  return { angemeldet, gewaehlt: gewaehlt.length, kalender: liste.map((k) => ({ id: k.id, name: k.haupt ? spr`Dein Hauptkalender` : k.name, an: an(k.id) })) };
}

/** Festlegen, welche Kalender aus Kims Konto Alfred liest. Alle anderen sieht er nicht. */
export async function kontoKalenderAuswahl(roh: unknown) {
  const { q, token } = kontoKalenderPfade();
  if (!q) throw new Hinweis(spr`In alfred.json fehlt die Quelle „kalender-konto“. Die Vorlage dafür steht in alfred.beispiel.json.`);
  if (!existsSync(token)) throw new Hinweis(spr`Melde dich zuerst unter „Aufgabenliste“ bei Google an.`);
  const bekannt = (await merkerLesen<KontoKalender[]>("konto_kalender")) ?? [];
  const ids = Array.isArray(roh) ? roh.map(String) : [];
  const gewaehlt = bekannt.filter((k) => ids.includes(k.id));
  const vorher = { GOOGLE_KONTO_KALENDER: env("GOOGLE_KONTO_KALENDER"), GOOGLE_KALENDER: env("GOOGLE_KALENDER") };
  // Was jetzt über das Konto kommt, fragt Alfred nicht noch einmal über das Dienstkonto: Sonst stünde ein Termin doppelt da
  //. Abgewählte Kalender liest er danach gar nicht mehr.
  const imKonto = new Set(bekannt.map((k) => k.id));
  envSetzen({ GOOGLE_KONTO_KALENDER: gewaehlt.map((k) => k.id).join(","),
    GOOGLE_KALENDER: teile(env("GOOGLE_KALENDER")).filter((id) => !imKonto.has(id)).join(",") });
  if (!gewaehlt.length) { log("Einrichtung: keine Kalender aus dem Google-Konto"); return { kalender: 0, heute: 0 }; }
  try {
    const tag = heute();
    let termine = 0;
    await einmal(q.server, async (aufruf) => {
      for (const k of gewaehlt) {
        const antwort = await aufruf(q.liste.tool, einsetzen(q.liste.args ?? {}, { heute: tag, von: `${tag}T00:00:00`, bis: `${tag}T23:59:59`, je: k.id }));
        const teil = q.liste.eintraege ? amPfad(antwort, q.liste.eintraege) : antwort;
        if (!Array.isArray(teil)) throw new Error(`„${k.name}“: ${JSON.stringify(antwort).slice(0, 160)}`);
        termine += teil.length;
      }
    });
    log(`Einrichtung: ${gewaehlt.length} Kalender aus dem Google-Konto freigegeben`);
    return { kalender: gewaehlt.length, heute: termine };
  } catch (e) {
    envSetzen(vorher);
    throw new Hinweis(spr`Die Kalender lassen sich gerade nicht lesen. (${kurz(e)})`);
  }
}

/** Die Liste der Kalender neu holen, etwa wenn Kim in Google einen dazubekommen hat. */
export async function kontoKalenderNeu() {
  const { q, token } = kontoKalenderPfade();
  if (!q || !existsSync(token)) throw new Hinweis(spr`Melde dich zuerst unter „Aufgabenliste“ bei Google an.`);
  try {
    // Ältere Anmeldungen liegen noch ohne Zugangsschlüssel da: dann einen holen, statt Kim neu anmelden zu lassen
    const roh = JSON.parse(readFileSync(token, "utf8")) as { normal?: { access_token?: string; refresh_token?: string } };
    const client = aufgabenClient();
    if (roh.normal?.refresh_token && !roh.normal.access_token && client) {
      const zugang = await googleZugang(client, roh.normal.refresh_token);
      if (zugang) geheimSchreiben(token, { normal: { ...roh.normal, ...zugang } });
    }
    const liste = await kontoKalenderListe(q);
    await merkerSetzen("konto_kalender", liste);
    return { kalender: liste.length };
  } catch (e) { throw new Hinweis(spr`Die Liste lässt sich gerade nicht holen. (${kurz(e)})`); }
}

function aufgabenPfade() {
  const q = konfig().quellen.find((x) => x.name === "aufgaben");
  const e = (q && konfig().mcpServers[q.server]?.env) || {};
  return { q, client: e.GTASKS_MCP_CREDENTIALS || "/konfig/google-tasks/client_secret.json", token: e.GTASKS_MCP_TOKEN || "/konfig/google-tasks/token.json" };
}
function geheimSchreiben(pfad: string, inhalt: unknown) {
  mkdirSync(dirname(pfad), { recursive: true, mode: 0o700 });
  writeFileSync(pfad, JSON.stringify(inhalt, null, 2), { mode: 0o600 });
  chmodSync(pfad, 0o600);
}
function aufgabenClient(): { client_id: string; client_secret: string } | null {
  try {
    const roh = JSON.parse(readFileSync(aufgabenPfade().client, "utf8"));
    const c = roh.installed ?? roh.web ?? roh;
    return c.client_id && c.client_secret ? { client_id: String(c.client_id), client_secret: String(c.client_secret) } : null;
  } catch { return null; }
}

async function aufgabenStand() {
  const { q, token } = aufgabenPfade();
  const client = aufgabenClient();
  const angemeldet = !!client && existsSync(token);
  const gewaehlt = teile(env("GOOGLE_AUFGABENLISTEN"));
  const eigene = env("GOOGLE_SPIEGELLISTE");
  const eigeneAn = angemeldet && !!eigene && spiegelBereit();
  // Alfreds eigene Liste steht nicht zur Auswahl: Sonst läse er seine eigenen Punkte als neue Aufgaben ein
  const listen = angemeldet ? ((await merkerLesen<Aufgabenliste[]>("aufgaben_listen")) ?? []).filter((l) => l.id !== eigene) : [];
  // Bittet Alfred um mehr (z. B. Antwortentwürfe), als Google erteilt hat: einmal neu anmelden, ohne zu
  // trennen. Die Auswahl der Listen und Kalender bleibt dabei stehen.
  const erteilt = (() => { try { return String(JSON.parse(readFileSync(kontoTokenPfad(), "utf8")).scope ?? "").split(" "); } catch { return []; } })();
  const nachholen = angemeldet ? kontoDienste().filter((d) => !erteilt.includes(d.recht)).map((d) => d.name) : [];
  let anmeldung = client && (!angemeldet || nachholen.length) ? await merkerLesen<{ state: string }>("aufgaben_anmeldung") : null;
  if (client && angemeldet && nachholen.length && !anmeldung) {
    anmeldung = { state: randomBytes(18).toString("base64url") };
    await merkerSetzen("aufgaben_anmeldung", anmeldung);
  }
  return {
    nachholen,
    da: !!q && angemeldet && ((gewaehlt.length > 0 && quelleBereit(q)) || eigeneAn), moeglich: !!q,
    eigene: { moeglich: !!konfig().spiegel, an: eigeneAn, name: EIGENE_LISTE },
    client: !!client, angemeldet, dienste: kontoDienste().map((d) => d.name),
    // Die Adresse zur Anmeldung bei Google. Sie enthält nur die Client-ID, nicht den Schlüssel
    link: client && anmeldung ? `${GOOGLE_ANMELDUNG}?${new URLSearchParams({
      client_id: client.client_id, redirect_uri: GOOGLE_RUECKWEG, response_type: "code",
      scope: [GOOGLE_RECHT, ...(kontoKalenderPfade().q ? [KALENDER_RECHT] : []), ...kontoDienste().map((d) => d.recht)].join(" "),
      access_type: "offline", prompt: "consent", state: anmeldung.state })}` : "",
    listen: listen.map((l) => ({ id: l.id, name: l.name, an: gewaehlt.includes(l.id) })),
    schreibt: !!q?.erledigen,
    eingelesen: (await db.query("SELECT count(*)::int AS n FROM eintrag WHERE quelle = 'aufgaben'")).rows[0].n as number,
  };
}

/** Schritt 1: Client-ID und Schlüssel des eigenen OAuth-Clients ablegen. Wer mag, fügt stattdessen den Inhalt der heruntergeladenen Datei ein. */
export async function aufgabenClientSetzen(roh: Record<string, unknown>) {
  if (!aufgabenPfade().q) throw new Hinweis(spr`In alfred.json fehlt die Quelle „aufgaben“. Die Vorlage dafür steht in alfred.beispiel.json.`);
  let id = String(roh.client_id ?? "").trim(), schluessel = String(roh.client_secret ?? "").trim();
  if (id.startsWith("{")) {
    try { const j = JSON.parse(id); const c = j.installed ?? j.web ?? j; id = String(c.client_id ?? ""); schluessel = String(c.client_secret ?? ""); }
    catch { throw new Hinweis(spr`Den Inhalt der Datei konnte ich nicht lesen. Kopier ihn bitte ganz, von der ersten bis zur letzten Klammer.`); }
  }
  if (!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id)) throw new Hinweis(spr`Die Client-ID sieht nicht richtig aus. Sie endet auf .apps.googleusercontent.com.`);
  if (!/^[A-Za-z0-9_-]{16,}$/.test(schluessel)) throw new Hinweis(spr`Der Clientschlüssel fehlt oder sieht nicht richtig aus. Er beginnt meist mit GOCSPX-.`);
  const { client, token } = aufgabenPfade();
  geheimSchreiben(client, { installed: { client_id: id, client_secret: schluessel, redirect_uris: ["http://localhost"],
    auth_uri: GOOGLE_ANMELDUNG, token_uri: "https://oauth2.googleapis.com/token" } });
  rmSync(token, { force: true });
  envSetzen({ GOOGLE_AUFGABENLISTEN: "" });
  await merkerSetzen("aufgaben_anmeldung", { state: randomBytes(18).toString("base64url") });
  await db.query("DELETE FROM zustand WHERE schluessel = 'aufgaben_listen'");
  log("Einrichtung: OAuth-Client für Google Tasks hinterlegt");
  return { ok: true };
}

/** Alle Aufgabenlisten des Kontos über den Anschluss holen. */
async function aufgabenListen(q: Quelle): Promise<Aufgabenliste[]> {
  const antwort = await einmal(q.server, (aufruf) => aufruf("list_tasklists"));
  const roh = Array.isArray(antwort) ? antwort : (antwort?.items ?? antwort?.tasklists ?? []);
  if (!Array.isArray(roh)) throw new Error(JSON.stringify(antwort).slice(0, 200));
  return roh.filter((l: { id?: string }) => l.id && !String(l.id).includes(","))
    .map((l: { id: string; title?: string }) => ({ id: String(l.id), name: String(l.title || l.id).slice(0, 80) }));
}

/** Schritt 2: Die Adresse, auf der Kim nach der Anmeldung bei Google gelandet ist, gegen den Zugang tauschen. */
export async function aufgabenAnmelden(roh: unknown) {
  const { q, token } = aufgabenPfade();
  const client = aufgabenClient();
  const anmeldung = await merkerLesen<{ state: string }>("aufgaben_anmeldung");
  if (!q || !client || !anmeldung) throw new Hinweis(spr`Trag zuerst Client-ID und Clientschlüssel ein.`);
  const eingabe = String(roh ?? "").trim();
  let code = eingabe;
  if (/^https?:\/\//i.test(eingabe)) {
    let u: URL;
    try { u = new URL(eingabe); } catch { throw new Hinweis(spr`Die Adresse konnte ich nicht lesen. Kopier sie bitte ganz aus der Adresszeile.`); }
    if (u.searchParams.get("error")) throw new Hinweis(u.searchParams.get("error") === "access_denied" ? spr`Google meldet: Die Anmeldung wurde abgebrochen. Klick den Link noch einmal an und stimm zu.` : spr`Google meldet einen Fehler (${u.searchParams.get("error")}).`);
    if (u.searchParams.get("state") !== anmeldung.state) throw new Hinweis(spr`Diese Adresse gehört zu einem älteren Versuch. Klick den Link oben noch einmal an und kopier die neue Adresse.`);
    code = u.searchParams.get("code") ?? "";
  }
  if (!/^[A-Za-z0-9/_.-]{20,}$/.test(code)) throw new Hinweis(spr`In der Adresse fehlt der Code von Google. Kopier bitte die ganze Adresse aus der Adresszeile, sie beginnt mit http://127.0.0.1:8765/.`);
  let antwort: { refresh_token?: string; scope?: string; error?: string; error_description?: string };
  try {
    const r = await fetch(env("GOOGLE_TOKEN_URL", "https://oauth2.googleapis.com/token"), {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: client.client_id, client_secret: client.client_secret, redirect_uri: GOOGLE_RUECKWEG }),
      signal: AbortSignal.timeout(20_000),
    });
    antwort = await r.json() as typeof antwort;
  } catch { throw new Hinweis(spr`Google ist gerade nicht erreichbar. Versuch es gleich noch einmal.`); }
  if (antwort.error === "invalid_grant") throw new Hinweis(spr`Google nimmt diesen Code nicht mehr an. Er gilt nur einmal und nur kurz. Klick den Link oben noch einmal an und kopier die neue Adresse.`);
  if (antwort.error === "invalid_client") throw new Hinweis(spr`Google kennt Client-ID oder Clientschlüssel nicht. Trag beide noch einmal ein (Schritt 1 neu beginnen).`);
  if (antwort.error || !antwort.refresh_token) throw new Hinweis(spr`Google hat keinen dauerhaften Zugang herausgegeben${antwort.error ? ` (${antwort.error})` : ""}. Klick den Link oben noch einmal an und stimm dem Zugriff auf die Aufgaben zu.`);
  if (antwort.scope && !antwort.scope.split(" ").includes(GOOGLE_RECHT)) throw new Hinweis(spr`Bei der Anmeldung fehlte der Haken für die Aufgaben. Klick den Link oben noch einmal an und lass den Zugriff auf Google Tasks angehakt.`);
  geheimSchreiben(token, { type: "authorized_user", client_id: client.client_id, client_secret: client.client_secret, refresh_token: antwort.refresh_token });
  try {
    const listen = await aufgabenListen(q);
    await merkerSetzen("aufgaben_listen", listen);
    await db.query("DELETE FROM zustand WHERE schluessel = 'aufgaben_anmeldung'");
    log(`Einrichtung: bei Google Tasks angemeldet, ${listen.length} Listen gefunden`);
    const ergebnis = { listen: listen.length, kalender: await kontoKalenderAnmelden(client, antwort.refresh_token, antwort.scope),
      ...(await kontoDiensteAnmelden(client, antwort.refresh_token, antwort.scope)) };
    // Mit der Anmeldung liest Alfred den eigenen Namen aus Gmail (Vorstellung): gleich nachsehen, ohne dass jemand darum bittet
    void vorstellung.neuSuchen().catch((e) => log("Vorstellung nach der Anmeldung:", (e as Error).message));
    return ergebnis;
  } catch (e) {
    rmSync(token, { force: true });
    const text = (e as Error).message;
    if (/has not been used in project|is disabled|accessNotConfigured/i.test(text))
      throw new Hinweis(spr`Angemeldet, aber im Google-Projekt ist die „Google Tasks API“ noch ausgeschaltet. Schalte sie ein: https://console.cloud.google.com/apis/library/tasks.googleapis.com Danach den Link oben noch einmal anklicken.`);
    throw new Hinweis(spr`Angemeldet, aber die Aufgabenlisten lassen sich nicht lesen. (${kurz(e)})`);
  }
}

/** Zum Dauerschlüssel einen frischen Zugangsschlüssel holen (gilt etwa eine Stunde, danach holen ihn die Anschlüsse selbst neu). */
async function googleZugang(client: { client_id: string; client_secret: string }, refresh: string) {
  try {
    const a = (await (await fetch(env("GOOGLE_TOKEN_URL", "https://oauth2.googleapis.com/token"), {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: client.client_id, client_secret: client.client_secret }),
      signal: AbortSignal.timeout(20_000),
    })).json()) as { access_token?: string; expires_in?: number; error?: string };
    if (a.access_token) return { access_token: a.access_token, expiry_date: Date.now() + (a.expires_in ?? 3600) * 1000 };
    log("Einrichtung: Google gab keinen Zugangsschlüssel heraus:", a.error ?? "ohne Grund");
  } catch (e) { log("Einrichtung: Google-Zugang:", kurz(e)); }
  return null;
}

/** Dieselbe Anmeldung für Mails und Kontakte ablegen und je Dienst einmal nachsehen, ob Google ihn herausgibt.
 * Je Dienst: 1 = bereit, -1 = Kim hat nicht zugestimmt oder es ging gerade nicht, -2 = im Google-Projekt ist die API noch aus
 * (der Zugang bleibt liegen, nach dem Einschalten geht es ohne neue Anmeldung). Nicht eingeschaltete Dienste fehlen. */
async function kontoDiensteAnmelden(client: { client_id: string; client_secret: string }, refresh: string, rechte?: string) {
  const pfad = kontoTokenPfad();
  rmSync(pfad, { force: true });
  const aus: Partial<Record<KontoDienst, number>> = {};
  const gewaehrt = kontoDienste().filter((d) => !rechte || rechte.split(" ").includes(d.recht));
  for (const d of kontoDienste()) if (!gewaehrt.includes(d)) { aus[d.name] = -1; log(`Einrichtung: Google ohne ${d.name} angemeldet`); }
  // Bereit bleibt bereit, auch wenn die Prüfung gerade nicht durchging (Google kurz nicht erreichbar): Sonst spränge die
  // IMAP-Quelle wieder an, und die Mails der letzten Tage kämen unter ihren alten Nummern doppelt. Es fällt nur weg, was Kim bei
  // Google ausdrücklich nicht erteilt hat (oder beim Trennen).
  const merken = () => {
    const merker = Object.fromEntries(KONTO_DIENSTE.filter((d) => d.bereit && (aus[d.name] === 1 || (aus[d.name] === -1 && !gewaehrt.includes(d))))
      .map((d) => [d.bereit!, aus[d.name] === 1 ? "ja" : ""]));
    if (Object.keys(merker).length) envSetzen(merker);
    return aus;
  };
  if (!gewaehrt.length) return merken();
  geheimSchreiben(pfad, { type: "authorized_user", client_id: client.client_id, client_secret: client.client_secret, refresh_token: refresh,
    scope: gewaehrt.map((d) => d.recht).join(" ") });
  // Der Zugangsschlüssel im Speicher gehört zur alten Anmeldung (ohne die neuen Rechte): weg damit
  googleZugangVergessen(pfad);
  const zugang = (await googleZugang(client, refresh))?.access_token ?? "";
  for (const d of gewaehrt) {
    if (!d.pruefen) { aus[d.name] = 1; log(`Einrichtung: ${d.name} über die Google-Anmeldung erlaubt`); continue; }
    try {
      const r = await fetch(d.pruefen, { headers: { authorization: `Bearer ${zugang}` }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) { aus[d.name] = 1; log(`Einrichtung: ${d.name} über die Google-Anmeldung lesbar`); continue; }
      const text = await r.text();
      log(`Einrichtung: ${d.name} über die Google-Anmeldung: HTTP ${r.status}`);
      aus[d.name] = /has not been used in project|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(text) ? -2 : -1;
    } catch (e) {
      log(`Einrichtung: ${d.name} über die Google-Anmeldung:`, kurz(e));
      aus[d.name] = -1;
    }
  }
  return merken();
}

/** Dieselbe Anmeldung für die Kalender ablegen (im Format, das der Kalender-Anschluss erwartet) und die Liste holen.
 * Klappt das nicht, bleibt die Anmeldung für die Aufgaben trotzdem: Dann fehlt nur die Kalenderauswahl. Gibt die Zahl der Kalender zurück,
 * -1 = Kim hat den Kalendern nicht zugestimmt oder es ging gerade nicht. */
async function kontoKalenderAnmelden(client: { client_id: string; client_secret: string }, refresh: string, rechte?: string): Promise<number> {
  const { q, token } = kontoKalenderPfade();
  rmSync(token, { force: true });
  if (!q) return -1;
  if (rechte && !rechte.split(" ").includes(KALENDER_RECHT)) { log("Einrichtung: Google ohne Kalender angemeldet"); return -1; }
  // Der Kalender-Anschluss nimmt nur Konten an, zu denen schon ein Zugangsschlüssel liegt; den Dauerschlüssel allein übergeht er
  const zugang = await googleZugang(client, refresh);
  if (!zugang) return -1;
  geheimSchreiben(token, { normal: { refresh_token: refresh, token_type: "Bearer", scope: KALENDER_RECHT, ...zugang } });
  try {
    const liste = await kontoKalenderListe(q);
    await merkerSetzen("konto_kalender", liste);
    log(`Einrichtung: ${liste.length} Kalender im Google-Konto gefunden`);
    return liste.length;
  } catch (e) {
    const text = (e as Error).message;
    log("Einrichtung: Kalender im Google-Konto:", text.slice(0, 200));
    if (/has not been used in project|is disabled|accessNotConfigured/i.test(text)) rmSync(token, { force: true });
    return -1;
  }
}

/** Schritt 3: festlegen, welche Listen Alfred liest. Alle anderen bleiben für ihn unsichtbar. */
export async function aufgabenAuswahl(roh: unknown, eigene?: unknown) {
  const { q } = aufgabenPfade();
  if (!q) throw new Hinweis(spr`In alfred.json fehlt die Quelle „aufgaben“.`);
  // Erst die eigene Liste an- oder abschalten (wenn die Seite danach fragt), dann die Listen zum Lesen
  if (typeof eigene === "boolean" && konfig().spiegel) await aufgabenEigene(eigene);
  const eigeneId = env("GOOGLE_SPIEGELLISTE");
  const bekannt = (await merkerLesen<Aufgabenliste[]>("aufgaben_listen")) ?? [];
  const ids = Array.isArray(roh) ? roh.map(String) : [];
  const gewaehlt = bekannt.filter((l) => ids.includes(l.id) && l.id !== eigeneId);
  if (!gewaehlt.length && !eigeneId) throw new Hinweis(spr`Wähl mindestens eine Liste aus oder lass Alfred eine eigene führen. Wenn {{er}} gar nichts mit Google Tasks tun soll, trenn die Verbindung.`);
  let offen = 0;
  try {
    await einmal(q.server, async (aufruf) => {
      for (const l of gewaehlt) {
        const antwort = await aufruf(q.liste.tool, einsetzen(q.liste.args ?? {}, { je: l.id }));
        const teil = q.liste.eintraege ? amPfad(antwort, q.liste.eintraege) : antwort;
        if (!Array.isArray(teil)) throw new Error(`Liste „${l.name}“: ${JSON.stringify(antwort).slice(0, 160)}`);
        offen += teil.length;
      }
    });
  } catch (e) { throw new Hinweis(spr`Die Listen lassen sich gerade nicht lesen. (${kurz(e)})`); }
  envSetzen({ GOOGLE_AUFGABENLISTEN: gewaehlt.map((l) => l.id).join(",") });
  log(`Einrichtung: ${gewaehlt.length} Aufgabenlisten freigegeben${eigeneId ? ", eigene Liste an" : ""}`);
  return { listen: gewaehlt.length, offen, eigene: !!eigeneId };
}

/** Alfreds eigene Liste an- oder abschalten. An: eine Liste mit Alfreds Namen suchen oder anlegen.
 * Aus: Alfred schreibt nichts mehr hinein. Die Liste selbst bleibt bei Google stehen. */
async function aufgabenEigene(an: boolean) {
  const { q, token } = aufgabenPfade();
  if (!q || !existsSync(token)) throw new Hinweis(spr`Google Tasks ist nicht angemeldet.`);
  const bisher = env("GOOGLE_SPIEGELLISTE");
  if (an === !!bisher) return;
  let id = "";
  if (an) {
    try {
      const listen = await aufgabenListen(q);
      id = listen.find((l) => l.name === EIGENE_LISTE)?.id ?? "";
      if (!id) {
        const neu = await einmal(q.server, (aufruf) => aufruf("create_tasklist", { title: EIGENE_LISTE }));
        id = String(neu?.id ?? "");
        if (!id) throw new Error(JSON.stringify(neu).slice(0, 160));
        listen.push({ id, name: EIGENE_LISTE });
      }
      await merkerSetzen("aufgaben_listen", listen);
    } catch (e) { throw new Hinweis(spr`Die Liste „${EIGENE_LISTE}“ lässt sich gerade nicht anlegen. (${kurz(e)})`); }
  }
  // Abschalten: Alfred nimmt seine Punkte wieder aus der Liste. Einschalten: Was er früher gespiegelt hat, gehört zu einer
  // alten Liste. Ohne diesen Schnitt hielte er es in der neuen für abgehakt
  await spiegelRaeumen();
  envSetzen({ GOOGLE_SPIEGELLISTE: id, GOOGLE_AUFGABENLISTEN: teile(env("GOOGLE_AUFGABENLISTEN")).filter((l) => l !== id).join(",") });
  log(`Einrichtung: eigene Liste ${an ? "an" : "aus"}`);
  if (an) spiegelnBald(500);
}

/** Die Liste der Aufgabenlisten neu holen, z. B. nachdem eine neue angelegt wurde. Die Auswahl bleibt. */
export async function aufgabenNeuLaden() {
  const { q, token } = aufgabenPfade();
  if (!q || !existsSync(token)) throw new Hinweis(spr`Google Tasks ist nicht angemeldet.`);
  try {
    const listen = await aufgabenListen(q);
    await merkerSetzen("aufgaben_listen", listen);
    return { listen: listen.length };
  } catch (e) { throw new Hinweis(spr`Die Liste lässt sich gerade nicht holen. (${kurz(e)})`); }
}

// ── Dokumente: Paperless ────────────────────────────────────────────────────

/** Adresse und Token von Paperless prüfen (ein Dokument abfragen) und speichern. Klappt es nicht, bleibt alles beim Alten. */
export async function paperless(roh: Record<string, unknown>) {
  const q = quelle("paperless");
  const url = String(roh.url ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[^\s'"]*)?$/.test(url)) throw new Hinweis(spr`Die Adresse sieht nicht richtig aus. Sie beginnt mit http:// oder https://, zum Beispiel http://192.168.1.20:8000.`);
  const token = String(roh.token ?? "").trim();
  if (!/^[A-Za-z0-9]{20,}$/.test(token)) throw new Hinweis(spr`Der Token sieht nicht richtig aus. Er ist eine lange Zeile aus Buchstaben und Zahlen.`);
  const vorher = { PAPERLESS_URL: env("PAPERLESS_URL"), PAPERLESS_TOKEN: env("PAPERLESS_TOKEN") };
  envSetzen({ PAPERLESS_URL: url, PAPERLESS_TOKEN: token });
  try {
    const antwort = await einmal(q.server, (aufruf) => aufruf(q.liste.tool, { ...einsetzen(q.liste.args ?? {}, { seit: "1970-01-01", heute: heute() }), page_size: 1 }));
    const teil = q.liste.eintraege ? amPfad(antwort, q.liste.eintraege) : antwort;
    if (!Array.isArray(teil)) throw new Error(JSON.stringify(antwort).slice(0, 200));
    log("Einrichtung: Paperless verbunden");
    return { dokumente: Number(antwort?.count ?? teil.length), tage: q.erstlauf_tage ?? 30 };
  } catch (e) {
    envSetzen(vorher);
    const text = (e as Error).message;
    if (abgelehnt(text) || /\b403\b|forbidden|invalid token/i.test(text)) throw new Hinweis(spr`Paperless hat den Token abgelehnt. Stimmt er, und darf dieser Benutzer Dokumente ansehen?`);
    if (nichtErreichbar(text)) throw new Hinweis(spr`Unter dieser Adresse erreiche ich Paperless nicht. Stimmt sie, und ist der Rechner an?`);
    if (/\b406\b/.test(text)) throw new Hinweis(spr`Dieses Paperless ist für den Anschluss zu alt (es braucht Version 2.16 oder neuer).`);
    throw new Hinweis(spr`Paperless lässt sich gerade nicht lesen. (${kurz(e)})`);
  }
}

// ── Trennen ─────────────────────────────────────────────────────────────────

/** Einen Zugang wieder herausnehmen, um ihn neu zu verbinden. Eingelesenes bleibt. */
export async function trennen(was: unknown) {
  if (was === "telegram") {
    envSetzen({ TELEGRAM_TOKEN: "", TELEGRAM_CHAT_ID: "" });
    await db.query("DELETE FROM zustand WHERE schluessel IN ('telegram_bot','telegram_kandidat')");
  } else if (was === "mail") envSetzen({ MAIL_USER: "", MAIL_PASSWORT: "" });
  else if (was === "google") envSetzen({ GOOGLE_KALENDER: "" });
  else if (was === "caldav") {
    envSetzen(Object.fromEntries(CALDAV.map((n) => [n, ""])));
    await db.query("DELETE FROM zustand WHERE schluessel = 'caldav_kalender'");
  } else if (was === "aufgaben") {
    const { client, token } = aufgabenPfade();
    await spiegelRaeumen();   // solange die Anmeldung noch da ist: Alfreds Punkte aus seiner eigenen Liste nehmen
    rmSync(token, { force: true });
    rmSync(client, { force: true });
    rmSync(kontoKalenderPfade().token, { force: true });
    rmSync(kontoTokenPfad(), { force: true });
    googleZugangVergessen(kontoTokenPfad());
    envSetzen({ GOOGLE_AUFGABENLISTEN: "", GOOGLE_SPIEGELLISTE: "", GOOGLE_KONTO_KALENDER: "", GOOGLE_MAIL_BEREIT: "", GOOGLE_ENTWUERFE_BEREIT: "" });
    await db.query("DELETE FROM zustand WHERE schluessel IN ('aufgaben_listen','aufgaben_anmeldung','konto_kalender')");
  } else if (was === "microsoft") await microsoft.trennen();
  else if (was === "paperless") envSetzen({ PAPERLESS_TOKEN: "" });
  else if (was === "haushalt") {
    // Was Alfred aus der Tabelle aufs Brett gelegt hat und noch offen ist, nimmt er herunter. Erledigtes bleibt erledigt
    envSetzen({ HAUSHALT_TABELLE: "", HAUSHALT_WOCHE1: "" });
    await db.query(`UPDATE aufgabe SET stand = 'abgelegt', geaendert = now() WHERE stand = 'offen'
      AND eintrag_id IN (SELECT id FROM eintrag WHERE quelle = 'haushalt')`);
    await db.query("DELETE FROM zustand WHERE schluessel IN ('haushalt_tabelle','haushalt_verstanden')");
    spiegelnBald();
  } else throw new Hinweis(spr`Das kenne ich nicht.`);
  log(`Einrichtung: ${was} getrennt`);
  return { getrennt: was };
}

// ── Haushaltsaufteilung (haushalt.ts) ──────────────────────────────────────

/** Was die Karte „Haushalt“ zeigt. `frage`: eine Sache, die wochenweise wechselt, für die Frage „Bist du diese Woche damit dran?“ */
async function haushaltStand() {
  const { titel, liste } = await pflichten().catch(() => ({ titel: "", liste: [] as Awaited<ReturnType<typeof pflichten>>["liste"] }));
  const t = await merkerLesen<{ zeilen: unknown[] }>("haushalt_tabelle");
  const w1 = env("HAUSHALT_WOCHE1"), tag = heute();
  const wechselnd = liste.find((p) => p.v.wer === "wochenweise" && p.v.meine_woche !== "keine");
  const letzter = (await db.query("SELECT ok, fehler FROM lauf WHERE art = 'haushalt' AND ende IS NOT NULL ORDER BY id DESC LIMIT 1")).rows[0];
  return {
    gewollt: env("GOOGLE_TABELLEN") === "lesen", recht: tabellenRecht(), angemeldet: existsSync(kontoTokenPfad()),
    da: haushaltAn(), titel, zeilen: t?.zeilen.length ?? 0, verstanden: liste.length,
    aufs_brett: Number((await db.query(`SELECT count(*)::int AS n FROM aufgabe a JOIN eintrag e ON e.id = a.eintrag_id
      WHERE e.quelle = 'haushalt' AND a.stand = 'offen'`)).rows[0].n),
    frage: wechselnd?.v.titel ?? "",
    dran: wechselnd && /^\d{4}-\d{2}-\d{2}$/.test(w1) ? welcheWoche(tag, w1) === wechselnd.v.meine_woche : null,
    fehler: letzter && !letzter.ok ? String(letzter.fehler ?? "").slice(0, 200) : "",
  };
}

/** Nach einer Änderung gleich lesen, ohne dass die Seite wartet: Neue Zeilen versteht das Modell, das dauert ein paar Minuten. */
const haushaltGleich = () => { void lauf("haushalt", haushaltLauf); };

/** Kim möchte die Haushaltstabelle verbinden: Dafür braucht die Anmeldung das Recht „Tabellen lesen“. */
export async function haushaltErlauben() {
  envSetzen({ GOOGLE_TABELLEN: "lesen" });
  log("Einrichtung: Recht für Tabellen erbeten");
  return { ok: true };
}

/** Den Link zur Tabelle prüfen (Alfred liest sie einmal) und speichern. */
export async function haushaltSetzen(adresse: unknown) {
  const id = tabellenId(adresse);
  if (!id) throw new Hinweis(spr`Das sieht nicht nach dem Link zu einer Google-Tabelle aus. Er beginnt mit https://docs.google.com/spreadsheets/d/…`);
  if (!tabellenRecht()) throw new Hinweis(spr`Alfred darf noch keine Tabellen lesen. Melde dich dafür zuerst einmal neu bei Google an.`);
  let t;
  try { t = await tabelleLesen(id); } catch (e) { throw new Hinweis((e as Error).message); }
  if (!t.zeilen.length) throw new Hinweis(spr`In „${t.titel}“ steht auf dem ersten Blatt nichts außer der Kopfzeile.`);
  envSetzen({ HAUSHALT_TABELLE: id });
  log("Einrichtung: Haushaltstabelle verbunden");
  haushaltGleich();
  return { titel: t.titel, zeilen: t.zeilen.length };
}

/** „Bist du diese Woche mit … dran?“ Daraus folgt, welche der beiden Wochen gerade ist. */
export async function haushaltWoche(ich: boolean) {
  const p = (await pflichten()).liste.find((x) => x.v.wer === "wochenweise" && x.v.meine_woche !== "keine");
  if (!p) throw new Hinweis(spr`In der Tabelle wechselt nichts wochenweise, oder Alfred hat sie noch nicht ganz gelesen.`);
  const diese = ich ? p.v.meine_woche : p.v.meine_woche === "erste" ? "zweite" : "erste";
  const mo = montag(heute());
  envSetzen({ HAUSHALT_WOCHE1: diese === "erste" ? mo : plusTage(mo, -7) });
  haushaltGleich();
  return { woche: diese };
}
