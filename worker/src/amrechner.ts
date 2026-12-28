// Am Rechner: Alfred bekommt mit, wann jemand aktiv arbeitet, erinnert an kurze Pausen, Bewegung, Trinken und den Wechsel zwischen Sitzen
// und Stehen und sagt abends, wie der Arbeitstag war. Eine Organisationshilfe: Alfred zählt Zeit und erinnert an Pausen, mehr nicht. Keine
// Gesundheitsversprechen.
//
// Eine offene Schnittstelle, viele Fühler: Ein kleines Programm auf dem Rechner (zuerst für Linux, worker/fuehler/linux/) meldet einmal in
// der Minute einen Puls an Alfred: ob gerade jemand da ist (Tastatur oder Maus in der letzten Minute, Bildschirm nicht gesperrt) und wie
// lange nichts mehr kam. Mehr nicht: keine Fenster, keine Programmnamen, keine Inhalte. Jeder Fühler hat seinen eigenen Schlüssel; Alfred
// speichert davon nur einen Abdruck. Aus den Pulsen werden Zeitspannen, und nur die bleiben, höchstens 90 Tage. Was die Zeit am Rechner
// zeigt, gehört nicht an die Wand: Aufs Brett kommt davon nichts, denn dort sehen es alle.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { englisch, ortszeit, db, env, heute, log, merkerLesen, merkerSetzen, plusTage, uhrzeit, fest, spr } from "./grundlagen.ts";
import { denkenImHintergrund } from "./denker.ts";
import { block as wissenBlock, fuerAntwort } from "./gedaechtnis.ts";
import { BIS, STUFEN, VON, stufe } from "./anstupsen.ts";
import { imTermin, termineHeute } from "./losgehen.ts";
import { tagesstand } from "./belohnung.ts";
import { angehalten } from "./anhalten.ts";

const MIN = 60_000;
/** So oft meldet sich ein Fühler (Sekunden). */
export const PULS_S = 60;
/** Bis zu so viel Lücke (Sekunden) verlängert ein Puls die Spanne des Geräts; sonst beginnt eine neue. */
export const LUECKE_S = 120;
/** Ab so viel Lücke (Minuten) ist es eine Pause. Kürzeres (lesen, nachdenken, ein Anruf) gehört zum selben Stück. */
export const PAUSE_MIN = 5;
/** Ein Stück ab so viel Minuten zählt als langes Stück am Stück (Fokus). */
export const LANG_MIN = 25;
/** So lange bleiben die Zeitspannen, danach löscht Alfred sie selbst. */
export const AUFBEWAHREN_TAGE = 90;

// ── Die Regeln (rein, mit Tests) ────────────────────────────────────────────

/** Eine Zeitspanne, in Millisekunden. */
export type Spanne = { von: number; bis: number };

/** Was ein Puls an der letzten Spanne seines Geräts ändert, oder null (nichts zu speichern). `aktiv`: In der Minute bis jetzt war
 * jemand da. Die Spanne reicht bis zur letzten Eingabe (jetzt minus Leerlauf); ihr Anfang ist der Anfang der Minute. */
export function pulsSpanne(letzte: Spanne | null, jetzt: number, aktiv: boolean, leerlaufS: number | null): { neu: boolean; spanne: Spanne } | null {
  if (!aktiv) return null;
  const ende = jetzt - Math.max(0, Math.min(leerlaufS ?? 0, PULS_S)) * 1000;
  const anfang = jetzt - PULS_S * 1000;
  if (letzte && ende <= letzte.bis) return null;                                   // nichts Neues (doppelter Puls)
  if (letzte && anfang - letzte.bis <= LUECKE_S * 1000) return { neu: false, spanne: { von: letzte.von, bis: ende } };
  return { neu: true, spanne: { von: Math.min(anfang, ende), bis: ende } };
}

/** Die Spannen aller Geräte als Stücke: Was sich überlappt oder weniger als PAUSE_MIN auseinanderliegt, gehört zusammen. Wer an
 * einem von zwei Rechnern arbeitet, arbeitet. */
export function stuecke(spannen: Spanne[]): Spanne[] {
  const out: Spanne[] = [];
  for (const x of [...spannen].filter((s) => s.bis >= s.von).sort((a, b) => a.von - b.von)) {
    const l = out.at(-1);
    if (l && x.von - l.bis < PAUSE_MIN * MIN) l.bis = Math.max(l.bis, x.bis);
    else out.push({ ...x });
  }
  return out;
}

export type Tagesbild = {
  minuten: number;        // Zeit am Rechner: die Stücke zusammen (kurze Lücken darin zählen mit)
  stuecke: number;
  lange: number;          // Stücke ab LANG_MIN
  langeMinuten: number;
  laengstes: number;      // Minuten
  pausen: number;         // Lücken ab PAUSE_MIN zwischen den Stücken
  anfang: number | null;  // wann das erste Stück begann
  dabeiSeit: number | null; // läuft gerade ein Stück: seit wann (sonst null)
};

/** Das Bild eines Tages aus seinen Spannen. `jetzt`: Läuft das letzte Stück noch (Lücke unter PAUSE_MIN), steht in dabeiSeit, seit wann. */
export function tagesbild(spannen: Spanne[], jetzt?: number): Tagesbild {
  const st = stuecke(spannen);
  const min = (x: Spanne) => (x.bis - x.von) / MIN;
  const lang = st.filter((x) => min(x) >= LANG_MIN);
  const letzte = st.at(-1);
  return {
    minuten: Math.round(st.reduce((s, x) => s + min(x), 0)),
    stuecke: st.length,
    lange: lang.length,
    langeMinuten: Math.round(lang.reduce((s, x) => s + min(x), 0)),
    laengstes: Math.round(Math.max(0, ...st.map(min))),
    pausen: Math.max(0, st.length - 1),
    anfang: st[0]?.von ?? null,
    dabeiSeit: jetzt !== undefined && letzte && jetzt - letzte.bis < PAUSE_MIN * MIN ? letzte.von : null,
  };
}

/** Wie lange ein üblicher Tag am Rechner ist: der Durchschnitt der Tage, an denen überhaupt jemand da war, auf 5 Minuten gerundet.
 * 0 = noch keiner. Freie Tage zählen nicht mit. */
export function ueblicheMinuten(jeTag: number[]): number {
  const da = jeTag.filter((m) => m > 0);
  if (!da.length) return 0;
  return Math.max(5, Math.round(da.reduce((a, b) => a + b, 0) / da.length / 5) * 5);
}

/** "45 Min.", "2 Std.", "3 Std. 10 Min." */
export function dauer(minuten: number): string {
  const m = Math.max(0, Math.round(minuten));
  if (m < 60) return spr`${m} Min.`;
  return spr`${Math.floor(m / 60)} Std.${m % 60 ? spr` ${m % 60} Min.` : ""}`;
}

// ── Hinweise: Pause, Haltung, Trinken ───────────────────────────────────────

export type Art = "pause" | "haltung" | "trinken";
/** Je Stufe des Anstupsen-Schiebers (anstupsen.ts), in Minuten. `pause`: so lange am Stück, dann eine Pause vorschlagen. `wiederPause`:
 * so lange später wieder, wenn das Stück weiterläuft. `haltung`: so oft die Haltung wechseln. `trinken`: so oft ans Trinken erinnern.
 * `abstand`: mindestens so viel zwischen zwei Hinweisen gleich welcher Art. Infinity = gibt es auf dieser Stufe nicht. */
export type Regel = { pause: number; wiederPause: number; haltung: number; trinken: number; abstand: number };
const REGELN: (Regel | null)[] = [
  null,                                                                                     // Aus
  { pause: 90, wiederPause: 45, haltung: Infinity, trinken: Infinity, abstand: 45 },        // Sanft: nur die Pause
  { pause: 60, wiederPause: 30, haltung: 45, trinken: 90, abstand: 20 },                    // Normal
  { pause: 50, wiederPause: 20, haltung: 40, trinken: 75, abstand: 15 },                    // Dranbleiben
  { pause: 45, wiederPause: 15, haltung: 30, trinken: 60, abstand: 10 },                    // Hartnäckig
];
export const regelFuer = (n: number): Regel | null => REGELN[n] ?? null;

/** Wann zuletzt woran erinnert wurde (ms, 0 = noch nie). */
export type HinweisZustand = { zuletzt: number; pause: number; haltung: number; trinken: number };
export const OHNE_HINWEIS: HinweisZustand = { zuletzt: 0, pause: 0, haltung: 0, trinken: 0 };

/** Ist jetzt ein Hinweis fällig, und welcher? Der Code entscheidet, das Modell schreibt nur den Satz. `dabeiSeit`: seit wann das
 * laufende Stück läuft (null = gerade Pause, dann nichts). `tagesAnfang`: das erste Stück des Tages (fürs Trinken: nicht gemessen
 * an gestern). Die Pause geht vor; ein Haltungswechsel kurz vor der ersten Pause entfällt, die kommt ja gleich. */
export function hinweisFaellig(n: number, z: HinweisZustand, dabeiSeit: number | null, tagesAnfang: number | null, jetzt: number): Art | null {
  const r = regelFuer(n);
  if (!r || dabeiSeit === null) return null;
  if (jetzt - z.zuletzt < r.abstand * MIN) return null;
  const dabei = (jetzt - dabeiSeit) / MIN;
  const pauseSchon = z.pause >= dabeiSeit;               // in diesem Stück schon einmal an die Pause erinnert
  if (dabei >= r.pause && (!pauseSchon || jetzt - z.pause >= r.wiederPause * MIN)) return "pause";
  const seitHaltung = (jetzt - Math.max(dabeiSeit, z.haltung, z.pause)) / MIN;
  if (seitHaltung >= r.haltung && (pauseSchon || r.pause - dabei > 10)) return "haltung";
  // Ein Hinweis auf die Pause nennt auch das Trinken: Er zählt hier mit
  const seitTrinken = (jetzt - Math.max(z.trinken, z.pause, tagesAnfang ?? dabeiSeit)) / MIN;
  if (seitTrinken >= r.trinken) return "trinken";
  return null;
}

/** Nach einem Hinweis: merken, wann und welcher. */
export function gemerkt(z: HinweisZustand, art: Art, jetzt: number): HinweisZustand {
  return { ...z, zuletzt: jetzt, [art]: jetzt };
}

const charakter = () => env("ALFRED_CHARAKTER") === "schlicht" ? "{{ein freundlicher Assistent}}" : "{{ein britischer Butler}} mit trockenem Humor";

export const HINWEIS_FRAGE = () => fest`Du bist Alfred, ${charakter()}. Kim arbeitet gerade am Rechner. Schreib ihm einen kurzen Satz für eine Benachrichtigung auf seinem Bildschirm: höchstens 20 Wörter, auf Deutsch, jedes Mal anders, freundlich, gern mit trockenem Humor, ohne Vorwurf und ohne Druck. Du duzt Kim, auch als Butler: „du“, nie „Sie“.
hat_stehtisch: true nur, wenn im GEDÄCHTNIS steht, dass Kim einen Steh-Sitz-Tisch, Stehtisch oder höhenverstellbaren Schreibtisch hat. Sonst false.
satz: Worum es geht, steht unter ART:
- pause: Er ist lange am Stück dabei. Schlag eine kurze Pause vor: aufstehen, ein paar Schritte gehen, etwas trinken.
- haltung: Ist hat_stehtisch true, schlag den Wechsel zwischen Sitzen und Stehen vor. Ist es false, schlag vor, kurz aufstehen und sich zu strecken, und sprich nicht vom Stehen am Tisch.
- trinken: Erinner ihn daran, etwas zu trinken.
Zahlen nur aus AM STÜCK. Du kannst nichts holen oder bringen, nur vorschlagen. Keine Versprechen über Gesundheit, keine Begründung mit Gesundheit oder Medizin, nichts erfinden.
Antworte als JSON in einer Zeile: {"hat_stehtisch":false,"satz":"…"}`;
// "hat_stehtisch" steht im Alphabet vor "satz": Ollama schreibt die Felder in dieser Reihenfolge, das Urteil kommt vor dem Satz. In der
// Probe schlug das Modell ohne dieses Feld den Wechsel zwischen Sitzen und Stehen auch vor, wenn nichts von einem Stehtisch bekannt war
export const HINWEIS_SCHEMA = { type: "object", properties: { hat_stehtisch: { type: "boolean" }, satz: { type: "string" } }, required: ["hat_stehtisch", "satz"] };

/** Die Angaben fürs Modell. `wissen`: was Alfred über Kim weiß (Gedächtnis), damit es etwa vom Steh-Sitz-Tisch weiß. */
export function hinweisAngaben(art: Art, dabeiMin: number, heuteMin: number, uhr: string, wissen: string[], zuletztGesagt: string[]): string {
  return [`ART: ${art}`, `AM STÜCK: ${Math.round(dabeiMin)} Minuten`, `HEUTE AM RECHNER: ${dauer(heuteMin)}`, uhr ? `UHRZEIT: ${uhr}` : "",
    wissen.length ? wissenBlock(wissen) : "",
    zuletztGesagt.length ? `ZULETZT GESAGT (sag es diesmal anders):\n${zuletztGesagt.map((z) => `- ${z}`).join("\n")}` : ""].filter(Boolean).join("\n");
}

/** Wenn das Modell nicht antwortet: ein schlichter Satz. `{min}` sind die Minuten am Stück. */
export const ERSATZ: Record<Art, string[]> = {
  pause: [spr`Seit {min} Minuten am Stück. Zeit für fünf Minuten Pause: aufstehen, ein paar Schritte, ein Glas Wasser.`,
    spr`Eine kurze Pause wäre jetzt angebracht. Die Arbeit läuft nicht weg, versprochen.`],
  haltung: [spr`Zeit für einen Haltungswechsel: kurz aufstehen und strecken.`, spr`Einmal die Haltung wechseln, bitte. Der Stuhl wird es verkraften.`],
  trinken: [spr`Ein Schluck Wasser wäre jetzt keine schlechte Idee.`, spr`Darf ich an etwas zu trinken erinnern?`],
};
export const ersatz = (art: Art, dabeiMin: number, i = Math.floor(Math.random() * 2)) =>
  ERSATZ[art][i % ERSATZ[art].length].replace("{min}", String(Math.round(dabeiMin)));

/** Taugt der Satz des Modells für die Benachrichtigung? Nicht leer, nicht zu lang, ohne Anführungszeichen drumherum. */
export function satzOk(roh: unknown): string | null {
  const s = String(roh ?? "").replace(/\s+/g, " ").trim().replace(/^["„“'»]+|["“”'«]+$/g, "");
  return s.length >= 8 && s.length <= 220 ? s : null;
}

// ── Abends und im Gespräch: die Fakten und das Urteil ───────────────────────

/** Die Fakten eines Tages als Text. `ueblich`: Minuten eines üblichen Tages (0 = noch keiner). */
export function faktenText(b: Tagesbild, ueblich: number): string {
  const lange = b.lange ? spr`${b.lange === 1 ? spr`ein Stück` : spr`${b.lange} Stücke`} ab ${LANG_MIN} Minuten (zusammen ${dauer(b.langeMinuten)}, das längste ${dauer(b.laengstes)})`
    : spr`kein Stück ab ${LANG_MIN} Minuten (das längste ${dauer(b.laengstes)})`;
  const pausen = b.pausen === 0 ? spr`keine Pause` : b.pausen === 1 ? spr`eine Pause` : spr`${b.pausen} Pausen`;
  // dauer() endet immer auf „Min.“ oder „Std.“: kein zweiter Punkt dahinter
  return spr`${dauer(b.minuten)}, davon ${lange}, ${pausen}.${ueblich ? spr` Ein üblicher Tag: ${dauer(ueblich)}` : ""}`;
}

/** Der Block, den das Modell im Gespräch sieht (auskunft.ts), damit es auf „Hab ich heute gut gearbeitet?“ antworten kann. Leer, wenn
 * heute kein Fühler etwas gemeldet hat. Er steht hinten in der Eingabe: Er ändert sich jede Minute. */
export function gespraechText(b: Tagesbild, ueblich: number, jetzt: number, erledigt: { anzahl: number; punkte: number; ueblich: number } | null): string {
  if (!b.minuten) return "";
  const dabei = b.dabeiSeit !== null ? ` Gerade seit ${Math.round((jetzt - b.dabeiSeit) / MIN)} Minuten am Stück dabei.` : " Gerade nicht am Rechner.";
  const fertig = erledigt ? ` Erledigt heute: ${erledigt.anzahl === 1 ? "eine Sache" : `${erledigt.anzahl} Dinge`}, ${erledigt.punkte} Punkte${erledigt.ueblich ? ` (ein üblicher Tag: ${erledigt.ueblich})` : ""}.` : "";
  return `AM RECHNER HEUTE (von Alfreds Fühler gemessen, bis jetzt): ${faktenText(b, ueblich).replace("Ein üblicher Tag:", "Ein üblicher ganzer Tag:")}${dabei}${fertig}\n\n`;
}

export const URTEIL_FRAGE = () => fest`Du bist Alfred, ${charakter()}. Sag Kim am Abend ehrlich in einem Satz (höchstens 30 Wörter), ob er heute gut gearbeitet hat, gemessen an seinem üblichen Tag. Grundlage sind nur die ANGABEN: Zeit am Rechner, lange Stücke am Stück (Fokus), Pausen und was er erledigt hat (Punkte). Wiege beides, Zeit am Stück und Erledigtes.
War der Tag schwach, sag das klar und freundlich, ohne Vorwurf, ohne Spott und ohne Schuld, und schlag für morgen eine Kleinigkeit vor, die aus den ANGABEN folgt (etwa ein langes Stück am Vormittag, zwischendurch eine Pause, eine wichtige Sache zuerst). War er gut, sag es ohne Übertreibung. Du duzt Kim, auch als Butler: „du“, nie „Sie“.
Antworte als JSON in einer Zeile: {"urteil":"…"}`;
export const URTEIL_SCHEMA = { type: "object", properties: { urteil: { type: "string" } }, required: ["urteil"] };

export function urteilAngaben(b: Tagesbild, ueblich: number, erledigt: { anzahl: number; punkte: number; ueblich: number } | null): string {
  return [`HEUTE AM RECHNER: ${dauer(b.minuten)}`,
    `STÜCKE AB ${LANG_MIN} MINUTEN: ${b.lange}${b.lange ? `, zusammen ${dauer(b.langeMinuten)}` : ""}, das längste ${dauer(b.laengstes)}`,
    `PAUSEN: ${b.pausen}`,
    ueblich ? `EIN ÜBLICHER TAG AM RECHNER: ${dauer(ueblich)}` : "EIN ÜBLICHER TAG AM RECHNER: noch nicht bekannt",
    erledigt ? `ERLEDIGT HEUTE: ${erledigt.anzahl} ${erledigt.anzahl === 1 ? "Sache" : "Dinge"}, ${erledigt.punkte} Punkte` : "",
    erledigt?.ueblich ? `EIN ÜBLICHER TAG BEI DEN PUNKTEN: ${erledigt.ueblich}` : ""].filter(Boolean).join("\n");
}

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ── Der Fühler für Linux: das Einrichtungsskript ────────────────────────────

/** Die Adresse, unter der ein Rechner Alfred erreicht hat (aus dem Host der Anfrage), oder null, wenn sie nicht nach einer Adresse aussieht. */
export function adresseAus(host: string | undefined): string | null {
  const h = String(host ?? "").trim();
  return /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(h) || /^\[[0-9A-Fa-f:]+\](:\d{1,5})?$/.test(h) ? `http://${h}` : null;
}

/** Das Skript, das `curl … | sh` ausführt: Es legt den Fühler, seinen Zugang (nur für den Benutzer lesbar) und einen systemd-Dienst
 * für den Benutzer an, startet ihn und schickt einen Probe-Puls. `py`: der Fühler selbst (worker/fuehler/linux/fuehler.py). Alles
 * steht in Heredocs mit Anführungszeichen: Die Shell setzt darin nichts ein. */
export function einrichtungsSkript(adresse: string, schluessel: string, py: string): string {
  if (!/^[A-Za-z0-9_-]{16,}$/.test(schluessel)) throw new Error(spr`Schlüssel ungültig`);
  if (!adresseAus(adresse.replace(/^http:\/\//, ""))) throw new Error(spr`Adresse ungültig`);
  if (/^ALFRED_(FUEHLER|ZUGANG)$/m.test(py)) throw new Error("Der Fühler enthält ein Heredoc-Ende");
  return `#!/bin/sh
# Alfreds Fühler für Linux: meldet einmal in der Minute, ob an diesem Rechner gerade jemand arbeitet. Nur das: keine Fenster,
# keine Programme, keine Inhalte. Entfernen: systemctl --user disable --now alfred-fuehler.service, dann die drei Orte unten löschen.
set -eu
command -v python3 >/dev/null 2>&1 || { echo "${spr`Für den Fühler braucht es python3. Bitte installieren und den Befehl noch einmal ausführen.`}" >&2; exit 1; }
command -v systemctl >/dev/null 2>&1 || { echo "${spr`Dieser Rechner hat kein systemd. Den Fühler gibt es bisher nur mit systemd.`}" >&2; exit 1; }
ORT="\${XDG_DATA_HOME:-$HOME/.local/share}/alfred-fuehler"
KONF="\${XDG_CONFIG_HOME:-$HOME/.config}/alfred-fuehler"
DIENSTE="\${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$ORT" "$KONF" "$DIENSTE"
umask 077
cat > "$KONF/zugang.json" <<'ALFRED_ZUGANG'
${JSON.stringify({ adresse, schluessel, ...(englisch() ? { sprache: "en" } : {}) })}
ALFRED_ZUGANG
chmod 600 "$KONF/zugang.json"
umask 022
cat > "$ORT/fuehler.py" <<'ALFRED_FUEHLER'
${py.replace(/\n+$/, "")}
ALFRED_FUEHLER
printf '%s\\n' '[Unit]' 'Description=Alfreds Fühler: meldet, ob an diesem Rechner gearbeitet wird' '' '[Service]' \\
  "ExecStart=/usr/bin/env python3 \\"$ORT/fuehler.py\\"" 'Restart=on-failure' 'RestartSec=30' 'RestartPreventExitStatus=3' '' \\
  '[Install]' 'WantedBy=default.target' > "$DIENSTE/alfred-fuehler.service"
systemctl --user daemon-reload
systemctl --user enable alfred-fuehler.service >/dev/null 2>&1
systemctl --user restart alfred-fuehler.service
python3 "$ORT/fuehler.py" --probe || true
`;
}

/** Das Einrichtungsskript mit dem Fühler aus worker/fuehler/linux/. Erst hier gelesen: Ohne die Datei (etwa in einer Probe) läuft der
 * Rest von Alfred weiter. */
export function linuxSkript(adresse: string, schluessel: string): string {
  return einrichtungsSkript(adresse, schluessel, readFileSync(new URL("../fuehler/linux/fuehler.py", import.meta.url), "utf8"));
}

// ── Aus der Datenbank ───────────────────────────────────────────────────────

const abdruck = (schluessel: string) => createHash("sha256").update(schluessel).digest("hex");

export type Geraet = { id: number; name: string };

/** Das Gerät zu einem Schlüssel, oder null. Verglichen wird der Abdruck, in gleicher Zeit (wie der Schlüssel der Brett-Tür). */
export async function geraetZu(schluessel: string | null | undefined): Promise<Geraet | null> {
  const s = String(schluessel ?? "").trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(s)) return null;
  const ist = Buffer.from(abdruck(s));
  const alle = (await db.query("SELECT id, name, abdruck FROM fuehler")).rows as { id: number; name: string; abdruck: string }[];
  let treffer: Geraet | null = null;
  for (const g of alle) {
    const soll = Buffer.from(g.abdruck);
    if (soll.length === ist.length && timingSafeEqual(soll, ist)) treffer = { id: g.id, name: g.name };
  }
  return treffer;
}

/** „Rechner verbinden“: ein neuer Schlüssel. Er steht nur einmal in der Antwort, gespeichert wird sein Abdruck. */
export async function neu(): Promise<{ id: number; schluessel: string }> {
  const schluessel = randomBytes(24).toString("base64url");
  const id = (await db.query("INSERT INTO fuehler (abdruck) VALUES ($1) RETURNING id", [abdruck(schluessel)])).rows[0].id;
  log(`Am Rechner: neuer Schlüssel für Gerät ${id}`);
  return { id, schluessel };
}

/** Ein Gerät trennen: Sein Schlüssel gilt nicht mehr, der Fühler hört beim nächsten Puls von selbst auf. Seine Zeiten bleiben. */
export async function trennen(roh: unknown) {
  const id = Number(roh);
  if (!Number.isInteger(id)) throw new Error(spr`Dieses Gerät gibt es nicht.`);
  await db.query("DELETE FROM fuehler WHERE id = $1", [id]);
  log(`Am Rechner: Gerät ${id} getrennt`);
  return lage();
}

/** Alles löschen: alle Zeiten, alle Geräte, alle Hinweise. */
export async function allesLoeschen() {
  await db.query("DELETE FROM am_rechner");
  await db.query("DELETE FROM fuehler");
  await merkerSetzen("am_rechner", { ...OHNE_HINWEIS });
  bereit = null;
  log("Am Rechner: alles gelöscht");
  return lage();
}

const WIE: Record<string, string> = { gnome: spr`misst über GNOME`, screensaver: spr`misst über KDE`, x11: spr`misst über X11`, loginctl: spr`misst nur grob (loginctl)` };

/** Für die Karte auf der Einrichtungsseite: die Geräte und die Zeit von heute (die steht nur dort, nicht an der Wand). */
export async function lage(jetzt = Date.now()) {
  const g = (await db.query(`SELECT id, name, wie, extract(epoch FROM zuletzt) * 1000 AS zuletzt, extract(epoch FROM aktiv_um) * 1000 AS aktiv_um
    FROM fuehler ORDER BY id`)).rows as { id: number; name: string; wie: string; zuletzt: number | null; aktiv_um: number | null }[];
  const bild = tagesbild(await spannenAm(heute(new Date(jetzt))), jetzt);
  const stand = (x: typeof g[number]) => {
    if (!x.zuletzt) return spr`wartet auf die erste Meldung`;
    const z = Number(x.zuletzt);
    if (jetzt - z < 3 * MIN) return x.aktiv_um && jetzt - Number(x.aktiv_um) < 2 * MIN ? spr`verbunden, gerade aktiv` : spr`verbunden, gerade Pause`;
    const d = new Date(z);
    return spr`zuletzt gemeldet ${heute(d) === heute(new Date(jetzt)) ? spr`heute` : spr`am ${heute(d).slice(8, 10)}.${heute(d).slice(5, 7)}.`} um ${uhrzeit(d)}`;
  };
  return {
    da: g.some((x) => x.zuletzt),
    geraete: g.map((x) => ({ id: x.id, name: x.name || spr`Neuer Rechner`, wie: x.zuletzt ? WIE[x.wie] ?? spr`kann nicht messen, ob jemand da ist` : "",
      stand: stand(x), wartet: !x.zuletzt })),
    heute: bild.minuten ? dauer(bild.minuten) : null,
  };
}

/** Die Spannen von Anfang des Tages `vonTag` bis vor den Tag `bisTag`. */
async function spannenZwischen(vonTag: string, bisTag: string): Promise<Spanne[]> {
  const r = (await db.query(`SELECT extract(epoch FROM von) * 1000 AS von, extract(epoch FROM bis) * 1000 AS bis FROM am_rechner
    WHERE bis >= $1 AND von < $2`, [ortszeit(vonTag), ortszeit(bisTag)])).rows as { von: string; bis: string }[];
  return r.map((x) => ({ von: Number(x.von), bis: Number(x.bis) }));
}

/** Spannen auf einen Tag beschnitten. */
export function amTag(spannen: Spanne[], tag: string): Spanne[] {
  const von = ortszeit(tag).getTime(), bis = ortszeit(plusTage(tag, 1)).getTime();
  return spannen.filter((x) => x.bis >= von && x.von < bis).map((x) => ({ von: Math.max(von, x.von), bis: Math.min(bis, x.bis) }));
}

const spannenAm = async (tag: string) => amTag(await spannenZwischen(tag, plusTage(tag, 1)), tag);

/** Minuten am Rechner je Tag, für die `tage` Tage vor `tag` (eine Abfrage für alle). */
async function minutenDavor(tag: string, tage = 14): Promise<number[]> {
  const alle = await spannenZwischen(plusTage(tag, -tage), tag);
  return Array.from({ length: tage }, (_, i) => tagesbild(amTag(alle, plusTage(tag, -(i + 1)))).minuten);
}

let aufgeraeumt = "";
/** Einmal am Tag: Zeitspannen älter als AUFBEWAHREN_TAGE weg, und Schlüssel, die nie benutzt wurden, nach einem Tag. */
async function aufraeumen(tag: string) {
  if (aufgeraeumt === tag) return;
  aufgeraeumt = tag;
  await db.query(`DELETE FROM am_rechner WHERE bis < now() - make_interval(days => $1)`, [AUFBEWAHREN_TAGE]);
  await db.query(`DELETE FROM fuehler WHERE zuletzt IS NULL AND angelegt < now() - interval '1 day'`);
}

/** Ein Hinweis, den das Modell geschrieben hat und der mit dem nächsten Puls auf den Bildschirm kommt. */
let bereit: { satz: string; um: number } | null = null;
let schreibt = false;
const zuletztGesagt: string[] = [];

const kurz = (w: unknown, n: number) => String(w ?? "").replace(/[\x00-\x1f\x7f]+/g, " ").trim().slice(0, n);

/** Ein Puls von einem Fühler. Zurück: `hinweis`, wenn einer bereitliegt (der Fühler zeigt ihn als Benachrichtigung). */
export async function puls(g: Geraet, b: Record<string, unknown>, jetzt = Date.now()): Promise<{ ok: true; hinweis?: string }> {
  // Ein gesperrter Bildschirm ist immer Pause, auch wenn ein fremder Fühler „aktiv“ dazu meldet
  const aktiv = b.aktiv === true && b.gesperrt !== true;
  const leer = b.leerlauf_s === null || b.leerlauf_s === undefined ? null : Number(b.leerlauf_s);
  const leerlauf = leer !== null && Number.isFinite(leer) && leer >= 0 ? leer : null;
  const tag = heute(new Date(jetzt));
  await aufraeumen(tag).catch((e) => log("Am Rechner, aufräumen:", (e as Error).message));
  await db.query(`UPDATE fuehler SET zuletzt = $2, name = coalesce(nullif($3, ''), name), wie = $4, art = coalesce(nullif($5, ''), art),
    aktiv_um = CASE WHEN $6 THEN $2 ELSE aktiv_um END WHERE id = $1`,
    [g.id, new Date(jetzt), kurz(b.geraet, 60), kurz(b.wie, 20), kurz(b.art, 20), aktiv]);
  const letzte = (await db.query(`SELECT id, extract(epoch FROM von) * 1000 AS von, extract(epoch FROM bis) * 1000 AS bis FROM am_rechner
    WHERE fuehler_id = $1 ORDER BY bis DESC LIMIT 1`, [g.id])).rows[0] as { id: string; von: string; bis: string } | undefined;
  const p = pulsSpanne(letzte ? { von: Number(letzte.von), bis: Number(letzte.bis) } : null, jetzt, aktiv, leerlauf);
  if (p && !p.neu && letzte) await db.query("UPDATE am_rechner SET bis = $2 WHERE id = $1", [letzte.id, new Date(p.spanne.bis)]);
  else if (p) await db.query("INSERT INTO am_rechner (fuehler_id, von, bis) VALUES ($1, $2, $3)", [g.id, new Date(p.spanne.von), new Date(p.spanne.bis)]);

  if (aktiv) await hinweisPruefen(tag, jetzt).catch((e) => log("Am Rechner, Hinweis:", (e as Error).message));
  // Ein Hinweis, der bereitliegt, geht an den Rechner, an dem gerade jemand ist. Nach zehn Minuten ist er veraltet
  if (bereit && jetzt - bereit.um > 10 * MIN) bereit = null;
  if (aktiv && bereit) {
    const satz = bereit.satz;
    bereit = null;
    log("Am Rechner: Hinweis auf dem Bildschirm");
    return { ok: true, hinweis: satz };
  }
  return { ok: true };
}

/** Ist ein Hinweis fällig? Dann merkt Alfred ihn sich gleich (so kommt er nicht doppelt) und lässt das Modell im Hintergrund den Satz
 * schreiben. Er kommt mit dem nächsten Puls auf den Bildschirm, auf Stufen mit `laut` auch ans Sprachgerät. Tagsüber wie das
 * Anstupsen (VON bis BIS) und nicht während eines Termins. */
async function hinweisPruefen(tag: string, jetzt: number) {
  const n = stufe();
  if (!regelFuer(n) || schreibt || bereit || await angehalten()) return;
  const zeit = uhrzeit(new Date(jetzt));
  if (zeit < VON || zeit >= BIS) return;
  const bild = tagesbild(await spannenAm(tag), jetzt);
  const z = { ...OHNE_HINWEIS, ...((await merkerLesen<HinweisZustand>("am_rechner")) ?? {}) };
  const art = hinweisFaellig(n, z, bild.dabeiSeit, bild.anfang, jetzt);
  if (!art) return;
  if (imTermin((await termineHeute(new Date(jetzt))) ?? [], jetzt)) return;
  await merkerSetzen("am_rechner", gemerkt(z, art, jetzt));
  schreibt = true;
  void satzSchreiben(art, (jetzt - bild.dabeiSeit!) / MIN, bild.minuten, zeit, STUFEN[n].laut).finally(() => { schreibt = false; });
}

async function satzSchreiben(art: Art, dabeiMin: number, heuteMin: number, uhr: string, laut: boolean) {
  let satz: string | null = null;
  try {
    const wissen = (await fuerAntwort("Schreibtisch Stehtisch Sitzen Stehen Trinken Pause Bewegung")).map((w) => w.text);
    const r = await denkenImHintergrund<{ satz?: string }>(HINWEIS_FRAGE(), hinweisAngaben(art, dabeiMin, heuteMin, uhr, wissen, zuletztGesagt),
      HINWEIS_SCHEMA, 60, 120, 2, 0.8);
    satz = satzOk(r?.satz);
  } catch (e) { log("Am Rechner, Satz:", (e as Error).message); }
  if (satz) { zuletztGesagt.push(satz); if (zuletztGesagt.length > 4) zuletztGesagt.shift(); }
  const text = satz ?? ersatz(art, dabeiMin);
  bereit = { satz: text, um: Date.now() };
  // Im Protokoll nur die Art, nie der Satz
  log(`Am Rechner: Hinweis (${art}) ${satz ? "geschrieben" : "als Ersatz"}`);
  if (laut) await sagen(text);
}

/** Am Sprachgerät sagen, wenn es frei ist. Die Stimme wird erst hier geladen (wie in belohnung.ts): sprache.ts hängt über
 * einrichten.ts an vielem, was diese Datei mitlädt. */
async function sagen(satz: string) {
  const [satellit, sprache, { fuersOhr }] = await Promise.all([import("./satellit.ts"), import("./sprache.ts"), import("./sprechweise.ts")]);
  if (!satellit.lage().da) return;
  try { satellit.ansageLegen(satz, sprache.wav(await sprache.sprechen(fuersOhr(satz))).toString("base64")); }
  catch (e) { log("Am Rechner, Sprachgerät:", (e as Error).message); }
}

/** Die Punkte des Tages (belohnung.ts), oder null. */
async function erledigtHeute(tag: string, jetzt: Date) {
  try { const t = await tagesstand(tag, jetzt); return { anzahl: t.anzahl, punkte: t.punkte, ueblich: t.ueblich }; }
  catch { return null; }
}

/** Für das Gespräch (auskunft.ts): die Fakten von heute bis jetzt, oder "". */
export async function gespraechBlock(tag = heute(), jetzt = new Date()): Promise<string> {
  try {
    const bild = tagesbild(await spannenAm(tag), jetzt.getTime());
    if (!bild.minuten) return "";
    return gespraechText(bild, ueblicheMinuten(await minutenDavor(tag)), jetzt.getTime(), await erledigtHeute(tag, jetzt));
  } catch (e) {
    log("Am Rechner, Gespräch:", (e as Error).message);
    return "";
  }
}

/** Für den Abendrückblick (tagesplan.ts): die Fakten des Tages und ein ehrliches Urteil des Modells, als HTML für Telegram. Leer, wenn
 * heute kein Fühler etwas gemeldet hat. Antwortet das Modell nicht, bleiben die Fakten allein. */
export async function abendText(tag = heute(), jetzt = new Date()): Promise<string> {
  try {
    const bild = tagesbild(await spannenAm(tag));
    if (!bild.minuten) return "";
    const ueblich = ueblicheMinuten(await minutenDavor(tag));
    const erledigt = await erledigtHeute(tag, jetzt);
    let urteil: string | null = null;
    try {
      const r = await denkenImHintergrund<{ urteil?: string }>(URTEIL_FRAGE(), `ANGABEN\n${urteilAngaben(bild, ueblich, erledigt)}`, URTEIL_SCHEMA, 90, 160, 2, 0.4);
      urteil = satzOk(r?.urteil);
    } catch (e) { log("Am Rechner, Urteil:", (e as Error).message); }
    return spr`🖥 Am Rechner heute ${html(faktenText(bild, ueblich))}${urteil ? `\n${html(urteil)}` : ""}`;
  } catch (e) {
    log("Am Rechner, Abend:", (e as Error).message);
    return "";
  }
}
