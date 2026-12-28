// Was Kim dem Bot schreibt: Abhaken per Taste oder Antwort, Befehle, und alles andere ist ein Brain Dump.
import { db, env, log, merkerLesen, merkerSetzen, mitName, spr } from "./grundlagen.ts";
import { api, chatId, datei, h, senden, telegramBereit, type Taste } from "./telegram.ts";
import { tagesplanSenden } from "./tagesplan.ts";
import { NICHT_VERSTANDEN, tasteDruecken, verstehen, type Antwort } from "./gespraech.ts";
import { merken } from "./verlauf.ts";
import { Hinweis } from "./einrichten.ts";
import * as sprache from "./sprache.ts";

type Sprachdatei = { file_id: string; duration?: number };
type Nachricht = { message_id: number; date: number; chat: { id: number }; from?: { first_name?: string }; text?: string; voice?: Sprachdatei; audio?: unknown;
  reply_markup?: { inline_keyboard: Taste[][] } };
type Update = { update_id: number; message?: Nachricht; callback_query?: { id: string; data?: string; message?: Nachricht } };

export { HILFE } from "./gespraech.ts";

async function taste(c: NonNullable<Update["callback_query"]>) {
  const r = await tasteDruecken(c.data ?? "", "telegram");
  await api("answerCallbackQuery", { callback_query_id: c.id, text: r ? mitName(r.quittung).slice(0, 190) : spr`Das finde ich nicht mehr.` });
  // Die Tastenzeile dieser Aufgabe entfernen, der Rest bleibt
  if (r && c.message?.reply_markup) {
    const rest = c.message.reply_markup.inline_keyboard.filter((zeile) => !zeile.some((t) => t.callback_data.endsWith(`:${r.id}`)));
    await api("editMessageReplyMarkup", { chat_id: c.message.chat.id, message_id: c.message.message_id, reply_markup: { inline_keyboard: rest } }).catch(() => {});
  }
}

/** Eine Sprachnachricht anhören. Gibt den verstandenen Text zurück, oder "" (dann hat Kim schon eine Antwort). */
async function zuhoeren(v: Sprachdatei, chat: number): Promise<string> {
  if (!(await sprache.lage()).hoeren) {
    await senden(spr`Sprachnachrichten verstehe ich hier noch nicht: Die Spracherkennung läuft nicht. Schreib es mir bitte kurz.`);
    return "";
  }
  if ((v.duration ?? 0) > 120) { await senden(spr`Das ist mir zu lang. Ich höre höchstens zwei Minuten am Stück zu.`); return ""; }
  await api("sendChatAction", { chat_id: chat, action: "typing" }).catch(() => {});
  try {
    const text = await sprache.hoeren(await sprache.oggOpus(await datei(v.file_id)));
    if (!text) await senden(NICHT_VERSTANDEN);
    return text;
  } catch (e) {
    log("Sprachnachricht:", (e as Error).message);
    await senden(e instanceof Hinweis ? e.message : spr`Die Sprachnachricht konnte ich nicht anhören. Schreib es mir bitte kurz.`);
    return "";
  }
}

async function nachricht(m: Nachricht) {
  if (!chatId()) {
    // Noch nicht eingerichtet: merken, wer schreibt. Bestätigt wird auf der Einrichtungsseite, sonst gibt Alfred nichts preis.
    await merkerSetzen("telegram_kandidat", { chat_id: String(m.chat.id), name: (m.from?.first_name ?? "").slice(0, 40), zeit: new Date().toISOString() });
    await senden(spr`Hallo! Fast fertig: Bestätige jetzt auf der Einrichtungsseite, dass du das bist.`, undefined, String(m.chat.id));
    return;
  }
  if (String(m.chat.id) !== chatId()) return; // Fremde bekommen keine Antwort
  if (m.audio) { await senden(spr`Tondateien sortiere ich nicht ein. Eine Sprachnachricht (die Mikrofon-Taste) verstehe ich.`); return; }
  const gesprochen = !!m.voice;
  const text = m.voice ? await zuhoeren(m.voice, m.chat.id) : m.text?.trim();
  if (!text) return;
  const zeile = await merken("du", (gesprochen ? "🎤 " : "") + text, null, "telegram");   // damit die Chat-Seite das ganze Gespräch zeigt
  // Die Notiz wird sofort einsortiert, das dauert: solange „schreibt …“ zeigen
  if (!/^(\/|[1-3]\b)/.test(text)) await api("sendChatAction", { chat_id: m.chat.id, action: "typing" }).catch(() => {});
  // Nach einer Sprachnachricht steht vor der ersten Antwort, was Alfred verstanden hat
  let vorweg = gesprochen ? spr`<i>Verstanden: „${h(text)}“</i>\n\n` : "";
  const antwort: Antwort = (t, tasten) => { const mit = vorweg + t; vorweg = ""; return senden(mit, tasten, undefined, false); };
  await verstehen(text, antwort, { quelle: "telegram", quelle_id: String(m.message_id), datum: new Date(m.date * 1000), kanal: "telegram", heute: tagesplanSenden, zeile });
}

let laeuft = false;
let ab = 0;

/** Nach einem neuen Bot-Token von vorn zählen: Die Nummern der Nachrichten gehören zum alten Bot. */
export async function botNeuZaehlen() {
  ab = 0;
  await merkerSetzen("telegram_ab", 0);
  await db.query("DELETE FROM zustand WHERE schluessel = 'telegram_kandidat'");
}

/** Läuft dauerhaft und holt neue Nachrichten ab (Long Polling). Ein zweiter Aufruf tut nichts. */
export async function botLaufen() {
  if (laeuft) return;
  laeuft = true;
  ab = (await merkerLesen<number>("telegram_ab")) ?? 0;
  log("Telegram-Bot hört zu" + (chatId() ? "" : " (wartet auf die Bestätigung auf der Einrichtungsseite)"));
  for (;;) {
    try {
      if (!telegramBereit()) { await new Promise((r) => setTimeout(r, 15_000)); continue; }
      const token = env("TELEGRAM_TOKEN");
      const updates = await api<Update[]>("getUpdates", { offset: ab, timeout: 50, allowed_updates: ["message", "callback_query"] }, 70);
      if (token !== env("TELEGRAM_TOKEN")) continue; // Der Bot wurde inzwischen getauscht: Diese Antwort gehört zum alten
      for (const u of updates) {
        ab = u.update_id + 1;
        await merkerSetzen("telegram_ab", ab);
        try {
          if (u.callback_query) {
            if (String(u.callback_query.message?.chat.id) === chatId()) await taste(u.callback_query);
          } else if (u.message) await nachricht(u.message);
        } catch (e) {
          log("Telegram-Nachricht:", (e as Error).message);
        }
      }
    } catch (e) {
      log("Telegram:", (e as Error).message);
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
}
