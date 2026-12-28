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
- Pakete sind unterschrieben. Alfred spielt kein Update ein, dessen Unterschrift nicht stimmt.
