// Alfreds Tür im Heimnetz: die Einrichtungsseite, das Fokusbrett (/fokus), die Chat-Seite (/chat), ihre Schnittstelle und der MCP-Server für Agenten.
// Erreichbar nur, wo compose.yaml sie öffnet (ALFRED_TUER), nie gedacht fürs offene Internet.
// Daneben gibt es die Brett-Tür: ein zweiter Port für Displays im Heimnetz. Sie zeigt nur das Fokusbrett und die Liste aller Aufgaben (/aufgaben), und nur mit Schlüssel.
import * as anstupsen from "./anstupsen.ts";
import * as anhalten from "./anhalten.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { assistentFigur, assistentName, englisch, env, envSetzen, log, mitName, spr } from "./grundlagen.ts";
import { seiteInSprache } from "./seiten.ts";
import { alfredServer } from "./alfredmcp.ts";
import * as einrichten from "./einrichten.ts";
import * as microsoft from "./microsoftanmeldung.ts";
import * as fokus from "./fokus.ts";
import * as belohnung from "./belohnung.ts";
import * as amRechner from "./amrechner.ts";
import * as uebersicht from "./uebersicht.ts";
import * as vorstellung from "./vorstellung.ts";
import * as anzeige from "./anzeige.ts";
import * as gespraech from "./gespraech.ts";
import * as sprache from "./sprache.ts";
import * as satellit from "./satellit.ts";
import { vorwaermen } from "./kern.ts";
import * as dauerauftrag from "./dauerauftrag.ts";
import * as gedaechtnis from "./gedaechtnis.ts";
import * as wecker from "./wecker.ts";
import * as netz from "./netz.ts";
import { fuersOhr } from "./sprechweise.ts";
import * as push from "./push.ts";
import * as sicherung from "./sicherung.ts";
import * as ki from "./ki.ts";
import * as aktualisiert from "./aktualisiert.ts";

const PORT = Number(env("ALFRED_PORT", "3098"));
const BRETT_PORT = Number(env("ALFRED_BRETT_PORT", "3099"));
const KEKS = "alfred_brett";
// Emoji für jedes Display: Dem Raspberry am Brett fehlte eine Emoji-Schrift, Emoji blieben leer. Alfred bringt Noto Color Emoji
// (SIL OFL 1.1, aus Debian, siehe worker/Dockerfile) selbst mit. Hat das Gerät eine eigene Emoji-Schrift, nimmt der Browser die
// (local), sonst lädt er Alfreds, und nur, wenn auf der Seite ein Emoji steht. Jede Seite nennt „Alfred Emoji“ als erste Schrift:
// Weiter hinten käme sie nie dran, Chromium unter Linux holt fehlende Zeichen schon bei sans-serif vom System (dort Kästchen, auf
// dem Testrechner gesehen). Der Bereich nimmt nur Emoji, keine Zeichen, die Alfreds Seiten selbst als Zeichen setzen (✓ ☺ ♪ ✎ ➤ © ™).
const EMOJI = new URL("../seite/schrift/emoji.ttf", import.meta.url);
const EMOJI_GROESSE = (() => { try { return statSync(EMOJI).size; } catch { return 0; } })();
// Die Schrift der Überschriften (Instrument Serif, SIL OFL 1.1) steckt gleich in der Seite: Sonst nimmt jedes Gerät eine andere.
const TITEL = (() => { try { return readFileSync(new URL("../seite/schrift/instrument-serif.woff2", import.meta.url)).toString("base64"); } catch { return ""; } })();
const SCHRIFT = `<style>${TITEL ? `@font-face { font-family: "Instrument Serif"; font-display: swap; src: url(data:font/woff2;base64,${TITEL}) format("woff2"); }\n` : ""}@font-face { font-family: "Alfred Emoji"; font-display: swap; src: local("Apple Color Emoji"), local("Segoe UI Emoji"), local("Noto Color Emoji")${
  EMOJI_GROESSE ? `, url(/schrift/emoji.ttf?g=${EMOJI_GROESSE}) format("truetype")` : ""};
  unicode-range: U+200D, U+20E3, U+FE0F, U+231A-231B, U+23E9-23FA, U+2600-2639, U+263B-26FF, U+2705, U+270A-270B, U+2728, U+274C,
  U+274E, U+2753-2755, U+2757, U+2763-2764, U+2795-2797, U+27B0, U+27BF, U+2B05-2B07, U+2B1B-2B1C, U+2B50, U+2B55, U+1F000-1FAFF,
  U+E0020-E007F; }</style>`;
// Alfreds Figur mit ihren Bewegungen (seite/figur.html): Wo eine Seite <!--FIGUR--> stehen hat, kommt sie hinein
const FIGUR = readFileSync(new URL("../seite/figur.html", import.meta.url), "utf8");
/** Eine Seite, wie sie hinausgeht: mit der Emoji-Schrift und, wo sie es will, mit der Figur. */
const lesen = (datei: string) => seiteInSprache(datei, readFileSync(new URL(`../seite/${datei}`, import.meta.url), "utf8"))
  .replace("</head>", () => `${SCHRIFT}\n</head>`).replace("<!--FIGUR-->", () => FIGUR);
const SEITE = Buffer.from(lesen("einrichtung.html"));
const FOKUS_ROH = lesen("fokus.html");
const FOKUS = Buffer.from(FOKUS_ROH);
/** Fassung der Brett-Seite. Ein Brett, das seit Tagen offen ist (Display an der Wand), lädt sich neu, sobald hier eine neuere läuft
 *  oder sich Name oder Figur geändert haben. */
const fassungen = new Map<string, string>();
function fokusFassung(): string {
  const schluessel = `${assistentName()}|${assistentFigur()}`;
  if (!fassungen.has(schluessel)) fassungen.set(schluessel, createHash("sha1").update(`${FOKUS_ROH}|${schluessel}`).digest("hex").slice(0, 10));
  return fassungen.get(schluessel)!;
}
const AUFGABEN = Buffer.from(lesen("aufgaben.html"));
/** Die Seite mit dem gewählten Namen und der gewählten Figur. Das Weckwort bleibt, wie die Software des Geräts es kennt. */
const mitNamen = new Map<string, Buffer>();
function seite(pfad: string, roh: Buffer): Buffer {
  const name = assistentName(), figur = assistentFigur(), schluessel = `${pfad}|${name}|${figur}`;
  if (!mitNamen.has(schluessel)) mitNamen.set(schluessel, Buffer.from(mitName(roh.toString("utf8"), name).replaceAll("__WECKWORT__", "Hey Alfred")
    .replaceAll("__FIGUR__", figur).replaceAll("__FASSUNG__", fokusFassung())));
  return mitNamen.get(schluessel)!;
}
// Die Chat-Seite trägt Alfreds Figur in sich: Sie lädt nichts nach außer der Emoji-Schrift von Alfred selbst (content-security-policy unten)
const CHAT = Buffer.from(lesen("chat.html"));

// ── Die App auf dem Handy ──────────────────────────────────────────
// Die Chat-Seite lässt sich über eine sichere Adresse (https) auf dem Handy installieren: Zeichen, Beschreibung und der kleine Helfer
// für die Mitteilungen (seite/sw.js). Alles kommt von Alfred selbst.
const HELFER = seiteInSprache("sw.js", readFileSync(new URL("../seite/sw.js", import.meta.url), "utf8"));
const BILDER: Map<string, Buffer> = new Map(["app-192.png", "app-512.png", "app-voll-512.png", "zeichen-96.png"].flatMap((n) => {
  try { return [[`/bild/${n}`, readFileSync(new URL(`../seite/bild/${n}`, import.meta.url))] as const]; } catch { return []; }
}));
const appBeschreibung = () => ({
  id: "/chat", name: assistentName(), short_name: assistentName(), description: spr`Dein Assistent zu Hause`, lang: englisch() ? "en" : "de", start_url: "/chat", scope: "/",
  display: "standalone", orientation: "portrait", background_color: "#080b12", theme_color: "#080b12",
  icons: [
    { src: "/bild/app-192.png", sizes: "192x192", type: "image/png" }, { src: "/bild/app-512.png", sizes: "512x512", type: "image/png" },
    { src: "/bild/app-voll-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
  shortcuts: [
    { name: spr`Sprechen`, url: "/chat?sprechen=1", icons: [{ src: "/bild/app-192.png", sizes: "192x192" }] },
    { name: spr`Aufgaben`, url: "/aufgaben", icons: [{ src: "/bild/app-192.png", sizes: "192x192" }] },
  ],
});

/** Für die Einstellungen am Brett: der Wohnort und ob Alfred überhaupt ins Internet darf. */
async function ortLage() {
  return { ort: await netz.wohnort().catch(() => null), internet: netz.imNetzErlaubt(), anstupsen: anstupsen.lage() };
}

const API: Record<string, (b: Record<string, unknown>) => Promise<unknown>> = {
  "GET /api/stand": async () => {
    const a = await anzeige.lesen(), l = await sprache.lage();
    // Am Rechner (amrechner.ts): Fehlt die Tabelle noch (Migration), steht die Karte als „noch nicht bereit“ da
    const rechner = await amRechner.lage().catch((e) => { log("Am Rechner, Stand:", (e as Error).message); return null; });
    return { ...(await einrichten.stand()), anzeige: { ...a, naechstes: anzeige.naechstesMal(a), extraText: anzeige.extraText(a, await anzeige.extraLesen()) }, sprache: { ...l, da: l.hoeren && l.sprechen, geraet: { ...satellit.lage(), text: satellit.lageText() } }, rechner, sicherung: { ...sicherung.lage(), updates: aktualisiert.lage() },
      ki: { ...(await ki.lage()), verbrauch: await ki.verbrauchHeute().catch(() => null) }, app: { geraete: push.stand().geraete, adresse: env("ALFRED_APP_ADRESSE") } };
  },
  // Die KI (ki.ts): was auf dem Rechner liegt, das empfohlene Modell holen, eines ausprobieren und nehmen
  "POST /api/ki/pruefen": (b) => ki.pruefen(b.adresse),
  "POST /api/ki/holen": async (b) => { await ki.holen(b.adresse); return ki.lage(); },
  "POST /api/ki": (b) => ki.setzen(b),
  // Oder ein KI-Dienst über seine Schnittstelle: welche zur Wahl stehen, was er kann, ausprobieren und nehmen
  "GET /api/ki/dienste": async () => ki.dienste(),
  "POST /api/ki/dienst/pruefen": (b) => ki.dienstPruefen(b),
  "POST /api/ki/dienst": (b) => ki.dienstSetzen(b),
  "POST /api/updates": async (b) => { envSetzen({ ALFRED_UPDATES: b.an === true ? "an" : "aus" }); return { an: b.an === true }; },
  "POST /api/anzeige": (b) => anzeige.setzen(b),
  "POST /api/geraete": async (b) => einrichten.geraeteSetzen(b),
  "POST /api/sprache/stimme": (b) => sprache.stimmeSetzen(b.name),
  // Die Brücke meldet sich: wie es um das Gerät steht und was geklingelt hat. Zurück bekommt sie, was klingeln soll
  "POST /api/satellit/stand": async (b) => { await wecker.geklungen(b.geklingelt); return { ...satellit.melden(b), wecker: await wecker.fuerBruecke() }; },
  // Hier wartet die Brücke auf Neues (ein Timer, ein Wunsch aus dem Chat), höchstens 50 Sekunden
  "GET /api/satellit/warten": () => satellit.warten(),
  // Nach dem Klingeln sagt Alfred, wofür es war
  "POST /api/satellit/klingeln": async (b) => {
    const text = await wecker.klingelText(b.id);
    return text ? { text, ton: sprache.wav(await sprache.sprechen(fuersOhr(text))).toString("base64") } : {};
  },
  // Jemand hat das Weckwort gesagt: Das Modell lädt und liest schon seine Regeln, während noch gesprochen wird
  "POST /api/satellit/wach": async () => { void vorwaermen(); return { ok: true }; },
  "POST /api/name": (b) => einrichten.nameSetzen(b.name),
  "POST /api/figur": (b) => einrichten.figurSetzen(b.figur),
  // Sprache und Zeitzone: gelten nach einem kurzen Neustart, die Seite lädt sich danach selbst neu
  "POST /api/landessprache": async (b) => einrichten.landesspracheSetzen(b),
  "POST /api/wir": (b) => vorstellung.setzen(b),
  "POST /api/wir/suchen": () => vorstellung.neuSuchen(),
  "POST /api/telegram": (b) => einrichten.telegramToken(b.token),
  "POST /api/telegram/bestaetigen": (b) => einrichten.telegramBestaetigen(b.ja),
  "POST /api/telegram/probe": () => einrichten.telegramProbe(),
  "GET /api/anbieter": async () => einrichten.anbieter(),
  "POST /api/mail": (b) => einrichten.mail(b),
  "POST /api/kalender/google": (b) => einrichten.kalenderGoogle(b.id),
  "POST /api/kalender/google/weg": (b) => einrichten.kalenderGoogleWeg(b.nr),
  "POST /api/kalender/caldav": (b) => einrichten.caldav(b),
  "POST /api/kalender/caldav/auswahl": (b) => einrichten.caldavAuswahl(b.kalender),
  "POST /api/kalender/caldav/neu": () => einrichten.caldavNeuLaden(),
  "POST /api/kalender/konto/auswahl": (b) => einrichten.kontoKalenderAuswahl(b.kalender),
  "POST /api/kalender/konto/neu": () => einrichten.kontoKalenderNeu(),
  // Outlook.com und Microsoft 365: eine Anmeldung für Mails und Kalender (microsoftanmeldung.ts)
  "POST /api/microsoft/app": async (b) => microsoft.appSetzen(b),
  "POST /api/microsoft/anmelden": (b) => microsoft.anmelden(b),
  "POST /api/microsoft/adresse": (b) => microsoft.adresse(b.adresse),
  "POST /api/microsoft/abbrechen": async () => microsoft.abbrechen(),
  "POST /api/microsoft/kalender": (b) => microsoft.kalenderAuswahl(b.kalender),
  "POST /api/microsoft/kalender/neu": () => microsoft.kalenderNeu(),
  "POST /api/aufgaben/client": (b) => einrichten.aufgabenClientSetzen(b),
  "POST /api/aufgaben/anmelden": (b) => einrichten.aufgabenAnmelden(b.adresse),
  "POST /api/aufgaben/auswahl": (b) => einrichten.aufgabenAuswahl(b.listen, b.eigene),
  "POST /api/aufgaben/neu": () => einrichten.aufgabenNeuLaden(),
  "POST /api/paperless": (b) => einrichten.paperless(b),
  "POST /api/haushalt/erlauben": () => einrichten.haushaltErlauben(),
  "POST /api/haushalt": (b) => einrichten.haushaltSetzen(b.adresse),
  "POST /api/haushalt/woche": (b) => einrichten.haushaltWoche(b.ich === true),
  "POST /api/trennen": (b) => einrichten.trennen(b.was),
  // Am Rechner (amrechner.ts): einen Rechner verbinden (neuer Schlüssel, steht nur einmal in der Antwort), trennen, alles löschen.
  // Nur hier, nicht durch die Brett-Tür
  "POST /api/fuehler/neu": () => amRechner.neu(),
  "POST /api/fuehler/trennen": (b) => amRechner.trennen(b.id),
  "POST /api/fuehler/loeschen": () => amRechner.allesLoeschen(),
  "GET /api/fokus": () => ganzesBrett(),
  // Alles anhalten (anhalten.ts): bis morgen früh, oder mit `offen` bis Kim „Weiter“ drückt. Zurück kommt das ganze Brett
  "POST /api/fokus/anhalten": async (b) => { await anhalten.anhalten("fokus", b.offen === true ? null : anhalten.naechsterMorgen(anhalten.morgens())); return ganzesBrett(); },
  "POST /api/fokus/weiter": async () => { await anhalten.weiter("fokus"); return ganzesBrett(); },
  "GET /api/fokus/anzeige": async () => { anzeige.displayDa(); return { ...(await anzeige.lage()), ...(await ortLage()) }; },
  // Die Display-Zeiten lassen sich auch am Brett selbst stellen (Einstellungen am Touch-Display), also auch durch die Brett-Tür
  "POST /api/fokus/anzeige": async (b) => { await anzeige.setzen(b); return { ...(await anzeige.lage()), ...(await ortLage()) }; },
  // Der Wohnort fürs Wetter, auch am Brett: suchen (nur der Name geht an den Wetterdienst) und einen der Treffer wählen
  "POST /api/fokus/ort/suchen": async (b) => {
    const name = String(b.name ?? "").replace(/[\x00-\x1f]/g, "").trim().slice(0, 80);
    if (name.length < 2) throw new einrichten.Hinweis(spr`Schreib den Namen des Orts hin.`);
    if (!netz.imNetzErlaubt()) throw new einrichten.Hinweis(spr`Alfred darf gerade nicht ins Internet. Ohne das findet {{er}} keinen Ort und kein Wetter.`);
    try { return { treffer: await netz.orteSuchen(name, 5) }; }
    catch (e) { log("Ortssuche:", (e as Error).message); throw new einrichten.Hinweis(spr`Den Wetterdienst erreiche ich gerade nicht. Versuch es gleich noch einmal.`); }
  },
  // Wie aufdringlich Alfred von sich aus erinnert (der Schieber in den Einstellungen am Brett)
  "POST /api/fokus/anstupsen": async (b) => {
    try { return { ...(await anzeige.lage()), ...(await ortLage()), anstupsen: anstupsen.stufeSetzen(b.stufe) }; }
    catch (e) { throw new einrichten.Hinweis((e as Error).message); }
  },
  "POST /api/fokus/ort": async (b) => {
    try { return { ort: await netz.wohnortSetzen(b.ort ?? null) }; }
    catch { throw new einrichten.Hinweis(spr`Diesen Ort kann ich so nicht speichern.`); }
  },
  "GET /api/fokus/stand": () => fokus.stand(),
  // Spricht Alfred gerade am Sprachgerät? Das Brett sagt, was es weiß, und bekommt die Antwort erst, wenn es sich ändert (höchstens 50 s)
  "POST /api/fokus/spricht": (b) => satellit.sprichtAbwarten(b.war === true),
  "POST /api/fokus/haken": (b) => fokus.haken(b.id, b.erledigt),
  "POST /api/fokus/neu": () => fokus.neuFuellen(),
  "POST /api/fokus/jetzt": (b) => fokus.jetztDran(b.id),
  "POST /api/fokus/notiz": (b) => fokus.parken(b.text),
  // Der Satz zur Feier, wenn etwas erledigt ist (belohnung.ts). Auch durch die Brett-Tür: Das Display an der Wand feiert mit
  "POST /api/fokus/lob": (b) => belohnung.lob(b.id, b.laut === true),
  // Was Alfred sich gemerkt hat, und der Knopf, mit dem er einen Satz wieder vergisst
  "GET /api/gedaechtnis": () => gedaechtnis.liste(),
  "POST /api/gedaechtnis/vergessen": async (b) => {
    if (!(await gedaechtnis.vergessen(b.id))) throw new einrichten.Hinweis(spr`Das hatte Alfred schon vergessen.`);
    return gedaechtnis.liste();
  },
  // Was Alfred von selbst tut, und der Knopf, mit dem er es lässt
  "POST /api/dauerauftrag/beenden": async (b) => {
    if (!(await dauerauftrag.beenden(b.id))) throw new einrichten.Hinweis(spr`Das tut Alfred schon nicht mehr.`);
    return dauerauftrag.liste();
  },
  // Alle Aufgaben zum Prüfen und Ändern (Seite /aufgaben), auch durch die Brett-Tür, damit es am Handy im Heimnetz geht.
  // Nicht unter /api/aufgaben: Dort liegt die Einrichtung von Google Tasks, und die gehört nicht an die Brett-Tür
  "GET /api/liste": () => uebersicht.alle(),
  "GET /api/liste/stand": () => uebersicht.stand(),
  "POST /api/liste/aendern": (b) => uebersicht.aendern(b),
  "POST /api/liste/stand": (b) => uebersicht.standSetzen(b),
  "POST /api/liste/neu": (b) => uebersicht.neu(b),
  "GET /api/chat": () => gespraech.verlauf(),
  "POST /api/chat": (b) => gespraech.schreiben(b.text),
  "POST /api/chat/taste": (b) => gespraech.taste(b.daten),
  // Gleich wird gesprochen: Das Modell liest schon seinen Anfang, wie beim Weckwort
  "POST /api/chat/wach": async () => { void vorwaermen(); return { ok: true }; },
  // Mitteilungen auf dem Handy (push.ts): einschalten, ein Handy abmelden, eine Probe schicken
  "GET /api/app": async () => push.stand(),
  "POST /api/app/anmelden": async (b) => {
    if (!(await push.anmelden(b.abo, b.name))) throw new einrichten.Hinweis(spr`Dieses Handy konnte ich nicht anmelden.`);
    return push.stand();
  },
  "POST /api/app/abmelden": async (b) => { await push.abmelden(b.id); return push.stand(); },
  "POST /api/app/probe": async () => ({ da: await push.pushen(spr`<b>Es klappt.</b>\nSo melde ich mich ab jetzt bei dir.`) }),
};

/** Alles, was das Brett zeigt: die Dinge, die Fassung der Seite, die Display-Zeiten und ob Alfred angehalten ist. */
async function ganzesBrett() {
  return { ...(await fokus.brett()), fassung: fokusFassung(), anzeige: { ...(await anzeige.lesen()), extra: await anzeige.extraLesen() }, halt: await anhalten.lage() };
}

/** Nur Adressen aus dem Heimnetz gelten: eine IP, localhost, ein Rechnername ohne Punkt oder ein Name aus ALFRED_HOSTS.
 * Das hält fremde Webseiten ab, die den Browser auf diese Adresse umlenken wollen. */
function hostErlaubt(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? "").toLowerCase();
  const name = host.replace(/:\d+$/, "");
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name === "localhost" || /^[a-z0-9-]+$/.test(name)
    // Ein Name im eigenen Tailnet (https fürs Handy). Fremde können solche Namen nur auf Adressen in ihrem eigenen Tailnet zeigen lassen
    || /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(name)
    || env("ALFRED_HOSTS").toLowerCase().split(",").map((h) => h.trim()).filter(Boolean).includes(host);
}

// ── Der Schlüssel zur Tür ──────────────────────────────────────────
// Steht ALFRED_SCHLUESSEL in den Zugängen, kommt an die Seiten nur, wer ihn einmal gezeigt hat (dann als Keks im Browser). Das Paket setzt
// ihn beim Aufspielen: Dort ist die Tür fürs ganze Heimnetz offen, und nicht jeder im WLAN soll Alfreds Aufgaben lesen. Ohne Eintrag bleibt es
// wie bisher: Dann schützt allein, wo die Tür hört (ohne ALFRED_TUER nur dieser Rechner).
const TUERKEKS = "alfred_tuer";
/** Ohne Schlüssel, weil sie einen eigenen haben (Agenten, Fühler) oder nichts verraten (App-Zeichen, Lebenszeichen). */
const OFFEN = (pfad: string) => pfad === "/gesund" || pfad === "/mcp" || pfad === "/api/fuehler/puls" || pfad === "/fuehler/linux" || pfad === "/manifest.webmanifest"
  || pfad === "/sw.js" || pfad.startsWith("/bild/") || pfad === "/schrift/emoji.ttf";
export function schluesselPasst(soll: string, ist: string | null | undefined): boolean {
  const a = createHash("sha256").update(soll).digest(), b = createHash("sha256").update(ist ?? "").digest();
  return !!soll && !!ist && timingSafeEqual(a, b);
}
const ANMELDEN = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Alfred</title>
<style>html{background:#080b12;color:#f4eee2;font:17px/1.5 system-ui,sans-serif}form{max-width:22rem;margin:0 auto;padding:24vh 1.4rem 0;display:grid;gap:.8rem}
h1{font:400 1.9rem/1.2 Georgia,serif;margin:0}p{color:#a4a8b5;margin:0}input,button{font:inherit;border-radius:.8rem;padding:.75rem 1rem;border:1px solid rgba(255,255,255,.2)}
input{background:#0f131d;color:inherit;min-width:0}button{background:#f2a541;color:#080b12;border:0}code{color:#f4eee2}</style>
<form method="get"><h1>Kennen wir uns?</h1><p>Gib den Schlüssel ein, den dir Alfred beim Aufspielen gezeigt hat. Er steht auch auf Alfreds Rechner: <code>scripts/alfred adresse</code></p>
<input name="schluessel" type="password" autocomplete="current-password" autofocus required aria-label="Schlüssel"><button>Weiter</button></form></html>`;
/** Prüft den Schlüssel. Gibt true zurück, wenn die Anfrage damit schon beantwortet ist. */
function anDerTuer(req: IncomingMessage, res: ServerResponse, pfad: string): boolean {
  const soll = env("ALFRED_SCHLUESSEL");
  if (!soll || OFFEN(pfad)) return false;
  const keks = new RegExp(`(?:^|;\\s*)${TUERKEKS}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1];
  if (schluesselPasst(soll, keks) || schluesselPasst(soll, String(req.headers["x-alfred-schluessel"] ?? ""))) return false;
  const adresse = new URL(req.url ?? "/", "http://alfred");
  if (req.method === "GET" && schluesselPasst(soll, adresse.searchParams.get("schluessel"))) {
    adresse.searchParams.delete("schluessel");
    const rest = adresse.searchParams.toString();
    res.writeHead(302, { location: pfad + (rest ? `?${rest}` : ""), "cache-control": "no-store", "referrer-policy": "no-referrer",
      "set-cookie": `${TUERKEKS}=${soll}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}` });
    res.end();
  } else if (req.method === "GET" && !pfad.startsWith("/api/")) {
    res.writeHead(401, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(mitName(seiteInSprache("anmelden", ANMELDEN)));
  } else json(res, 401, { fehler: spr`Hier fehlt der Schlüssel zu Alfred. Lade die Seite neu.` });
  return true;
}

/** Schreibende Aufrufe nur als JSON und nur von der eigenen Seite. */
function vonHier(req: IncomingMessage): boolean {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return false;
  const herkunft = req.headers.origin;
  return !herkunft || herkunft.replace(/^https?:\/\//, "").toLowerCase() === (req.headers.host ?? "").toLowerCase();
}

function mcpErlaubt(req: IncomingMessage): boolean {
  const soll = Buffer.from(`Bearer ${env("ALFRED_MCP_TOKEN")}`);
  const ist = Buffer.from(req.headers.authorization ?? "");
  return !!env("ALFRED_MCP_TOKEN") && ist.length === soll.length && timingSafeEqual(ist, soll);
}

/** Was mit einer Anfrage mitkommt, als Bytes. */
async function roh(req: IncomingMessage, hoechstens: number): Promise<Buffer> {
  const teile: Buffer[] = [];
  let groesse = 0;
  for await (const teil of req) {
    groesse += (teil as Buffer).length;
    if (groesse > hoechstens) throw new einrichten.Hinweis(spr`Zu viel auf einmal.`);
    teile.push(teil as Buffer);
  }
  return Buffer.concat(teile);
}

async function koerper(req: IncomingMessage): Promise<Record<string, unknown>> {
  const inhalt = await roh(req, 64_000);
  if (!inhalt.length) return {};
  try { return JSON.parse(inhalt.toString("utf8")) ?? {}; }
  catch { throw new einrichten.Hinweis(spr`Das konnte ich nicht lesen.`); }
}

/** Ton schicken darf nur Alfreds eigene Seite. */
function tonVonHier(req: IncomingMessage): boolean {
  const herkunft = req.headers.origin;
  return (req.headers["content-type"] ?? "").startsWith("audio/wav")
    && !!herkunft && herkunft.replace(/^https?:\/\//, "").toLowerCase() === (req.headers.host ?? "").toLowerCase();
}

function fehler(res: ServerResponse, pfad: string, e: unknown) {
  if (e instanceof einrichten.Hinweis || e instanceof ki.KiFehler) return json(res, 400, { fehler: mitName(e.message) });
  log(`Einrichtung ${pfad}:`, (e as Error).message);
  json(res, 500, { fehler: spr`Das hat nicht geklappt. Mehr steht in Alfreds Protokoll.` });
}

function ton(res: ServerResponse, datei: Buffer) {
  res.writeHead(200, { "content-type": "audio/wav", "content-length": datei.length, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(datei);
}

function json(res: ServerResponse, status: number, inhalt: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(inhalt));
}

/** Gesprochenes herein, Alfreds Antwort heraus: eine Zeile JSON je Ereignis, sobald es da ist. */
async function strom(req: IncomingMessage, res: ServerResponse, pfad: string, mitWeckwort: boolean, ort?: typeof gespraech.IN_DER_APP, schon?: Promise<string | null>) {
  let datei: Buffer;
  try { datei = await roh(req, 4_000_000); } catch (e) { return fehler(res, pfad, e); }
  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  // Die Namen wie überall, wo Text hinausgeht (mitName): Was Alfreds Code selbst sagt, hat den Namen des Menschen nur markiert
  try { await gespraech.gesprochenStrom(datei, (e) => { res.write(mitName(JSON.stringify(e)) + "\n"); }, 1500, 30_000, mitWeckwort, ort, schon); }
  catch (e) {
    if (!(e instanceof einrichten.Hinweis)) log(`Einrichtung ${pfad}:`, (e as Error).message);
    res.write(JSON.stringify({ fehler: e instanceof einrichten.Hinweis ? e.message : spr`Das hat nicht geklappt. Mehr steht in Alfreds Protokoll.` }) + "\n");
  }
  res.end();
}

async function bedienen(req: IncomingMessage, res: ServerResponse, geprueft = false) {
  const pfad = (req.url ?? "/").split("?")[0];
  if (pfad === "/gesund") return json(res, 200, { ok: true });
  if (!hostErlaubt(req)) return json(res, 403, { fehler: spr`Diese Adresse gehört nicht zu Alfred.` });
  if (!geprueft && anDerTuer(req, res, pfad)) return;

  if (pfad === "/mcp") {
    if (!mcpErlaubt(req)) return json(res, 401, { fehler: spr`Für Alfreds MCP-Server braucht es den Token aus ~/.config/alfred/env (ALFRED_MCP_TOKEN).` });
    if (req.method !== "POST") return json(res, 405, { fehler: spr`Nur POST.` });
    const server = alfredServer();
    // Ohne Sitzung: Jede Anfrage steht für sich und bekommt ihre Antwort als JSON
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    return transport.handleRequest(req, res, await koerper(req));
  }

  if (req.method === "GET" && (pfad === "/" || pfad === "/einrichtung" || pfad === "/fokus" || pfad === "/chat" || pfad === "/aufgaben")) {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; font-src 'self' data:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    return res.end(seite(pfad, pfad === "/fokus" ? FOKUS : pfad === "/chat" ? CHAT : pfad === "/aufgaben" ? AUFGABEN : SEITE));
  }

  // Ton: eine Nachricht vorlesen, die Stimme zur Probe hören (WAV heraus), eine gesprochene Nachricht von der Chat-Seite (WAV herein)
  if (req.method === "GET" && (pfad === "/api/chat/stimme" || pfad === "/api/sprache/probe")) {
    try {
      const fragen = new URL(req.url ?? "/", "http://alfred").searchParams;
      return ton(res, pfad === "/api/sprache/probe" ? await gespraech.stimmprobe(fragen.get("stimme")) : await gespraech.vorlesen(fragen.get("id")));
    } catch (e) { return fehler(res, pfad, e); }
  }
  // Das Gespräch in der App: ein Satz herein, die Antwort Satz für Satz heraus, wie am Sprachgerät (gesprochenStrom)
  if (req.method === "POST" && pfad === "/api/chat/gespraech") {
    if (!tonVonHier(req)) return json(res, 403, { fehler: spr`Das geht nur von der Chat-Seite aus.` });
    return strom(req, res, pfad, true, gespraech.IN_DER_APP);
  }
  if (req.method === "GET" && pfad === "/manifest.webmanifest") {
    res.writeHead(200, { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    return void res.end(JSON.stringify(appBeschreibung()));
  }
  if (req.method === "GET" && pfad === "/sw.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" });
    return void res.end(mitName(HELFER));
  }
  if (req.method === "GET" && BILDER.has(pfad)) {
    res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" });
    return void res.end(BILDER.get(pfad));
  }
  if (req.method === "POST" && pfad === "/api/chat/sprache") {
    if (!tonVonHier(req)) return json(res, 403, { fehler: spr`Das geht nur von der Chat-Seite aus.` });
    try { return json(res, 200, await gespraech.sprachnachricht(await roh(req, 4_000_000))); }
    catch (e) { return fehler(res, pfad, e); }
  }

  // Ein Stück eines Satzes, während noch gesprochen wird: Alfred versteht es schon, geantwortet wird erst auf den ganzen Satz
  if (req.method === "POST" && pfad === "/api/satellit/stueck") {
    if (!(req.headers["content-type"] ?? "").startsWith("audio/wav") || req.headers.origin) return json(res, 403, { fehler: spr`Das geht nur vom Sprachgerät aus.` });
    try { gespraech.stueckHoeren(String(req.headers["x-satz"] ?? ""), Number(req.headers["x-stueck"]), await roh(req, 4_000_000)); return json(res, 200, { ok: true }); }
    catch (e) { return fehler(res, pfad, e); }
  }

  // Ein Sprachgerät im Haus, über den Dienst „satellit“: Ton herein, Antwort als Text und Ton heraus.
  // Das ruft kein Browser auf: Eine Webseite kann diese Inhaltsart nicht unbemerkt schicken, und eine Herkunft darf nicht dabei sein.
  if (req.method === "POST" && pfad === "/api/satellit/sprache") {
    if (!(req.headers["content-type"] ?? "").startsWith("audio/wav") || req.headers.origin) return json(res, 403, { fehler: spr`Das geht nur vom Sprachgerät aus.` });
    // Die Brücke sagt dazu, wenn ein Satz ohne Weckwort kam (Nachfrage im Gespräch): Daraus lernt das Gedächtnis nichts
    const mitWeckwort = req.headers["x-ohne-weckwort"] !== "1";
    // Die Brücke kann die Antwort auch Satz für Satz bekommen: eine Zeile JSON je Ereignis, sobald es da ist
    if ((req.headers.accept ?? "").includes("application/x-ndjson")) return strom(req, res, pfad, mitWeckwort, undefined, gespraech.ausStuecken(String(req.headers["x-satz"] ?? ""), Number(req.headers["x-stueck"] ?? 0)));
    try { return json(res, 200, await gespraech.gesprochen(await roh(req, 4_000_000), 1500, 30_000, mitWeckwort)); }
    catch (e) { return fehler(res, pfad, e); }
  }

  if (pfad === "/api/fuehler/puls" || pfad === "/fuehler/linux") return fuehlerBedienen(req, res, pfad);

  if (req.method === "GET" && pfad === "/schrift/emoji.ttf") {
    if (!EMOJI_GROESSE) return json(res, 404, { fehler: spr`In diesem Bau fehlt die Emoji-Schrift.` });
    res.writeHead(200, { "content-type": "font/ttf", "content-length": String(EMOJI_GROESSE), "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
    return void createReadStream(EMOJI).pipe(res);
  }

  const tun = API[`${req.method} ${pfad}`];
  if (!tun) return json(res, 404, { fehler: spr`Das gibt es hier nicht.` });
  if (req.method !== "GET" && !vonHier(req)) return json(res, 403, { fehler: spr`Das geht nur von der Einrichtungsseite aus.` });
  try {
    const ergebnis = await tun(req.method === "GET" ? {} : await koerper(req));
    // Texte für die Seiten mit dem gewählten Namen; was die Brücke bekommt (Ton), bleibt unberührt
    if (pfad.startsWith("/api/satellit/") || assistentName() === "Alfred") json(res, 200, ergebnis);
    else json(res, 200, JSON.parse(mitName(JSON.stringify(ergebnis))));
  } catch (e) { fehler(res, pfad, e); }
}

/** Die Fühler auf den Rechnern (amrechner.ts), an beiden Türen: Rechner im Tailnet kommen über die Einrichtungsseite, Rechner nur im
 * Heimnetz über die Brett-Tür. Sie weisen sich mit ihrem eigenen Schlüssel aus, nicht mit dem Keks des Bretts.
 * GET /fuehler/linux?schluessel=…: das Einrichtungsskript für `curl … | sh`, mit Adresse und Schlüssel darin.
 * POST /api/fuehler/puls (Authorization: Bearer …): der Puls, einmal in der Minute. Zurück kommt höchstens ein Hinweis. */
async function fuehlerBedienen(req: IncomingMessage, res: ServerResponse, pfad: string) {
  try {
    if (pfad === "/fuehler/linux" && req.method === "GET") {
      const schluessel = new URL(req.url ?? "/", "http://alfred").searchParams.get("schluessel") ?? "";
      if (!(await amRechner.geraetZu(schluessel))) return json(res, 401, { fehler: spr`Diesen Schlüssel kennt Alfred nicht. Hol dir auf der Einrichtungsseite einen neuen.` });
      const adresse = amRechner.adresseAus(req.headers.host);
      if (!adresse) return json(res, 400, { fehler: spr`Unter dieser Adresse kann der Fühler Alfred nicht erreichen.` });
      res.writeHead(200, { "content-type": "text/x-shellscript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      return res.end(amRechner.linuxSkript(adresse, schluessel));
    }
    if (pfad === "/api/fuehler/puls" && req.method === "POST") {
      // Kein Browser: Eine Webseite schickt immer ihre Herkunft mit
      if (req.headers.origin || !(req.headers["content-type"] ?? "").startsWith("application/json")) return json(res, 403, { fehler: spr`Das geht nur vom Fühler aus.` });
      const g = await amRechner.geraetZu((req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
      if (!g) return json(res, 401, { fehler: spr`Diesen Rechner kennt Alfred nicht (mehr).` });
      return json(res, 200, await amRechner.puls(g, await koerper(req)));
    }
    return json(res, 405, { fehler: spr`So nicht.` });
  } catch (e) { return fehler(res, pfad, e); }
}

/** Der Schlüssel der Brett-Tür, in gleicher Zeit verglichen. */
function brettSchluessel(wert: string | null | undefined): boolean {
  const soll = Buffer.from(env("BRETT_SCHLUESSEL"));
  const ist = Buffer.from(wert ?? "");
  return soll.length > 0 && ist.length === soll.length && timingSafeEqual(ist, soll);
}

/** Die Brett-Tür: nur /fokus und dessen Schnittstelle. Der Schlüssel kommt einmal in der Adresse und bleibt dann als Keks im Browser. */
async function brettBedienen(req: IncomingMessage, res: ServerResponse) {
  const adresse = new URL(req.url ?? "/", "http://alfred");
  const pfad = adresse.pathname;
  if (pfad === "/gesund") return json(res, 200, { ok: true });
  if (!hostErlaubt(req)) return json(res, 403, { fehler: spr`Diese Adresse gehört nicht zu Alfred.` });

  if (req.method === "GET" && pfad === "/fokus" && adresse.searchParams.has("schluessel")) {
    if (!brettSchluessel(adresse.searchParams.get("schluessel"))) return json(res, 401, { fehler: spr`Der Schlüssel für das Brett stimmt nicht.` });
    adresse.searchParams.delete("schluessel");
    const rest = adresse.searchParams.toString();
    res.writeHead(302, {
      location: pfad + (rest ? `?${rest}` : ""), "cache-control": "no-store", "referrer-policy": "no-referrer",
      "set-cookie": `${KEKS}=${env("BRETT_SCHLUESSEL")}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`,
    });
    return res.end();
  }

  // Die Fühler auf den Rechnern im Heimnetz haben ihren eigenen Schlüssel (amrechner.ts)
  if (pfad === "/api/fuehler/puls" || pfad === "/fuehler/linux") return fuehlerBedienen(req, res, pfad);

  const keks = new RegExp(`(?:^|;\\s*)${KEKS}=([^;]+)`).exec(req.headers.cookie ?? "")?.[1];
  if (!brettSchluessel(keks)) {
    return json(res, 401, { fehler: spr`An dieser Tür gibt es nur das Brett, und nur mit Schlüssel. Die ganze Adresse zeigt dir: scripts/alfred brett` });
  }
  // Durch diese Tür: das Brett und die Liste aller Aufgaben (prüfen und ändern, am PC und am Handy)
  const durch = pfad === "/fokus" || pfad === "/api/fokus" || pfad === "/schrift/emoji.ttf" || pfad.startsWith("/api/fokus/") || pfad === "/aufgaben" || pfad === "/api/liste" || pfad.startsWith("/api/liste/");
  if (!durch) return json(res, 404, { fehler: spr`An dieser Tür gibt es nur das Brett und die Aufgaben.` });
  return bedienen(req, res, true);     // das Brett hat seinen eigenen Schlüssel
}

export function tuerOeffnen() {
  // Agenten weisen sich mit einem Token aus. Fehlt er, legt Alfred einen an.
  if (!env("ALFRED_MCP_TOKEN")) {
    try { envSetzen({ ALFRED_MCP_TOKEN: randomBytes(24).toString("base64url") }); }
    catch (e) { log("MCP-Token lässt sich nicht speichern:", (e as Error).message); }
  }
  // Displays im Heimnetz weisen sich mit einem eigenen Schlüssel aus.
  if (!env("BRETT_SCHLUESSEL")) {
    try { envSetzen({ BRETT_SCHLUESSEL: randomBytes(24).toString("base64url") }); }
    catch (e) { log("Schlüssel für die Brett-Tür lässt sich nicht speichern:", (e as Error).message); }
  }
  const tuer = (weg: (req: IncomingMessage, res: ServerResponse) => Promise<unknown>) => createServer((req, res) => {
    weg(req, res).catch((e) => {
      log("Tür:", (e as Error).message);
      if (!res.headersSent) json(res, 500, { fehler: spr`Das hat nicht geklappt.` }); else res.end();
    });
  });
  tuer(bedienen).listen(PORT, "0.0.0.0", () => log(`Einrichtungsseite und MCP-Server hören auf Port ${PORT}`));
  tuer(brettBedienen).listen(BRETT_PORT, "0.0.0.0", () => log(`Brett-Tür für Displays im Heimnetz hört auf Port ${BRETT_PORT} (nur mit Schlüssel)`));
}
