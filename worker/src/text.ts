// Text aufbereiten: HTML zu Text, Abschnitte von etwa 800 Zeichen, Prüfsumme.
import { createHash } from "node:crypto";

export const pruefsumme = (s: string) => createHash("sha256").update(s).digest("hex");

const ZEICHEN: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", euro: "€" };

/** Grobe Umwandlung für HTML-Mails: reicht fürs Lesen und Suchen. */
export function ausHtml(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-zA-Z]+);/g, (alles, name) => ZEICHEN[name] ?? alles);
}

/** Leerraum glätten, Zitat-Ketten und sehr lange Mails kürzen. */
export function saeubern(text: string, max = 20_000): string {
  return text
    .replace(/\r/g, "")
    .replace(/[ \t ​‌﻿]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

/** Text in Abschnitte von etwa `ziel` Zeichen teilen: an Absätzen, lange Absätze an Satzenden. */
export function zerlegen(text: string, ziel = 800): string[] {
  const stuecke: string[] = [];
  for (const absatz of text.split(/\n{2,}/).map((a) => a.trim()).filter(Boolean)) {
    if (absatz.length <= ziel) { stuecke.push(absatz); continue; }
    for (const satz of absatz.match(/[^.!?\n]+[.!?]*\s*|\n/g) ?? [absatz]) {
      // Sätze ohne Satzende (Tabellen, Links) hart teilen
      for (let i = 0; i < satz.length; i += ziel) stuecke.push(satz.slice(i, i + ziel));
    }
  }
  const aus: string[] = [];
  let puffer = "";
  for (const s of stuecke) {
    if (puffer && puffer.length + s.length + 1 > ziel) { aus.push(puffer.trim()); puffer = ""; }
    puffer += (puffer ? "\n" : "") + s.trim();
  }
  if (puffer.trim()) aus.push(puffer.trim());
  return aus.filter((a) => a.length >= 20 || aus.length === 1);
}
