// Telegram-Bot "Alfred": senden und Tasten. Geschrieben wird nur an Kims Chat.
// Was Alfred von sich aus sagt, geht auch als Mitteilung an die App auf dem Handy (push.ts), mit oder ohne Telegram.
import { env, log, mitName } from "./grundlagen.ts";
import { merken, type Taste } from "./verlauf.ts";
import { appDa, pushen } from "./push.ts";

export const telegramBereit = () => !!env("TELEGRAM_TOKEN");
export const chatId = () => env("TELEGRAM_CHAT_ID");
/** Ist Telegram verbunden und bestätigt? */
const verbunden = () => telegramBereit() && !!chatId();
/** Kann Alfred von sich aus etwas sagen (Morgennachricht, Erinnerung)? Über Telegram oder die App. */
export const erreichbar = () => verbunden() || appDa();

export type { Taste } from "./verlauf.ts";

export async function api<T = unknown>(methode: string, inhalt: object = {}, sekunden = 20): Promise<T> {
  const r = await fetch(`https://api.telegram.org/bot${env("TELEGRAM_TOKEN")}/${methode}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(inhalt), signal: AbortSignal.timeout(sekunden * 1000),
  });
  const a = (await r.json()) as { ok: boolean; result: T; description?: string };
  if (!a.ok) throw new Error(`Telegram ${methode}: ${a.description ?? r.status}`);
  return a.result;
}

/** Eine Datei aus einer Nachricht holen (eine Sprachnachricht). */
export async function datei(id: string, hoechstens = 3_000_000): Promise<Buffer> {
  const f = await api<{ file_path?: string; file_size?: number }>("getFile", { file_id: id });
  if (!f.file_path || (f.file_size ?? 0) > hoechstens) throw new Error("Telegram-Datei fehlt oder ist zu groß");
  const r = await fetch(`https://api.telegram.org/file/bot${env("TELEGRAM_TOKEN")}/${f.file_path}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`Telegram-Datei: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

/** Zeichen, die in Telegram-HTML eine Bedeutung haben, entschärfen. */
export const h = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Nachricht an Kim, auf jedem Weg, den es gibt: Telegram und die App. Gibt die Nachrichten-ID zurück (ohne Telegram die Nummer im
 * Verlauf). Klingelt schon die App, kommt dieselbe Nachricht in Telegram ohne Ton. `meldung: false` heißt: Antwort im Telegram-Chat,
 * dafür braucht es keine Mitteilung in der App. */
export async function senden(roh: string, tasten?: Taste[][], an = chatId(), meldung = true): Promise<number> {
  const text = mitName(roh), anNutzer = an === chatId();
  if (!an && !appDa()) throw new Error("TELEGRAM_CHAT_ID fehlt");
  const inDerApp = anNutzer && meldung && appDa() ? await pushen(roh, /^(⏰|🚗|🔔)/u.test(roh)).catch((e) => { log("App:", (e as Error).message); return 0; }) : 0;
  if (!an || !telegramBereit()) return (await merken("alfred", text, tasten, "seite")) ?? 0;
  const m = await api<{ message_id: number }>("sendMessage", {
    chat_id: an, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(inDerApp ? { disable_notification: true } : {}),
    ...(tasten?.length ? { reply_markup: { inline_keyboard: tasten } } : {}),
  });
  // Was an Kim geht, steht auch auf der Chat-Seite
  if (anNutzer) await merken("alfred", text, tasten, "telegram");
  return m.message_id;
}
