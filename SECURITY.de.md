# Sicherheit

[English](SECURITY.md)

Hast du eine Lücke gefunden? Melde sie bitte vertraulich: auf GitHub unter „Security“ → „Report a vulnerability“, oder über den Kontakt im
[Impressum von NeoTactIQ](https://neotactiq.ai/de/impressum). Bitte ohne echte Daten von anderen.

Sicherheitsupdates gibt es für die neueste Fassung. Alfred holt sie nachts von selbst, wenn Updates eingeschaltet sind.

## Wofür Alfred gebaut ist

Alfred gehört ins Heimnetz, hinter deinen Router. Für unterwegs ist ein privates Netz gedacht (die Anleitung nimmt Tailscale). Stell ihn nicht
offen ins Internet.

- Der Zugang zu Alfreds Seiten hängt an einem Schlüssel. Wer ihn hat, sieht alles, was Alfred weiß.
- Das Brett ist für die Wand gedacht: Wer davorsteht, sieht die Aufgaben. Vertrauliches lässt Alfred dort weg, soweit die KI es erkennt.
- Zugänge liegen in `~/.config/alfred/env`, lesbar nur für dich.
- Pakete sind unterschrieben. Alfred spielt kein Update ein, dessen Unterschrift nicht stimmt. Der Schlüssel dafür liegt nicht bei GitHub: Wer das
  GitHub-Konto übernimmt, kann aufgespielten Alfreds damit noch kein Update unterschieben. Die erste Installation schützt das nicht, denn das
  Installationsskript kommt selbst von GitHub. Lies es, bevor du es ausführst.
- Willst du lieber selbst aktualisieren, setz `ALFRED_UPDATES=aus`. Dann sieht Alfred nicht mehr nach und spielt nachts nichts ein.
- Mails schreiben auch Fremde, und manche versuchen, der KI etwas aufzutragen. Alfred prüft das, bevor er an einer Mail arbeitet, und noch einmal,
  bevor eine Antwort ohne dich hinausgeht. Das fängt viel ab, aber nicht alles. Lass ihn erst eine Weile nur Entwürfe schreiben und lies sie,
  bevor du ihn selbst senden lässt.
