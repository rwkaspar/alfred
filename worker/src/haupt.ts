// Zeitplan: Quellen im eingestellten Takt einlesen, dann auswerten, Tagesplan und Rückblick (Zeiten aus der Konfiguration).
// Was beim Neustart verpasst wurde, wird nachgeholt, aber nichts geht doppelt raus.
// Einzelne Schritte von Hand: node … src/haupt.ts einlesen | werkzeuge <server> | auswerten | vorarbeit | vorarbeit-probe | haushalt | wiederkehrend | schaetzen | nachpruefen | plan | rueckblick | vorschau | spiegeln | beispiele-weg | stand
import { losgehen } from "./losgehen.ts";
import { wiederkehrendAn, wiederkehrendLauf } from "./wiederkehrend.ts";
import { anstupsen } from "./anstupsen.ts";
import { zurZeit } from "./zurzeit.ts";
import { auftraegeLauf } from "./dauerauftrag.ts";
import { gleichAnfangen, vorhabenLauf } from "./vorhaben.ts";
import { verbindenLauf } from "./verbinden.ts";
import { TZ, ortszeit, db, env, gelaufenSeit, heute, lauf, log, merkerLesen, uhrzeit, vektoren, versuchtInMinuten, spr } from "./grundlagen.ts";
import * as sprache from "./sprache.ts";
import { vektorenNachholen } from "./einlesen.ts";
import { konfig, mcpSchliessen, quelleBereit, werkzeuge } from "./mcp.ts";
import { eingangsQuellen, quelleEinlesen } from "./quellen.ts";
import { auswerten, dauerNachschaetzen, listeNachpruefen, neuesDa } from "./auswerten.ts";
import { entladen } from "./denker.ts";
import { dienst } from "./dienst.ts";
import { verbrauchMerken } from "./ki.ts";
import { dingeMit, faelligText, rueckblickSenden, tagesplanSenden, vorschau } from "./tagesplan.ts";
import { chatId, erreichbar, h, senden, telegramBereit } from "./telegram.ts";
import { feld, festeZeit } from "./rangfolge.ts";
import { botLaufen } from "./bot.ts";
import { tuerOeffnen } from "./web.ts";
import { blattFuellen, dringendNachVorn, kalenderNachziehen } from "./fokus.ts";
import { spiegeln } from "./spiegel.ts";
import * as gedaechtnis from "./gedaechtnis.ts";
import { vorarbeitLauf, vorarbeitZu, zurufeVorarbeiten } from "./vorarbeit.ts";
import { morgenVorbereiten } from "./morgen.ts";
import { gmailUmzug, SERVER as GMAIL } from "./gmail.ts";
import { verpasste } from "./wecker.ts";
import { haushaltAn, haushaltLauf } from "./haushalt.ts";
import { vorschlagLaden } from "./vorstellung.ts";
import { bereithalten } from "./kern.ts";
import { angehalten } from "./anhalten.ts";
import { ueberschneidungenMelden } from "./ueberschneidung.ts";
import { mailsAnAlfred } from "./analfred.ts";
import { ablageAn, anhaengeAblegen, ausMailKennzeichnen } from "./ablage.ts";
import { bauMelden } from "./selbstbau.ts";
import * as push from "./push.ts";
import { datenbankPflegen } from "./datenbank.ts";
import * as sicherung from "./sicherung.ts";
import * as verstummt from "./verstummt.ts";
import * as aktualisiert from "./aktualisiert.ts";

const ZEITEN = konfig().zeiten;
const bisUhr = (zeit: string, stunden: number) => `${String(Math.min(Number(zeit.slice(0, 2)) + stunden, 23)).padStart(2, "0")}:59`;

/** Alle eingerichteten Eingangs-Quellen einlesen, die an der Reihe sind (oder alle, wenn sofort = true). */
async function einlesen(sofort = false) {
  try {
    for (const q of eingangsQuellen().filter(quelleBereit)) {
      if (sofort || !(await versuchtInMinuten(`quelle:${q.name}`, (q.alle_minuten ?? 15) - 1))) {
        // Bevor Mails zum ersten Mal über Google kommen, bekommen die über IMAP bekannten Googles Kennung (einmal, siehe gmailUmzug)
        // Bis der Umzug durch ist, kommen keine neuen Mails über Google: Sonst stünden die der letzten Tage doppelt da
        await lauf(`quelle:${q.name}`, async () => (q.server === GMAIL && !(await gmailUmzug()) ? { umzug: "geht beim nächsten Lauf weiter" } : quelleEinlesen(q)));
      }
    }
  } finally {
    await mcpSchliessen();
  }
}

let gespiegelt = 0;
/** Alfreds eigene Liste alle zehn Minuten abgleichen: So kommt ein Haken, der dort gesetzt wurde, auch hier an. */
async function eigeneListe() {
  if (Date.now() - gespiegelt < 10 * 60_000) return;
  gespiegelt = Date.now();
  try { await spiegeln(); } catch (e) { log("Eigene Liste:", (e as Error).message); }
}

async function runde() {
  const tag = heute(), jetzt = uhrzeit();
  // „Alles anhalten“ (anhalten.ts): Lesen und Einsortieren laufen weiter, alles, was Alfred von selbst tut oder sagt, nicht
  const halt = await angehalten();

  await einlesen();
  // Was Alfred aus Mails in Paperless abgelegt hat, kommt dort beim Einlesen wieder an: nicht noch einmal einordnen (ablage.ts)
  await ausMailKennzeichnen().catch((e) => log("Ablage, kennzeichnen:", (e as Error).message));
  // Anhänge, die man aufhebt, in Paperless ablegen: alle 15 Minuten. Angehalten legt Alfred nichts Neues ab
  if (ablageAn() && !(await versuchtInMinuten("ablage", 15))) await lauf("ablage", () => anhaengeAblegen(halt, tag)).finally(mcpSchliessen);
  // Die Haushaltsaufteilung alle zwei Stunden: Änderungen kommen am selben Tag an, und am Montag wechselt die Woche vor dem Morgen
  if (haushaltAn() && !(await versuchtInMinuten("haushalt", 120))) await lauf("haushalt", haushaltLauf);
  await eigeneListe();
  await vektorenNachholen();
  await verbrauchMerken().catch((e) => log("KI-Dienst, Verbrauch:", (e as Error).message));

  // Auswerten: zu den festen Zeiten (der letzte fällige Zeitpunkt von heute, höchstens drei Stunden danach), und sobald etwas Neues da ist
  // (sonst wird eine Mail von 06:30 erst mittags zur Aufgabe). Wer mit Alfred spricht, geht vor: Das Einsortieren wartet (vortritt in
  // auswerten.ts)
  const faellig = [...ZEITEN.auswerten].sort().filter((z) => z <= jetzt).at(-1);
  const geplant = !!faellig && ortszeit(tag, faellig).getTime() > Date.now() - 3 * 3_600_000 && !(await gelaufenSeit("auswerten", ortszeit(tag, faellig)));
  if ((geplant || await neuesDa()) && !(await versuchtInMinuten("auswerten", 15))) {
    const z = await lauf("auswerten", () => auswerten());
    // Danach arbeitet Alfred die obersten Dinge vor (Entwürfe, Nachsehen), damit schon alles bereitliegt: nach den festen Zeiten
    // und wenn neue Aufgaben dazukamen
    if (env("VORARBEIT", "aus") === "an" && !halt && (geplant || (z?.neu.length ?? 0) > 0)) await lauf("vorarbeit", () => vorarbeitLauf()).finally(mcpSchliessen);
    if (z?.neu.length) await dringendesMelden(z.neu, tag, jetzt);
  }
  // Linien ziehen (verbinden.ts): was zur selben Sache gehört. Tagsüber nur zu Neuem und Offenem, nachts nach und nach zu allem. Immer nur
  // kurz am Stück, damit eine Erinnerung zur Uhrzeit nicht darauf wartet
  if (!(await versuchtInMinuten("verbinden", 5))) {
    const nachts = jetzt >= "01:00" && jetzt < "05:00";
    await lauf("verbinden", () => verbindenLauf(nachts ? 60 : 8, nachts ? 4 : 1, nachts));
  }
  // Was Kim eben gesagt hat, gleich vorarbeiten
  if (env("VORARBEIT", "aus") === "an" && !halt) {
    const fertig = await zurufeVorarbeiten().catch((e) => { log("Vorarbeit auf Zuruf:", (e as Error).message); return []; }).finally(mcpSchliessen);
    for (const { titel, e } of fertig) await melden(`<b>Vorgearbeitet:</b> ${h(titel)}\n${h(e.bericht)}${e.fuer_nutzer ? spr`\n<i>Für dich:</i> ${h(e.fuer_nutzer)}` : ""}`);
  }

  // Angehalten: keine Morgennachricht und kein Rückblick. Das Brett füllt sich trotzdem, sobald es den neuen Tag zeigt (fokus.ts)
  if (erreichbar() && !halt) {
    const plan = (await db.query("SELECT nachricht_id, rueckblick_id FROM tagesplan WHERE tag = $1", [tag])).rows[0];
    if (jetzt >= ZEITEN.tagesplan && jetzt <= bisUhr(ZEITEN.tagesplan, 4) && !plan?.nachricht_id && !(await versuchtInMinuten("tagesplan", 10))) {
      // Das Fokusbrett bekommt dieselben Dinge wie die Morgennachricht
      await lauf("tagesplan", async () => { const z = await tagesplanSenden(); await blattFuellen(tag); return z; }).finally(mcpSchliessen);
    }
    if (jetzt >= ZEITEN.rueckblick && jetzt <= bisUhr(ZEITEN.rueckblick, 2) && plan?.nachricht_id && !plan.rueckblick_id && !(await versuchtInMinuten("rueckblick", 10))) {
      await lauf("rueckblick", rueckblickSenden);
    }
  }

  // Das Morgengespräch vorbereiten: nach der Morgennachricht (dann stehen auf dem Brett dieselben drei Dinge), bis Alfred den Tag erzählt
  // hat, längstens bis 14 Uhr. Alle 5 Minuten nachsehen, neu formulieren nur, wenn sich etwas geändert hat. Beginnt Kim erst spät am
  // Vormittag, hat sich das Brett seitdem geändert, und Alfred müsste den Tag erst schreiben, während Kim wartet
  if (jetzt >= ZEITEN.tagesplan && jetzt < "14:00" && (await merkerLesen<string>("morgen_erzaehlt")) !== tag && !(await versuchtInMinuten("morgen", 5))) {
    await lauf("morgen", morgenVorbereiten).finally(mcpSchliessen);
  }

  // Wiederkehrendes aus dem Kalender (Friseur, Zahnarzt …): alle sechs Stunden nachsehen, ob etwas fällig ist und noch kein Termin drinsteht
  if (wiederkehrendAn() && jetzt >= "09:00" && !(await versuchtInMinuten("wiederkehrend", 360))) {
    await lauf("wiederkehrend", wiederkehrendLauf).finally(mcpSchliessen);
  }
  // Überschneidungen im Kalender: alle 30 Minuten nachsehen und Neues gleich melden (ueberschneidung.ts), tagsüber und nicht angehalten
  if (!halt && jetzt >= ZEITEN.tagesplan && jetzt < "22:00" && !(await versuchtInMinuten("ueberschneidung", 30))) {
    await lauf("ueberschneidung", async () => (await ueberschneidungenMelden()) ?? { neu: 0 }).finally(mcpSchliessen);
  }
  // Mails an Alfred (weitergeleitet an +alfred oder mit dem Label „Alfred“): alle fünf Minuten, auch angehalten. Es ist Kims
  // eigener Auftrag, und Alfred antwortet nur darauf (analfred.ts)
  if (!(await versuchtInMinuten("an_alfred", 5))) {
    await lauf("an_alfred", async () => (await mailsAnAlfred(tag)) ?? { neu: 0, aufgaben: 0 }).finally(mcpSchliessen);
  }
  // Läuft die nächtliche Sicherung noch? (sicherung.ts)
  if (!halt && jetzt >= "09:00" && jetzt < "21:00") await sicherung.nachsehen().catch((e) => log("Sicherung:", (e as Error).message));
  // Kommt er noch an jede Quelle heran? (verstummt.ts)
  if (!halt && jetzt >= "09:00" && jetzt < "21:00") await verstummt.nachsehen().catch((e) => log("Verstummte Quellen:", (e as Error).message));
  // Hat er sich nachts selbst aktualisiert, sagt er es morgens in einem Satz (aktualisiert.ts)
  if (!halt && jetzt >= "08:00" && jetzt < "21:00") await aktualisiert.melden().catch((e) => log("Update:", (e as Error).message));
  // Zwischendurch von selbst erinnern, so oft, wie der Schieber am Brett sagt (anstupsen.ts)
  await anstupsen().catch((e) => log("Anstupsen:", (e as Error).message));
}

/** Eine Nachricht an Kim in Telegram, wenn es eingerichtet ist und er Alfred nicht angehalten hat (dann bleibt es beim Brett). */
async function melden(text: string) {
  if (!erreichbar() || await angehalten()) return;
  await senden(text).catch((e) => log("Meldung über Telegram:", (e as Error).message));
}

/** Kommt tagsüber etwas Wichtiges und Dringendes herein, sagt Alfred es gleich, nicht erst in der Morgennachricht. Nachts und vor der
 * Morgennachricht nicht: Dann steht es ohnehin darin. */
async function dringendesMelden(ids: number[], tag: string, jetzt: string) {
  const plan = (await db.query("SELECT nachricht_id FROM tagesplan WHERE tag = $1", [tag])).rows[0];
  if (!plan?.nachricht_id || jetzt >= "22:00") return;
  const dringend = (await dingeMit(ids)).filter((d) => d.stand === "offen" && feld(d, tag) === 1);
  if (!dringend.length) return;
  const vorn = new Set(await dringendNachVorn(dringend.map((d) => d.id)).catch((e) => { log("Brett, nach vorn:", (e as Error).message); return []; }));
  const vor = await vorarbeitZu(dringend.map((d) => d.id));
  const zeilen = dringend.map((d) => {
    const v = vor.get(d.id), frist = faelligText(d.faellig, tag, d);
    return `• ${h(d.titel)}${frist ? ` · ${frist}` : ""}${v?.stand === "vorbereitet" && v.bericht ? `\n  ${h(v.bericht)}` : ""}`;
  });
  await melden(`<b>${spr`Neu und dringend`}</b>\n${zeilen.join("\n")}\n${dringend.every((d) => festeZeit(d, tag, jetzt)) ? spr`Auf dem Brett rückt es nach oben, je näher es kommt.` : vorn.size ? spr`Ich habe es auf dem Brett nach vorn geholt.` : spr`Auf dem Brett steht es bei „Heute dran“.`}`);
}

/** Timer und Wecker, die am Gerät nicht klingeln konnten (es war nicht verbunden): Alfred schreibt sie über Telegram.
 * Läuft neben der Runde her, damit eine lange Runde (Einlesen, Auswerten) nichts verzögert. */
async function weckerNachsehen() {
  try {
    for (const satz of await verpasste()) {
      if (erreichbar()) await senden(`⏰ ${satz}`).catch((e) => log("Wecker über Telegram:", (e as Error).message));
    }
  } catch (e) { log("Wecker:", (e as Error).message); }
}

async function stand() {
  const q = async (sql: string) => (await db.query(sql)).rows;
  console.log("Quellen:", konfig().quellen.map((x) => `${x.name} (${x.art}, ${quelleBereit(x) ? "bereit" : "Zugang fehlt"})`).join(", ") || "keine",
    `| Telegram ${telegramBereit() ? (chatId() ? "bereit" : "Chat-ID fehlt") : "Zugang fehlt"}`);
  console.log("Zeiten:", JSON.stringify(ZEITEN));
  const l = await sprache.lage(true);
  console.log(`Sprache: Erkennung ${l.hoeren ? `bereit (${l.modell})` : "läuft nicht"} | Stimme ${l.sprechen ? `bereit (${l.stimme})` : "läuft nicht"}`);
  // Wie es um das Sprachgerät steht, weiß nur der laufende Worker: Dort meldet sich die Brücke
  const geraet = await fetch(`http://127.0.0.1:${env("ALFRED_PORT", "3098")}/api/stand`, { headers: { "x-alfred-schluessel": env("ALFRED_SCHLUESSEL") }, signal: AbortSignal.timeout(5000) })
    .then((a) => a.json()).then((s) => String(s?.sprache?.geraet?.text ?? "")).catch(() => "");
  console.log(`Sprachgerät: ${geraet || "keines angebunden"}`);
  console.table(await q("SELECT quelle, count(*)::int AS eintraege, count(*) FILTER (WHERE vorfilter IS NOT NULL)::int AS vorgefiltert, count(*) FILTER (WHERE ausgewertet IS NOT NULL)::int AS ausgewertet FROM eintrag GROUP BY 1 ORDER BY 1"));
  console.table(await q("SELECT art, stand, count(*)::int AS anzahl FROM aufgabe GROUP BY 1,2 ORDER BY 1,2"));
  console.table(await q(`SELECT art, to_char(beginn AT TIME ZONE '${TZ}','DD.MM. HH24:MI') AS beginn, ok, zahlen::text, fehler FROM lauf ORDER BY id DESC LIMIT 8`));
}

// Zuerst die Datenbank auf Stand bringen (datenbank.ts). Geht das nicht, startet Alfred nicht: Mit fehlenden Spalten ginge es nur schief
if (!process.argv[2]) await datenbankPflegen();

const befehl = process.argv[2];
const EINMAL: Record<string, () => Promise<unknown>> = {
  einlesen: () => einlesen(true),
  werkzeuge: async () => console.table(await werkzeuge(process.argv[3] ?? "")),
  auswerten: () => lauf("auswerten", () => auswerten()),
  // die obersten offenen Dinge vorarbeiten; "vorarbeit-probe" legt keine Entwürfe an und speichert nichts
  vorarbeit: () => lauf("vorarbeit", () => vorarbeitLauf(Number(process.argv[3] ?? env("VORARBEIT_ANZAHL", "8")))),
  // das Morgengespräch von heute jetzt vorbereiten
  morgen: () => lauf("morgen", morgenVorbereiten),
  haushalt: () => lauf("haushalt", haushaltLauf),
  // Anhänge jetzt in Paperless ablegen
  ablage: () => lauf("ablage", () => anhaengeAblegen()),
  wiederkehrend: () => lauf("wiederkehrend", wiederkehrendLauf).finally(mcpSchliessen),
  "vorarbeit-probe": async () => console.log(JSON.stringify(await vorarbeitLauf(Number(process.argv[3] ?? "3"), true))),
  // nur die fehlenden Schätzungen der offenen Aufgaben nachholen
  schaetzen: () => lauf("schaetzen", async () => { try { return { geschaetzt: await dauerNachschaetzen() }; } finally { await entladen(); } }),
  // Offene Aufgaben aus Mails und Dokumenten noch einmal fragen, ob sie auf die Liste gehören. Was nicht, wird abgelegt (nicht gelöscht)
  nachpruefen: () => lauf("nachpruefen", async () => { try { return { abgelegt: (await listeNachpruefen()).map((w) => w.id) }; } finally { await entladen(); } }),
  plan: () => lauf("tagesplan", async () => { const z = await tagesplanSenden(); await blattFuellen(heute()); return z; }),
  rueckblick: () => lauf("rueckblick", rueckblickSenden),
  "beispiele-weg": async () => log("Beispiele gelöscht:", (await db.query("DELETE FROM eintrag WHERE quelle = 'beispiel'")).rowCount),
  vorschau: async () => console.log(await vorschau()),
  // Alfreds eigene Liste in der Aufgaben-App jetzt abgleichen
  spiegeln: async () => console.log(JSON.stringify((await spiegeln()) ?? "Die eigene Liste ist nicht eingerichtet.")),
  stand,
};

if (befehl) {
  if (!EINMAL[befehl]) throw new Error(`Unbekannter Befehl ${befehl}. Möglich: ${Object.keys(EINMAL).join(", ")}`);
  try { await EINMAL[befehl](); } finally { await mcpSchliessen(); await db.end(); }
} else {
  // Eine Quelle kann zweimal stehen (Mails über IMAP oder über Google): Sie ist an, wenn einer der Wege an ist
  const quellen = new Map<string, boolean>();
  for (const q of konfig().quellen) quellen.set(q.name, (quellen.get(q.name) ?? false) || quelleBereit(q));
  // Mit der Fassung (scripts/dc setzt sie beim Bauen ein, Gleichlauf): So steht im Protokoll, welcher Stand gerade läuft
  log(`Alfred läuft (Fassung ${process.env.ALFRED_FASSUNG || "unbekannt"}). Quellen: ${[...quellen].map(([n, an]) => `${n} ${an ? "an" : "fehlt"}`).join(", ") || "keine"}. Telegram ${telegramBereit() ? "an" : "fehlt"}.`);
  await vorschlagLaden().catch((e) => log("Vorstellung beim Start:", (e as Error).message));
  await push.laden().catch((e) => log("App beim Start:", (e as Error).message));
  tuerOeffnen();
  // Denkt Alfred über einen KI-Dienst, rechnen die Vektoren hier: gleich anstoßen, damit das Modell geladen ist, bevor jemand fragt
  if (dienst() && !env("OLLAMA_VEKTOR").trim()) void vektoren(["bereit"]).catch(() => {});
  void botLaufen(); // wartet, bis ein Bot-Token da ist
  gedaechtnis.anstossen(90_000);   // was Kim schon gesagt hat und das Gedächtnis noch nicht gelesen hat
  setInterval(() => void weckerNachsehen(), 30_000);
  // Was beim Selbstbau herauskam (gebaut, eingespielt, zurückgenommen), gleich sagen, nicht erst nach der Runde (selbstbau.ts)
  setInterval(() => void bauMelden().catch((e) => log("Selbstbau, melden:", (e as Error).message)), 30_000);
  // Losgeh-Erinnerung neben der Runde: Ein langer Lauf darf sie nicht aufhalten (losgehen.ts)
  setInterval(() => void losgehen().catch((e) => log("Losgehen:", (e as Error).message)), 60_000);
  // Was Kim sich für eine Uhrzeit vorgenommen hat und seine Gespräche meldet Alfred genauso pünktlich, wie ein Wecker auch angehalten
  // (zurzeit.ts). Danach das Brett: Neues aus dem Kalender steht nach höchstens fünf Minuten darauf (fokus.ts)
  setInterval(() => void zurZeit().catch((e) => log("Zur Uhrzeit:", (e as Error).message))
    .then(() => kalenderNachziehen()).catch((e) => log("Brett, Kalender:", (e as Error).message)), 60_000);
  // Daueraufträge: was zur Uhrzeit dran ist, und neue Post, auf die Kim wartet (dauerauftrag.ts)
  setInterval(() => void auftraegeLauf().catch((e) => log("Daueraufträge:", (e as Error).message)), 60_000);
  // Recherchen: was Alfred in mehreren Schritten allein herausfindet, auch nach einem Neustart weiter (vorhaben.ts)
  gleichAnfangen();
  setInterval(() => void vorhabenLauf().catch((e) => log("Recherche:", (e as Error).message)), 60_000);
  // Den Anfang des Gesprächs beim Modell bereithalten, damit die erste Frage nach einer Pause nicht alles neu liest (auskunft.ts)
  // Alle zwei Minuten nachsehen, gelesen wird nur, was sich geändert hat (kern.ts)
  setInterval(() => void bereithalten(), 2 * 60_000);
  for (;;) {
    try { await runde(); } catch (e) { log("Runde:", (e as Error).message); }
    await new Promise((r) => setTimeout(r, 60_000));
  }
}
