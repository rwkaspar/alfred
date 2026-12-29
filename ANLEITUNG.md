# Alfred: Anleitung

[English](GUIDE.md)

Alfred liest mit, was bei dir ankommt (Mail, Kalender, Aufgaben, Dokumente), sortiert es und sagt dir morgens, was heute wichtig ist: drei
Dinge auf einmal, danach schiebt er nach. Er läuft bei dir zu Hause. Alfred ist eine Organisationshilfe, keine Therapie und kein Medizinprodukt.

## Was du brauchst

- **Einen Rechner, der immer an ist**, mit Linux (Debian oder Ubuntu): ein Mini-PC, ein kleiner Server oder eine VM. 4 GB Arbeitsspeicher, 15 GB Platz.
- **Eine KI.** Wir empfehlen eine bei dir zu Hause, auf einem Rechner mit [Ollama](https://ollama.com/download). Das kann derselbe sein. Für das empfohlene Modell (gemma4:26b, 17 GB)
  sollten etwa 24 GB frei sein, am besten auf einer Grafikkarte oder einem Rechner mit gemeinsamem Speicher. Kleinere Modelle machen
  spürbar mehr Fehler. Hast du dafür keinen Rechner, kannst du stattdessen einen KI-Dienst mit einem API-Schlüssel anbinden. Alfred schickt ihm
  dann, was er liest. Entscheide das bewusst: [was das bedeutet](https://github.com/rwkaspar/alfred/blob/main/README.de.md#stattdessen-ein-ki-dienst).

## Aufspielen

```bash
curl -fsSL https://github.com/rwkaspar/alfred/releases/latest/download/installieren.sh | bash
```

Das dauert etwa fünf Minuten. Hören und Sprechen lädt Alfred danach im Hintergrund nach. Am Ende steht eine Adresse mit einem Schlüssel. Öffne sie im Browser, auch am Handy im selben WLAN. Der Browser merkt sich den Schlüssel.
Wiederfinden: `~/alfred/scripts/alfred adresse`

## Einrichten

Die Seite führt dich durch. Die Reihenfolge ist egal, und alles außer der KI ist freiwillig. Ganz oben wählst du Sprache und Zeitzone.

1. **Die KI:** Adresse des Rechners mit Ollama. Ist es derselbe, lass das Feld leer. Fehlt das Modell, lädt Alfred es.
   Oder du wählst einen KI-Dienst und trägst seinen Schlüssel ein.
2. **Nachrichten:** Telegram, oder die App auf dem Handy (nächster Abschnitt).
3. **Mail und Kalender:** Gmail, Outlook, GMX, WEB.DE, iCloud, Nextcloud und andere. Alfred liest und legt Antworten als Entwurf hin. Für Aufgaben und Kalender bei Google legst du dafür einmal ein eigenes
   Projekt an, die Seite zeigt jeden Schritt. Bei Outlook.com und Microsoft 365 meldest du dich mit einem Code im Browser an. Vorerst legst du auch dort
   einmal eine eigene App an, die Schritte stehen ebenfalls auf der Seite.

Danach liest Alfred ein paar Minuten bis Stunden nach. Am nächsten Morgen kommt die erste Nachricht.

## Auf dem Handy

Alfred lässt sich als App installieren: schreiben, reden, Mitteilungen bekommen. Dafür braucht es eine sichere Verbindung nach Hause, am einfachsten
mit [Tailscale](https://tailscale.com/download) (für dich allein kostenlos): auf Alfreds Rechner und auf dem Handy anmelden, dann

```bash
~/alfred/scripts/alfred app
```

Die Adresse, die dann erscheint, auf dem Handy öffnen, „Installieren“ antippen, Mitteilungen erlauben.

## Was Alfred von selbst macht

- **Sicherung:** jede Nacht nach `~/backups/alfred`, die letzten sieben bleiben. Mit `SICHERUNG_ZIEL=rechner:/ordner` in
  `~/.config/alfred/env` kommt eine Kopie auf einen zweiten Rechner. Fällt sie aus, meldet er sich.
- **Updates:** jede Nacht nach der Sicherung. Läuft die neue Fassung nicht, nimmt Alfred die alte zurück. Ausschalten: `ALFRED_UPDATES=aus` in
  `~/.config/alfred/env`. Von Hand: `~/alfred/scripts/aktualisieren`

## Was hinausgeht

Deine Mails, Termine und Dokumente liest nur die KI bei dir zu Hause, es sei denn, du hast einen KI-Dienst gewählt: Dann bekommt er sie. Sonst gehen hinaus Suchwörter, dein Ort für das Wetter, der Radiosender und für die
Wegzeit die Adresse eines Termins. Das alles schaltest du mit `ALFRED_INTERNET=aus` ab. Die ganze Liste steht in der
[Übersicht auf GitHub](https://github.com/rwkaspar/alfred/blob/main/README.de.md#was-hinausgeht).

Alfred zahlt nie und löscht nichts in deinen Postfächern, Kalendern und Dokumenten. In Google Tasks räumt er nur seine eigene Liste „Alfred“ auf.

## Alfred selbst senden lassen

Ab Werk legt Alfred Antworten nur als Entwurf hin. Selbst senden kann er bisher nur bei Gmail, über die Google-Anmeldung. Dafür kommen diese drei
Zeilen in `~/.config/alfred/env`:

```
GOOGLE_MAIL=lesen
GOOGLE_ENTWUERFE=an
GOOGLE_SENDEN=an
```

Danach meldest du dich in der Einrichtung einmal neu bei Google an, die Seite zeigt es dir an. Von da an antwortet er von selbst nur Leuten, mit denen du schon
geschrieben hast, höchstens fünfmal am Tag, und sagt es dir. Bei Unbekannten, Geld und Zusagen fragt er vorher.

## Wenn etwas klemmt

| Was | Womit |
|---|---|
| Läuft Alfred? | `~/alfred/scripts/dc ps` |
| Was tut er gerade? | `~/alfred/scripts/dc logs --tail 50 worker` |
| Neu starten | `~/alfred/scripts/dc restart worker` |
| Sicherung zurückspielen | `~/alfred/scripts/sichern zurueck <Datei>` zeigt die Schritte |

## Wieder weg damit

```bash
~/alfred/scripts/alfred sichern aus
~/alfred/scripts/dc down -v              # hält Alfred an und löscht seine Datenbank
rm -r ~/alfred ~/.config/alfred          # Programm und Zugänge
```
