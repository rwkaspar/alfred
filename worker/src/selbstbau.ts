// Alfred baut an sich selbst. Fehlt ihm etwas, soll niemand dafür programmieren können müssen.
//
// Der Weg in drei Stufen:
// 1. Kann Alfred etwas nicht, sagt er es und legt einen Bauwunsch an (hier). Die Fähigkeit steht allgemein darin, ohne Namen, Beträge oder
// Inhalte. Eine eigene, enge Frage ans Modell zieht Einzelheiten heraus und sagt, ob der Wunsch eine Grenze berührt. Berührt er keine, geht
// er an den Baumeister.
// 2. Der Baumeister, ein eigenes Programm auf dem Rechner, das im Paket noch nicht dabei ist, lässt Claude Code die Änderung in einem
// abgeschotteten Container bauen, der nur den
// Code sieht. Danach prüft er selbst, ohne Claude zu vertrauen: alle Tests, keine Datei mit Alfreds Grenzen, nichts Neues, das nach draußen
// geht, und ein Probelauf mit leerer Datenbank ohne Internet.
// 3. Kim bekommt „Ich kann jetzt …“ mit „Einspielen“, danach „Zurücknehmen“. Fest: Alfred ändert nie seine eigenen Grenzen (zahlen,
// löschen, zusagen, an Fremde senden, Daten nach draußen). Was eine berührt, baut er nicht selbst, darüber entscheidet Kim.
//
// Alfred und der Baumeister reden nur über die Tabelle `bauwunsch`: Alfred trägt ein, was Kim drückt, der Baumeister trägt ein, was dabei
// herauskam, und Alfred sagt es Kim (bauMelden). So braucht der Baumeister keinen Zugang zu Telegram.
import { abstand, db, fest, log, merkerLesen, vektoren, spr } from "./grundlagen.ts";
import { denken } from "./denker.ts";
import { chatId, erreichbar, h, senden, telegramBereit, type Taste } from "./telegram.ts";
import { merken } from "./verlauf.ts";

/** Die Grenzen, die Alfred nie selbst ändert, in Kims Worten. Die Schlüssel sind die Wörter der Auswahl in der Rückfrage. */
export const GRENZEN = {
  bezahlen: spr`Geld ausgeben`,
  loeschen: spr`etwas löschen`,
  zusagen: spr`für dich etwas zusagen`,
  senden: spr`von selbst an andere Menschen schreiben`,
  weitergeben: spr`deine Daten nach draußen geben`,
} as const;
export type Grenze = keyof typeof GRENZEN;
const istGrenze = (x: unknown): x is Grenze => typeof x === "string" && Object.hasOwn(GRENZEN, x);

const SYSTEM = fest`Du prüfst Bauwünsche für Alfred, Kims Organisationshilfe. Ein Bauwunsch geht an einen Programmierer außerhalb von Kims Zuhause. Antworte nur mit JSON in einer Zeile.`;

/** Die enge Rückfrage zu einem Bauwunsch. Erst der allgemeine Satz, dann die Grenze (Ollama schreibt die Felder im Alphabet). */
export const BAU_FRAGE = (satz: string, faehigkeit: string) => fest`Kim hat zu Alfred gesagt: „${satz}“
Alfred kann das noch nicht und will es lernen. Er hat sich dafür notiert: „${faehigkeit}“
"allgemein": was Alfred dafür können müsste, als kurze, allgemeine Fähigkeit ohne Einzelheiten aus Kims Leben. Keine Namen von Menschen, Firmen, Orten, Vereinen oder Geräten, keine Adressen, Beträge, Daten, Uhrzeiten oder Inhalte: Statt eines Namens steht "eine bestimmte Person", "eine bestimmte Firma" und so weiter. Höchstens fünfzehn Wörter, als Tätigkeit ("Musik am Sprachgerät abspielen").
"grenze": "keine", wenn Alfred dafür nur selbst etwas lesen, merken, ausrechnen oder Kim etwas sagen muss. Sonst die Grenze, die es berührt: "bezahlen" (Geld ausgeben, überweisen, bestellen), "loeschen" (Mails, Dokumente, Termine oder Dateien löschen), "zusagen" (für Kim zusagen, absagen, buchen oder unterschreiben), "senden" (von selbst an andere Menschen als Kim schreiben), "weitergeben" (Kims Daten an einen Dienst im Internet geben).`;
const BAU_SCHEMA = {
  type: "object",
  properties: { allgemein: { type: "string" }, grenze: { type: "string", enum: ["keine", ...Object.keys(GRENZEN)] } },
  required: ["allgemein", "grenze"],
};

const WORTE_SYSTEM = fest`Du beurteilst Bitten an Alfred, einen Sprachassistenten. Antworte nur mit JSON in einer Zeile.`;
/** Eine eigene, enge Frage vor dem Bauwunsch: Reicht schon Alfreds Antwort? Auf „Doch, bitte, mach es trotzdem“ nach einem
 * Muhgeräusch rief das Modell nach einer neuen Fähigkeit „Tiergeräusche abspielen“. Als Feld in der Bau-Frage half das nicht (dort steht
 * schon, dass Alfred es nicht kann, und das Modell glaubte es), als eigene Frage mit dem Wechsel davor sagte sie 18 von 18 richtig. */
export const WORTE_FRAGE = (satz: string, davor = "") => fest`${davor ? `Davor im Gespräch:\n${davor}\n\n` : ""}Kim sagt jetzt zu Alfred: „${satz}“
Was Alfred antwortet, spricht seine Stimme laut aus. Mit Worten kann er also alles: etwas sagen oder erklären, einen Laut oder ein Geräusch nachmachen, einen Reim aufsagen, einen Witz erzählen.
"reicht": "ja", wenn Alfreds Antwort selbst schon das ist, was Kim will. "nein", wenn dafür außerhalb der Antwort etwas geschehen müsste: später, sobald etwas eintritt, an einem Gerät, eine Aufnahme oder Musik abspielen, in einem anderen Programm.`;
const WORTE_SCHEMA = { type: "object", properties: { reicht: { type: "string", enum: ["ja", "nein"] } }, required: ["reicht"] };

/** So nah müssen zwei Wünsche beieinander liegen (1 − Kosinus, bge-m3), damit es derselbe ist. Gemessen mit erfundenen Sätzen. */
export const GLEICH = 0.12;

/** Ein Satz als Fähigkeit: ohne Anführungszeichen und Schlusspunkt, vorn groß, höchstens 160 Zeichen. */
export function satzForm(roh: unknown): string {
  const t = String(roh ?? "").replace(/\s+/g, " ").replace(/^["„“'»«\s]+|["„“'»«\s.!]+$/g, "").trim().slice(0, 160);
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}

const normal = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Wann der Baumeister sich zuletzt gemeldet hat. Ohne ihn kann Alfred Wünsche nur notieren, nicht bauen. */
export async function baumeisterDa(jetzt = Date.now()): Promise<boolean> {
  const z = await merkerLesen<{ um?: string }>("baumeister").catch(() => null);
  return !!z?.um && jetzt - Date.parse(z.um) < 10 * 60_000;
}

/** Was Alfred sagt, wenn ihm etwas fehlt. Kurz und ohne Begründung. Läuft ein Baumeister, wird gleich gebaut, ohne
 * Knopf: Hinaus an Claude gehen nur dieser Satz ohne Kims Daten und Alfreds Code. In Betrieb geht es weiter erst mit Kims „Einspielen“. */
export function lerntText(bauen: boolean): string {
  return bauen ? spr`Dafür fehlt mir noch eine Fähigkeit. Ich baue sie mir gerade, das dauert ein paar Minuten. Ich sag dir Bescheid.`
    : spr`Dafür fehlt mir noch eine Fähigkeit. Ich habe sie mir vorgemerkt.`;
}

export const grenzeText = (g: Grenze) => spr`Das mache ich nicht, dafür müsste ich ${GRENZEN[g]}. Das bleibt bei dir.`;

type Zeile = { id: number; text: string; stand: string; grund: string };

/** Ein Wunsch, den es schon gibt: gleich geschrieben oder dem Sinn nach (Vektoren). Bereits eingespielte zählen nicht, dann ist es etwas Neues. */
async function gleicherWunsch(text: string): Promise<Zeile | null> {
  const alle = (await db.query("SELECT id, text, stand, grund FROM bauwunsch WHERE stand NOT IN ('grenze', 'eingespielt') ORDER BY id DESC LIMIT 30")).rows as Zeile[];
  if (!alle.length) return null;
  const genau = alle.find((z) => normal(z.text) === normal(text));
  if (genau) return genau;
  try {
    const [neu, ...alt] = await vektoren([text, ...alle.map((z) => z.text)]);
    let best: Zeile | null = null, nah = GLEICH;
    for (let i = 0; i < alt.length; i++) { const a = abstand(neu, alt[i]); if (a <= nah) { nah = a; best = alle[i]; } }
    return best;
  } catch (e) { log("Bauwunsch, Vergleich:", (e as Error).message); return null; }
}

/** Was Alfred sagt, wenn es den Wunsch schon gibt und er gerade nicht angeboten wird. */
export function schonDa(z: Zeile): string | null {
  switch (z.stand) {
    case "bauen": case "baut": return spr`Das lerne ich gerade. Ich melde mich, sobald es fertig ist.`;
    case "fertig": return spr`Das habe ich schon gebaut. Es wartet auf dein „Einspielen“.`;
    case "einspielen": return spr`Das spiele ich gerade ein.`;
    case "zuruecknehmen": return spr`Das nehme ich gerade zurück, wie du wolltest.`;
    case "geht_nicht": return spr`Das kann ich mir nicht allein beibringen, das baut Claude mit dir.`;
    default: return null;
  }
}

const vomGeraet = (kanal: string) => kanal === "geraet" || kanal === "sprache";

/** Das Werkzeug „neue_faehigkeit“ (kern.ts): Alfred kann etwas nicht und will es lernen. Gibt Alfreds Antwort zurück, im Chat und in
 * Telegram gleich mit den Tasten. Vom Sprachgerät geht das Angebot nach Telegram (oder auf die Chat-Seite), gesagt wird nur, wo es liegt. */
/** `sofort`: Die Antwort selbst ist schon, was Kim will. Dann gibt es keinen Wunsch, und das Modell antwortet selbst (kern.ts). Nur
 * einmal je Satz (`zweites`): Ruft das Modell danach wieder nach der Fähigkeit, gilt sein Wort. */
export async function bauwunsch(faehigkeit: string, satz: string, kanal: string, davor = "", zweites = false): Promise<{ text: string; tasten?: Taste[][]; sofort?: boolean }> {
  const roh = satzForm(faehigkeit);
  if (!roh) return { text: spr`Das kann ich noch nicht.` };
  let text = roh, grenze: Grenze | null = null;
  try {
    if (!zweites) {
      const w = await denken<{ reicht?: string }>(WORTE_SYSTEM, WORTE_FRAGE(satz.slice(0, 400), davor.slice(0, 800)), WORTE_SCHEMA, 30, 40);
      if (w.reicht === "ja") { log("Selbstbau: kein Wunsch, die Antwort selbst reicht"); return { text: "", sofort: true }; }
    }
    const a = await denken<{ allgemein?: string; grenze?: string }>(SYSTEM, BAU_FRAGE(satz.slice(0, 400), roh), BAU_SCHEMA, 45, 120);
    text = satzForm(a.allgemein) || roh;
    grenze = istGrenze(a.grenze) ? a.grenze : null;
  } catch (e) { log("Bauwunsch, Rückfrage:", (e as Error).message); }
  if (grenze) {
    const id = (await db.query("INSERT INTO bauwunsch (text, stand, grenze) VALUES ($1, 'grenze', $2) RETURNING id", [text, grenze])).rows[0].id;
    log(`Selbstbau: Wunsch ${id} berührt eine Grenze (${grenze}), nicht angeboten`);
    return { text: grenzeText(grenze) };
  }
  const alt = await gleicherWunsch(text);
  const schon = alt && schonDa(alt);
  if (schon) return { text: schon };
  // Ist der Baumeister da, geht der Bau gleich los. Sonst bleibt der Wunsch vorgemerkt
  const bereit = await baumeisterDa(), stand = bereit ? "bauen" : "angeboten";
  const id: number = alt
    ? (await db.query("UPDATE bauwunsch SET stand = $2, anzahl = anzahl + 1, grund = '', hinweis = '', gemeldet = true, geaendert = now() WHERE id = $1 RETURNING id", [alt.id, stand])).rows[0].id
    : (await db.query("INSERT INTO bauwunsch (text, stand) VALUES ($1, $2) RETURNING id", [text, stand])).rows[0].id;
  log(`Selbstbau: Wunsch ${id} ${alt ? "noch einmal, " : ""}${bereit ? "wird gebaut" : "vorgemerkt (ohne Baumeister)"}`);
  return { text: lerntText(bereit) };
}

/** Eine Nachricht an Kim: in Telegram, sonst auf der Chat-Seite. Gibt zurück, wo sie steht. */
async function zustellen(text: string, tasten?: Taste[][]): Promise<string> {
  if (erreichbar()) {
    try { await senden(text, tasten); return telegramBereit() && chatId() ? spr`in Telegram` : spr`in der App`; } catch (e) { log("Selbstbau, Telegram:", (e as Error).message); }
  }
  await merken("alfred", text, tasten, "seite", false);
  return spr`auf die Chat-Seite`;
}

// ── Kims Tasten ──

const TASTEN: Record<string, { von: string[]; nach: string; quittung: string; baumeister: boolean }> = {
  b: { von: ["angeboten", "nein", "gescheitert", "verworfen", "zurueckgenommen"], nach: "bauen", baumeister: true,
    quittung: spr`Ich baue es noch einmal 🔧 Ich melde mich.` },
  bx: { von: ["angeboten"], nach: "nein", baumeister: false, quittung: spr`Gut, dann nicht.` },
  be: { von: ["fertig"], nach: "einspielen", baumeister: true, quittung: spr`Spiele es ein ▶️ Ich bin gleich etwa eine Minute weg und melde mich danach.` },
  bv: { von: ["fertig"], nach: "verworfen", baumeister: false, quittung: spr`Verworfen. Es bleibt alles, wie es war.` },
  bz: { von: ["eingespielt"], nach: "zuruecknehmen", baumeister: true, quittung: spr`Nehme es zurück ↩️ Ich melde mich gleich.` },
};
export const istBauTaste = (kuerzel: string) => Object.hasOwn(TASTEN, kuerzel);

/** Eine Taste unter einem Bauwunsch. `ok`: Der Stand hat sich geändert (dann verschwinden die Tasten). */
export async function bauTaste(kuerzel: string, id: number): Promise<{ ok: boolean; quittung: string } | null> {
  const t = TASTEN[kuerzel];
  if (!t || !Number.isInteger(id)) return null;
  if (t.baumeister && !(await baumeisterDa())) return { ok: false, quittung: spr`Der Baumeister läuft auf diesem Rechner gerade nicht. Versuch es später noch einmal.` };
  const r = await db.query("UPDATE bauwunsch SET stand = $2, hinweis = '', grund = '', gemeldet = true, geaendert = now() WHERE id = $1 AND stand = ANY($3) RETURNING id",
    [id, t.nach, t.von]);
  if (r.rowCount) { log(`Selbstbau: Wunsch ${id}, entschieden: ${t.nach}`); return { ok: true, quittung: t.quittung }; }
  const jetzt = (await db.query("SELECT stand FROM bauwunsch WHERE id = $1", [id])).rows[0]?.stand as string | undefined;
  return jetzt ? { ok: true, quittung: spr`Das ist schon erledigt.` } : null;
}

// ── Was dabei herauskam ──

type Stand = { id: number; text: string; stand: string; grund: string; bericht: string; hinweis: string };

/** Die Nachricht zu einem neuen Stand, den der Baumeister eingetragen hat. */
export function meldung(w: Stand): { text: string; tasten?: Taste[][] } | null {
  const id = w.id;
  switch (w.stand) {
    // Kurz: was Alfred jetzt kann, und ein Knopf. Was geprüft wurde, steht im Bericht des Baumeisters
    case "fertig": return {
      text: spr`✨ <b>Ich kann jetzt:</b> ${h(w.text)}. Einspielen?`,
      tasten: [[{ text: "▶️ Einspielen", callback_data: `be:${id}` }, { text: "Verwerfen", callback_data: `bv:${id}` }]],
    };
    // Mit Hinweis ist das Zurücknehmen gescheitert: Dann sagt Alfred das, ohne die Taste noch einmal anzubieten
    case "eingespielt": return w.hinweis ? { text: `⚠️ <b>${h(w.text)}:</b> ${h(w.hinweis)}` }
      : { text: spr`✅ Eingespielt. Ab jetzt kann ich: ${h(w.text)}.`, tasten: [[{ text: spr`↩️ Zurücknehmen`, callback_data: `bz:${id}` }]] };
    case "zurueckgenommen": return { text: spr`↩️ Zurückgenommen. Ich bin wieder wie vorher.` };
    // Warum nicht, steht im Grund (bauwunsch.grund): für Claude, nicht für Kim
    case "geht_nicht": return { text: spr`Das kann ich mir nicht allein beibringen: ${h(w.text)}. Das baut Claude mit dir.` };
    case "gescheitert": return {
      text: spr`Der Bau hat nicht geklappt: ${h(w.text)}. Es bleibt alles, wie es war.`,
      tasten: [[{ text: spr`🔁 Noch einmal versuchen`, callback_data: `b:${id}` }]],
    };
    default: return w.hinweis ? { text: `⏳ ${h(w.hinweis)}` } : null;
  }
}

/** Neue Stände an Kim melden (haupt.ts, alle halbe Minute). Auch wenn Alfred angehalten ist: Kim hat den Bau selbst angestoßen. */
export async function bauMelden(): Promise<void> {
  // Den Zeitstempel als Text: Postgres zählt Millionstelsekunden, ein Date in JavaScript nur Tausendstel. Mit dem Date war der
  // Vergleich nie gleich, und Alfred schickte dieselbe Meldung alle 30 Sekunden noch einmal
  const zeilen = (await db.query("SELECT id, text, stand, grund, bericht, hinweis, geaendert::text AS stempel FROM bauwunsch WHERE NOT gemeldet ORDER BY id")).rows;
  for (const w of zeilen) {
    // Erst als gemeldet eintragen, dann senden: Lieber eine Meldung verlieren als dieselbe immer wieder schicken. Nur, wenn der
    // Baumeister inzwischen nichts Neues eingetragen hat
    const r = await db.query("UPDATE bauwunsch SET gemeldet = true WHERE id = $1 AND geaendert::text = $2 AND NOT gemeldet", [w.id, w.stempel]);
    if (!r.rowCount) continue;
    const m = meldung(w as Stand);
    if (m) await zustellen(m.text, m.tasten);
  }
}
