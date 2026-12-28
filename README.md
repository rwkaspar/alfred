# Alfred

**Ein Assistent, der bei dir zu Hause läuft, mitliest und dir morgens sagt, was heute wichtig ist.** Mail, Kalender, Aufgaben und Dokumente
liest eine KI auf deinem eigenen Rechner. Nichts davon geht an einen KI-Dienst im Netz.

*Alfred is a self-hosted, proactive assistant that reads your mail, calendar, tasks and documents with a local LLM (Ollama) and tells you
the three things that matter today. The interface and all prompts are German for now.*

![Alfreds Brett: die nächsten drei Dinge, daneben alles Offene nach wichtig und dringend](bilder/brett.webp)

## Was Alfred macht

- **Drei Dinge auf einmal.** Alfred sortiert alles Offene nach wichtig und dringend und legt dir die ersten drei hin. Ist eins erledigt,
  schiebt er das nächste nach.
- **Er arbeitet vor.** Er sucht die passenden Unterlagen heraus, sieht nach, was fehlt, und legt Antworten als Entwurf bereit.
- **Er meldet sich von selbst.** Er erinnert zur Uhrzeit und ans Losgehen und hakt nach. Wie aufdringlich er ist, stellst du ein.
- **Man redet mit ihm.** Im Browser, als App auf dem Handy, über Telegram oder im Raum mit einem Sprachgerät („Hey Alfred“).
- **Er lernt dazu.** „Wenn ich Feierabend sage, mach den Bildschirm aus“ gilt ab sofort. „Sag mir jeden Freitag, was nächste Woche ansteht“ auch.

Alfred ist eine Organisationshilfe. Er ist keine Therapie und kein Medizinprodukt.

## Was er nie tut

Alfred zahlt nicht und löscht nichts in deinen Postfächern, Kalendern und Dokumenten. Dafür gibt es in ihm keinen Weg.

Mails sendet er ab Werk gar nicht, er legt nur Entwürfe hin. Schaltest du das Senden ein ([Anleitung](ANLEITUNG.md#alfred-selbst-senden-lassen)),
antwortet er von selbst nur Leuten, mit denen du schon geschrieben hast, höchstens fünfmal am Tag, und sagt es dir danach. Alles andere wartet
auf deinen Knopfdruck, auch Zusagen und alles mit Geld. Ob etwas eine Zusage ist, beurteilt die KI, und sie kann sich irren.

## Was du brauchst

- **Einen Rechner, der immer an ist**, mit Linux (Debian oder Ubuntu): Mini-PC, kleiner Server oder VM, 4 GB Arbeitsspeicher, 15 GB Platz.
- **Einen Rechner für die KI** mit [Ollama](https://ollama.com/download). Das kann derselbe sein. Das empfohlene Modell (`gemma4:26b`, 17 GB)
  braucht etwa 24 GB freien Speicher, am besten auf einer Grafikkarte oder einem Rechner mit gemeinsamem Speicher.

Kleinere Modelle machen spürbar mehr Fehler. Bei zwölf Sätzen zur Einkaufsliste lag `gemma4:26b` zwölfmal richtig, `gemma4:e4b` neunmal und
`gemma3:4b` zweimal.

## Aufspielen

```bash
curl -fsSL https://github.com/NeoTactIQ/alfred/releases/latest/download/installieren.sh | bash
```

Das Skript holt das Paket, prüft die Unterschrift, baut und startet Alfred und zeigt dir eine Adresse. Dort führt dich die Einrichtung durch
den Rest. Wie es weitergeht, steht in der [Anleitung](ANLEITUNG.md), auch, wie du Alfred wieder loswirst.

## Was hinausgeht

Deine Konten (Google, Mailanbieter, Telegram) verbindest du selbst, Alfred liest dort und legt ab, was du ihm erlaubst. Außerdem geht das hier hinaus:

| Was | Wohin | Abschalten |
|---|---|---|
| Suchwörter, wenn Alfred im Internet nachsieht, und der Aufruf der ersten zwei Treffer | Suchmaschinen über dein eigenes SearXNG, die beiden Seiten | `ALFRED_INTERNET=aus` |
| Dein Ort für das Wetter | Open-Meteo | `ALFRED_INTERNET=aus` |
| Für die Wegzeit die Adresse eines Termins und die Lage deines Wohnorts, ohne Titel, Uhrzeit und Namen | OpenStreetMap (Nominatim, FOSSGIS) | `ALFRED_INTERNET=aus` |
| Der Radiosender, den du hören willst | Radio-Browser und der Sender selbst | `ALFRED_INTERNET=aus` |
| Nachrichten an dich | Telegram oder der Mitteilungsdienst deines Handys, je nachdem, was du einrichtest | nicht einrichten |
| Die Frage nach einer neuen Fassung | GitHub | `ALFRED_UPDATES=aus` |
| Beim Aufspielen und Aktualisieren: Downloads von Programmteilen, Stimmen und Modellen | GitHub, Docker Hub, npm, Hugging Face, Ollama | nicht möglich |

## Wie er gebaut ist

Eigener Code ist nur Alfreds Kern (`worker/`, TypeScript, ohne Framework): einsortieren, Rangfolge, Vorarbeit, Gespräch. Quellen sind
MCP-Server, die in `alfred.json` stehen. Eine Quelle dazuzunehmen heißt, sie dort einzutragen. Hören, Sprechen, Suche und Datenbank sind
fertige Bausteine in eigenen Containern ([Liste mit Lizenzen](LIZENZEN.md)).

| Ordner | Was |
|---|---|
| `worker/` | Alfreds Kern und seine Seiten (Chat, Brett, Aufgaben, Einrichtung) |
| `satellit/` | die Brücke zum Sprachgerät (ReSpeaker Lite mit ESPHome) |
| `geraet/` | die Software des Sprachgeräts |
| `kiosk/` | ein Raspberry Pi mit Bildschirm als Brett an der Wand |
| `suche/`, `db/`, `scripts/` | Suche, Datenbank, Aufspielen, Sichern, Aktualisieren |

In Code, Kommentaren und Tests heißt der Mensch, dem Alfred hilft, **Kim**. In Alfreds Texten ist das ein Platzhalter: Den richtigen Namen
setzt er beim Hinausgehen ein. Alle Beispiele sind erfunden.

Tests laufen ohne KI und ohne Datenbank:

```bash
cd worker && npm ci && npm run pruefen && npm test
```

## Wie weit er ist

Alfred ist jung: gebaut im Dezember 2026, im Alltag bisher bei einem Menschen. Er macht Fehler, und die KI versteht nicht jeden Satz. Deshalb
sagt er, was er getan hat, und das meiste lässt sich zurücknehmen. Er spricht nur Deutsch.

Fehlt ihm eine Fähigkeit, merkt er sich den Wunsch. Das Programm, das solche Wünsche mit Claude baut, ist hier noch nicht dabei. Ohne es geht
nichts davon hinaus.

## Lizenz

© 2026 NeoTactIQ. Alfred ist freie Software unter der [GNU AGPL, Version 3](LICENSE): Du darfst ihn benutzen, verändern und weitergeben. Gibst
du ihn weiter oder bietest du ihn anderen übers Netz an, gehört dein veränderter Quelltext dazu, unter derselben Lizenz.

Passt das nicht zu dem, was du vorhast, etwa in einem eigenen Produkt, gibt es eine
[kaufmännische Lizenz von NeoTactIQ](https://neotactiq.ai/de/impressum). Auch für Einrichtung und Betreuung in Teams bist du dort richtig.

Fehler gefunden? [So geht es am besten](CONTRIBUTING.md).
