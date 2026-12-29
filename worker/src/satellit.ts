// Sprachgeräte im Haus (ESPHome-Sprachsatelliten, zum Beispiel ein ReSpeaker).
// Die Verbindung zum Gerät hält der Dienst „satellit“. Er schickt den Ton hierher und meldet, wie es um das Gerät steht.

import { fest, heute, log, uhrzeit, spr } from "./grundlagen.ts";
import { festhalten } from "./geschehen.ts";

type Meldung = { name: string; lage: string; wer: string; weckwort: string; lautstaerke: number | null; um: number; fassung?: string;
  vorfaelle?: Vorfall[]; modell?: string; wlan?: number | null; wegSeit?: number | null; musik?: string };
/** Was am Gerät los war, so wie die Brücke es meldet (satellit/satellit.py, vorfall). `um` in Sekunden seit 1970. */
export type Vorfall = { um: number; art: string; sekunden?: number; dbm?: number; tief?: number; grund?: string };
let letzte: Meldung | null = null;

// ── Fassung (Gleichlauf) ───────────────────────────────────────────
// Einmal lief die Brücke tagelang in einer alten Fassung ohne die Ansagen, und niemand merkte es. scripts/dc setzt beim Bauen ein,
// welche Fassung der Brücke zu diesem Alfred gehört (BRUECKE_FASSUNG, der letzte Stand ihres Ordners), und die Brücke meldet ihre eigene.
const BRUECKE_SOLL = process.env.BRUECKE_FASSUNG || "unbekannt";
let gewarnt = "";

/** Passt die Brücke zu diesem Alfred? Leer, wenn ja oder wenn es sich nicht sagen lässt (ohne scripts/dc gebaut). `ist` fehlt
 * bei einer Brücke, die noch gar keine Fassung meldet: Die ist auf jeden Fall älter. */
export function fassungHinweis(soll: string, ist: string | undefined): string {
  if (!soll || soll === "unbekannt" || ist === "unbekannt" || ist === soll) return "";
  const neu = spr`Neu bauen: scripts/dc up -d --build worker satellit`;
  return ist ? spr`Die Brücke zum Sprachgerät ist in einer anderen Fassung gebaut (${ist}) als die, die zu Alfred gehört (${soll}). ${neu}`
    : spr`Die Brücke zum Sprachgerät ist älter als dieser Alfred und kann noch nicht alles, was sie können sollte. ${neu}`;
}

/** Der Dienst meldet sich: bei jeder Änderung und sonst einmal in der Minute. Liegt ein Wunsch nach der Lautstärke bereit
 * (aus dem Chat), bekommt er ihn mit der Antwort. */
export function melden(b: Record<string, unknown>) {
  const kurz = (w: unknown, n: number) => String(w ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
  const laut = Number(b.lautstaerke);
  const sprachVorher = sprichtJetzt();
  const zahl = (w: unknown) => (typeof w === "number" && Number.isFinite(w) ? Math.round(w) : undefined);
  letzte = { name: kurz(b.name, 80), lage: kurz(b.lage, 20), wer: kurz(b.wer, 80), weckwort: kurz(b.weckwort, 80),
    lautstaerke: b.lautstaerke !== null && b.lautstaerke !== undefined && Number.isFinite(laut) ? Math.max(0, Math.min(100, Math.round(laut))) : null, um: Date.now(),
    ...(typeof b.fassung === "string" ? { fassung: kurz(b.fassung, 20) } : {}),
    // Was am Gerät los war. Eine ältere Brücke schickt nichts davon
    ...(Array.isArray(b.vorfaelle) ? { vorfaelle: b.vorfaelle.slice(-30).filter((v) => v && typeof v === "object" && zahl((v as Vorfall).um) && VORFALL[kurz((v as Vorfall).art, 20)])
      .map((v) => { const x = v as Vorfall; return { um: zahl(x.um)!, art: kurz(x.art, 20), sekunden: zahl(x.sekunden), dbm: zahl(x.dbm), tief: zahl(x.tief), ...(x.grund ? { grund: kurz(x.grund, 60) } : {}) }; }) } : {}),
    ...(typeof b.modell === "string" ? { modell: kurz(b.modell, 80) } : {}),
    ...("wlan" in b ? { wlan: zahl(b.wlan) ?? null } : {}), ...("weg_seit" in b ? { wegSeit: zahl(b.weg_seit) ?? null } : {}),
    // Was gerade an Musik läuft (der Sendername), leer, wenn keine (musik.ts)
    ...(typeof b.musik === "string" && b.musik.trim() ? { musik: kurz(b.musik, 80) } : {}) };
  spricht = b.spricht === true && letzte.lage === "bereit";
  if (sprichtJetzt() !== sprachVorher) for (const f of [...sprichtWartende]) f();
  // Passt die Brücke nicht, steht das einmal im Protokoll (und auf der Einrichtungsseite, siehe lage)
  const hinweis = fassungHinweis(BRUECKE_SOLL, letzte.fassung);
  if (hinweis && hinweis !== gewarnt) log(`Achtung: ${hinweis}`);
  gewarnt = hinweis;
  // Was die Brücke wirklich angesagt hat (nicht, was wegfiel): Das wissen danach auch die Gespräche (geschehen.ts)
  if (Array.isArray(b.angesagt)) for (const t of b.angesagt.slice(0, 5)) if (String(t ?? "").trim()) void festhalten("geraet", `sagte Alfred von sich aus: „${kurz(t, 300)}“`);
  const w = offen && Date.now() - offen.um < 5 * 60_000 ? offen.wunsch : null;
  offen = null;
  // Eine Ansage, die Alfred von sich aus macht (anstupsen.ts). Nach zehn Minuten ist sie veraltet und fällt weg
  const a = ansage && Date.now() - ansage.um < 10 * 60_000 ? { text: ansage.text, ton: ansage.ton } : null;
  ansage = null;
  // Musik an oder aus (musik.ts). Nach zwei Minuten ist der Wunsch veraltet
  const m = musikOffen && Date.now() - musikOffen.um < 2 * 60_000 ? musikOffen.m : null;
  musikOffen = null;
  // Ein Sender kam am Gerät nicht an (satellit.py, musik_wechseln): Alfred sagt es (musik.ts)
  if (typeof b.musik_fehler === "string" && b.musik_fehler.trim()) for (const f of musikFehlerHoerer) void f(kurz(b.musik_fehler, 80));
  return { ok: true, ...(w ? { lautstaerke: w } : {}), ...(a ? { ansage: a } : {}), ...(m ? { musik: m } : {}) };
}

// ── Musik (musik.ts) ─────────────────────────────────────────────────────
export type MusikWunsch = { url: string; name: string } | { aus: true };
let musikOffen: { m: MusikWunsch; um: number } | null = null;
/** Musik an oder aus: Die Brücke bekommt es mit der Antwort auf ihre nächste Meldung, und die kommt gleich. */
const musikFehlerHoerer: ((name: string) => void | Promise<void>)[] = [];
/** Wer erfahren will, dass ein Sender nicht ankam (musik.ts). */
export function beiMusikFehler(f: (name: string) => void | Promise<void>): void { musikFehlerHoerer.push(f); }

let musikAn = 0;
/** Fängt gleich Musik an? Dann hört das Gerät nach Alfreds Antwort nicht weiter zu: Die Musik wartet sonst, bis das Gespräch zu Ende ist. */
export const musikGleich = (): boolean => Date.now() - musikAn < 30_000;

export function musikWunsch(m: MusikWunsch): void {
  musikOffen = { m, um: Date.now() };
  musikAn = "url" in m ? Date.now() : 0;
  anstossen();
}

// ── Alfred spricht am Gerät: Die Figur redet mit ────────── Die Brücke meldet, solange das Gerät abspielt, was Alfred sagt (nicht den Ton
// zum Weckwort, nicht das Klingeln). Das Brett wartet hier auf die nächste Änderung und bewegt dann den Bart seiner Figur. Meldet sich die
// Brücke nicht mehr, spricht auch keiner.
let spricht = false;
const sprichtWartende = new Set<() => void>();
const sprichtJetzt = () => spricht && !!letzte && Date.now() - letzte.um < 90_000;

/** Ob Alfred gerade am Gerät spricht. Weiß der Fragende das schon (`war`), kommt die Antwort erst, wenn es sich ändert,
 * spätestens nach `sekunden`. */
export function sprichtAbwarten(war: boolean, sekunden = 50): Promise<{ spricht: boolean }> {
  if (sprichtJetzt() !== war) return Promise.resolve({ spricht: sprichtJetzt() });
  return new Promise((fertig) => {
    const f = () => { clearTimeout(uhr); sprichtWartende.delete(f); fertig({ spricht: sprichtJetzt() }); };
    const uhr = setTimeout(f, sekunden * 1000);
    sprichtWartende.add(f);
  });
}

// ── Von sich aus sprechen ────────── Alfred legt eine fertig gesprochene Ansage bereit und stößt die Brücke an. Sie spielt sie ab, wenn
// das Gerät gerade frei ist (kein Gespräch, kein Klingeln); sonst fällt sie weg. Die Erinnerung steht ohnehin in Telegram.
let ansage: { text: string; ton: string; um: number } | null = null;

export function ansageLegen(text: string, tonBase64: string) {
  ansage = { text: text.slice(0, 480), ton: tonBase64, um: Date.now() };
  anstossen();
}

// ── Lauter und leiser ────────────────────────────────── Alfred erkennt am Sinn, ob Kim ihn lauter oder leiser haben will.
// Gestellt wird der Regler am Gerät selbst: Spricht Kim gerade am Gerät, schickt Alfred den Wunsch vor dem ersten Satz der Antwort mit, so
// kommt die Bestätigung schon in der neuen Lautstärke. Aus dem Chat holt ihn die Brücke gleich ab (siehe warten). Es gibt zehn Stufen,
// „lauter“ ist eine weiter, „viel lauter“ drei. Auf eine bestimmte Stufe springen geht auch.
export const WUENSCHE = ["lauter", "leiser", "viel lauter", "viel leiser", "am lautesten", "am leisesten"] as const;
export type Wunsch = typeof WUENSCHE[number] | `stufe ${number}`;
/** Der Wunsch, auf eine Stufe von 0 bis 10 zu springen. */
export const stufe = (n: number): Wunsch => `stufe ${Math.max(0, Math.min(10, Math.round(n)))}`;
const stufeVon = (w: Wunsch): number | null => /^stufe \d+$/.test(w) ? Number(w.slice(6)) : null;
const hoerer = new Set<(w: Wunsch) => void>();
let offen: { wunsch: Wunsch; um: number } | null = null;

/** Solange Kim am Gerät spricht, gehen Wünsche gleich an die laufende Antwort. Zurück kommt das Abmelden. */
export function beiLautstaerke(f: (w: Wunsch) => void): () => void {
  hoerer.add(f);
  return () => { hoerer.delete(f); };
}

const LAUTER = (w: Wunsch) => w === "lauter" || w === "viel lauter" || w === "am lautesten";

/** Was Alfred dazu sagt. `jetzt` ist die Lautstärke am Gerät (0 bis 100), `sofort`: Kim spricht gerade am Gerät. */
export function lautstaerkeSatz(w: Wunsch, jetzt: number | null, sofort: boolean, da: boolean): string {
  if (!da && !sofort) return spr`Das Sprachgerät ist gerade nicht verbunden. Lauter oder leiser stellen kann ich es erst, wenn es wieder da ist.`;
  const ziel = stufeVon(w);
  if (ziel !== null) {
    if (jetzt !== null && Math.round(jetzt / 10) === ziel) return spr`Ich stehe schon auf Stufe ${ziel}.`;
    if (!sofort) return spr`Gern, ich stelle das Sprachgerät auf Stufe ${ziel}.`;
    return ziel === 0 ? spr`Stufe 0, so leise, wie ich kann. Hörst du mich noch?` : spr`Gern, Stufe ${ziel}. Ist es so recht?`;
  }
  // Der Regler kann am Gerät zwischen zwei Stufen stehen: Die Brücke rechnet von der nächsten Stufe aus
  if (LAUTER(w) && jetzt !== null && Math.round(jetzt / 10) >= 10) return spr`Lauter geht es nicht, ich spreche schon so laut, wie das Gerät kann.`;
  if (!LAUTER(w) && jetzt !== null && Math.round(jetzt / 10) <= 0) return spr`Leiser geht es nicht, ich spreche schon so leise, wie das Gerät kann.`;
  if (!sofort) return spr`Gern, ich stelle das Sprachgerät ${LAUTER(w) ? spr`lauter` : spr`leiser`}.`;
  return {
    lauter: spr`Gern, etwas lauter. Ist es so recht?`, leiser: spr`Gern, etwas leiser. Ist es so recht?`,
    "viel lauter": spr`Deutlich lauter. Ist es so besser?`, "viel leiser": spr`Deutlich leiser. Ist es so besser?`,
    "am lautesten": spr`So laut, wie ich kann. Ist es so recht?`, "am leisesten": spr`So leise, wie ich kann. Hörst du mich noch?`,
  }[w as typeof WUENSCHE[number]];
}

/** Den Wunsch weitergeben und den Satz dazu bekommen. */
export function lautstaerkeStellen(w: Wunsch): string {
  const l = lage();
  const sofort = hoerer.size > 0;
  const satz = lautstaerkeSatz(w, l.lautstaerke, sofort, l.da);
  if (/^(Lauter|Leiser) geht es nicht|nicht verbunden|schon auf Stufe|^I can't go any|isn't connected|already at level/.test(satz)) return satz;
  if (sofort) for (const f of hoerer) f(w);
  else { offen = { wunsch: w, um: Date.now() }; anstossen(); }
  return satz;
}

// ── Neues für die Brücke ─────────────────────────────────────────────────
// Die Brücke fragt hier und wartet auf die Antwort, bis es etwas Neues gibt (ein Timer, ein Wunsch nach der Lautstärke aus dem
// Chat) oder bis `sekunden` um sind. Dann meldet sie sich gleich und bekommt das Neue mit der Antwort auf ihre Meldung.
const wartende = new Set<(neu: boolean) => void>();
let liegtBereit = false;      // Neues, während gerade keine Brücke wartete: Die nächste Frage bekommt es sofort

export function warten(sekunden = 50): Promise<{ neu: boolean }> {
  if (liegtBereit) { liegtBereit = false; return Promise.resolve({ neu: true }); }
  return new Promise((fertig) => {
    const f = (neu: boolean) => { clearTimeout(uhr); wartende.delete(f); fertig({ neu }); };
    const uhr = setTimeout(() => f(false), sekunden * 1000);
    wartende.add(f);
  });
}

/** Der Brücke sagen, dass es Neues gibt. */
export function anstossen() {
  if (!wartende.size) { liegtBereit = true; return; }
  for (const f of [...wartende]) f(true);
}

/** Wie es um das Sprachgerät steht. Meldet sich der Dienst drei Minuten lang nicht, gilt er als aus. */
export function lage() {
  if (!letzte || letzte.lage === "aus" || Date.now() - letzte.um > 180_000) return { da: false, lage: "aus", name: "", wer: "", weckwort: "", lautstaerke: null, fassung: "", musik: "" };
  return { da: letzte.lage === "bereit", lage: letzte.lage, name: letzte.name, wer: letzte.wer, weckwort: letzte.weckwort, lautstaerke: letzte.lautstaerke,
    fassung: fassungHinweis(BRUECKE_SOLL, letzte.fassung), musik: letzte.musik ?? "" };
}

/** Derselbe Stand als Satz, für die Einrichtungsseite und `scripts/alfred stand`. */
export function lageText(l = lage()): string {
  const name = l.name ? spr`„${l.name}“` : spr`Das Sprachgerät`;
  switch (l.lage) {
    case "bereit": return spr`${name} hört auf Alfred. Sag ${l.weckwort ? spr`„${l.weckwort}“` : spr`das Weckwort`} und dann, was du willst.`;
    case "belegt": return spr`${name} ist noch vergeben an: ${l.wer || spr`ein anderes Programm`}. Gib es dort frei, dann übernimmt Alfred von selbst.`;
    case "getrennt": return spr`${name} ist gerade nicht erreichbar.`;
    case "schluessel": return spr`Der Schlüssel des Sprachgeräts fehlt oder passt nicht.`;
    case "kann-nicht": return spr`${name} kann keinen Ton an Alfred schicken.`;
    default: return "";
  }
}

// ── Was am Gerät los war ────────── Die Brücke merkt sich einen Tag lang, was am Gerät geschah, und schickt es mit jeder Meldung. Hier
// wird daraus ein Abschnitt für Alfreds Antworten, mit der Bedeutung des Lichts: So sagt er selbst, warum es rot blinkte, nicht reagierte
// oder stockte.

/** Was ein Vorfall war und was das Licht dabei tat. */
const VORFALL: Record<string, (v: Vorfall) => string> = {
  weg: (v) => `Verbindung zwischen Gerät und Alfred ${v.sekunden !== undefined ? `${dauer(v.sekunden)} ` : ""}weg (WLAN weg oder Neustart des Geräts), das Licht pulsierte so lange langsam rot`,
  absturz: (v) => `das Gerät meldete beim Anmelden, dass es vor seinem letzten Start abgestürzt war${v.grund ? ` (${v.grund})` : ""} und neu gestartet hat; wann genau, weiß es nicht`,
  nichts_gesagt: () => "nach „Hey Alfred“ kam kein Satz, den Alfred als Sprache erkannte, das Licht blinkte kurz schnell rot",
  nicht_verstanden: () => "Ton kam an, aber das Gehör verstand kein Wort, das Licht blinkte kurz schnell rot",
  alfred_fehler: () => "Alfred antwortete nicht (er war nicht erreichbar oder brach ab), das Licht blinkte kurz schnell rot",
  wlan_schwach: (v) => `WLAN schwach geworden${v.dbm !== undefined ? ` (${v.dbm} dBm)` : ""}, Alfreds Stimme kann dann stocken`,
  wlan_gut: (v) => `WLAN wieder gut${v.dbm !== undefined ? ` (${v.dbm} dBm` : ""}${v.dbm !== undefined && v.tief !== undefined ? `, zwischendurch bis ${v.tief} dBm` : ""}${v.dbm !== undefined ? ")" : ""}`,
};

const dauer = (s: number) => (s < 90 ? `${s} Sekunden` : s < 5400 ? `${Math.round(s / 60)} Minuten` : `${Math.round(s / 3600)} Stunden`);
const wann = (sekunden: number, jetzt: Date) => {
  const d = new Date(sekunden * 1000), t = heute(d);
  return `${t === heute(jetzt) ? "heute" : t === heute(new Date(jetzt.getTime() - 86_400_000)) ? "gestern" : t} ${uhrzeit(d)}`;
};

/** Was das Licht bedeutet, für die Software, die Alfred selbst auf das Gerät spielt (geraet/respeaker-lite.yaml, Vorlage von formatBCE). */
const LICHT_RESPEAKER = "aus: wartet auf „Hey Alfred“. Lila, langsam pulsierend: hört zu. Lila, schnell pulsierend: wartet auf Alfreds Antwort. Türkis pulsierend: " +
  "spricht. Blau pulsierend: startet. Blau, ruhig: jemand berührt die Taste. Langsam rot pulsierend: keine Verbindung zu Alfred (WLAN weg, Gerät startet " +
  "neu, Alfreds Brücke nicht erreichbar). Schnell rot blinkend, kurz: Fehler beim Zuhören (niemand hat etwas gesagt, nichts verstanden, Alfred hat nicht " +
  "geantwortet). Rot, ruhig: der Tonteil des Geräts ist nicht gestartet. Grün blinkend: ein Timer klingelt. Grün, ruhig: ein Wecker ist gestellt. " +
  "Weiß, schwach pulsierend: ein Timer läuft. Warmweiß pulsierend: Einrichtung über Bluetooth";

/** Der Abschnitt SPRACHGERÄT für Alfreds Antworten. Leer, wenn es nie ein Sprachgerät gab. */
export function geraetBlock(jetzt = new Date()): string {
  if (!letzte) return "";
  const l = lage(), name = letzte.name ? `„${letzte.name}“` : spr`Das Sprachgerät`;
  const funk = (dbm: number) => `WLAN ${dbm} dBm (${dbm > -65 ? "gut" : dbm > -75 ? "mittel" : "schwach, die Stimme kann stocken"})`;
  const stand = l.lage === "aus" ? "Alfreds Brücke zum Gerät meldet sich seit mehr als drei Minuten nicht, Alfred weiß gerade nicht, wie es dem Gerät geht"
    : l.lage === "bereit" ? `verbunden und hört auf „${letzte.weckwort || "das Weckwort"}“${typeof letzte.wlan === "number" ? `, ${funk(letzte.wlan)}` : ""}`
    : l.lage === "getrennt" ? `nicht verbunden${letzte.wegSeit ? ` seit ${wann(letzte.wegSeit, jetzt)}` : ""}, das Licht pulsiert langsam rot`
    : lageText(l);
  const zeilen = (letzte.vorfaelle ?? []).filter((v) => jetzt.getTime() / 1000 - v.um < 86_400).slice(-10)
    .map((v) => `- ${wann(v.um, jetzt)}: ${VORFALL[v.art](v)}`);
  const licht = /respeaker/i.test(letzte.modell ?? "") ? `\nDas Licht am Gerät: ${LICHT_RESPEAKER}.` : "";
  return fest`SPRACHGERÄT (${name}, Mikrofon und Lautsprecher, über das Kim mit dir spricht):\nJetzt: ${stand}.\n` +
    `Was dort in den letzten 24 Stunden war, das Neueste unten:\n${zeilen.length ? zeilen.join("\n") : "- nichts Besonderes"}${licht}\n\n`;
}
