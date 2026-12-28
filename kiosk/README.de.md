# Fokusbrett auf dem Raspberry Pi

[English](README.md)

Das Brett läuft als Dauer-Anzeige auf einem Raspberry Pi mit Touch-Display. Alfred selbst bleibt auf seinem Rechner,
der Raspberry zeigt nur die Seite `/fokus`.

**Stand:** geprüft am 08.12.2026 auf einem Raspberry Pi 4 (8 GB) mit ANMITE 14" Touch-Display (1920×1200),
Raspberry Pi OS Trixie, labwc 0.20, Chromium 156. Das Brett kommt nach dem Einschalten von selbst im Vollbild, und das
Display geht außerhalb der eingestellten Zeiten nach der Ruhezeit aus.

## Einrichten

1. Raspberry Pi OS (64-bit) **mit Desktop** auf die Speicherkarte schreiben (Raspberry Pi Imager). Im Imager gleich
   Benutzer, WLAN und SSH eintragen.
2. Display anschließen: HDMI für das Bild, USB für die Berührung. Das Display braucht ein eigenes Netzteil,
   der Raspberry Pi 4 gibt über USB zu wenig Strom ab.
3. Auf Alfreds Rechner die Brett-Tür fürs Heimnetz öffnen (einmalig) und die Adresse holen:

   ```bash
   echo 'BRETT_TUER=0.0.0.0' >> ~/.config/alfred/env && scripts/dc up -d worker
   scripts/alfred brett        # zeigt die Adresse mit Schlüssel
   ```

   Die Brett-Tür (Port 3099) zeigt nur das Fokusbrett, und nur mit dem Schlüssel aus der Adresse. Die Einrichtungsseite
   und alles andere bleiben auf Alfreds Rechner und im Tailnet. Wer den Raspberry lieber ins Tailnet holt, nimmt
   stattdessen Alfreds große Tür: `http://100.64.0.10:3098`.
4. `einrichten.sh` auf den Raspberry kopieren und dort aufrufen (Anführungszeichen nicht vergessen):

   ```bash
   bash einrichten.sh 'http://192.168.178.20:3099/fokus?schluessel=…'
   bash einrichten.sh --weg                                   # wieder ausbauen
   ```

5. `sudo reboot`.
6. Am Display unten rechts auf „Einstellungen“ tippen und einstellen, wann es an ist. (Geht auch auf Alfreds
   Einrichtungsseite in der Karte „Display“.)

## Wie es sich verhält

- Nach dem Einschalten meldet sich der Raspberry selbst an und zeigt das Brett im Vollbild. Ist Alfred noch nicht
  erreichbar, wartet er und versucht es alle fünf Sekunden.
- Im Kiosk-Modus (`?kiosk=1`) gibt es keinen Mauszeiger, keine Links nach draußen und kein Textfeld.
- Wann das Display an ist, steht in Alfred und lässt sich direkt am Display stellen („Einstellungen“ unten rechts,
  alles mit dem Finger) oder auf der Einrichtungsseite, Karte „Display“: eine Zeit für unter der Woche, eine
  für das Wochenende, jeweils auch „aus“. Der Raspberry fragt das alle 30 Sekunden ab, eine Änderung gilt also gleich.
- In diesen Zeiten bleibt das Display an. Außerhalb wird die Seite nach der eingestellten Ruhe schwarz, 20 Sekunden
  später schaltet der Raspberry das Licht des Displays aus. Ein Tipp weckt beides, hakt aber nichts ab. Erst der
  zweite Tipp zählt. Beginnt die nächste Zeit, geht das Display von selbst wieder an.
- Der Raspberry selbst läuft durch (etwa 3 Watt). Nur so kann er auf den Tipp reagieren und morgens von selbst
  angehen. Ein Raspberry Pi 4 kann sich nicht nach Uhrzeit selbst einschalten.
- Stellt Alfred eine neue Fassung der Seite bereit, lädt das Brett sie von selbst nach.

## Wenn etwas nicht stimmt

| Was man sieht | Woran es meist liegt |
|---|---|
| Display geht aus und sofort wieder an („No Signal“) | In `/boot/firmware/cmdline.txt` am Ende der Zeile ` vc4.force_hotplug=1` ergänzen, neu starten |
| Display bleibt nach dem Tipp dunkel | Prüfen, ob das Display im Standby die Berührung noch weitergibt. Wenn nicht: in Alfred beide Zeiten auf 00:00 bis 23:59 stellen, dann bleibt das Display immer an |
| Tippen kommt an der falschen Stelle an | Ein Display und ein Touch-Gerät erkennt Raspberry Pi OS selbst. Sonst in `~/.config/labwc/rc.xml` die Zeile `<touch deviceName="" mapToOutput="HDMI-A-1" mouseEmulation="yes" />` setzen (Name des Ausgangs: `wlr-randr`) |
| Kurz der Desktop zu sehen, bevor das Brett kommt | Normal. Der Browser legt sich darüber |
| Ein Fenster von Raspberry Pi OS liegt über dem Brett (Updates) | Einmal mit Maus oder Finger schließen. Dauerhaft weg geht es mit einer eigenen Sitzung ohne Desktop, siehe „Später“ |

## Später

- Ein fertiges Abbild zum Aufspielen: mit `rpi-image-gen` (Beispiel `webkiosk` von Raspberry Pi) oder, ohne Bauen,
  mit einer `user-data`-Datei für den ersten Start.
- Automatische Sicherheits-Updates (`unattended-upgrades` kennt die Paketquelle von Raspberry Pi nicht von selbst).
