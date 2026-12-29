# Womit Alfred gebaut ist

Alfred selbst: © 2026 NeoTactIQ, freie Software unter der GNU AGPL, Version 3 (AGPL-3.0-only, Wortlaut in `LICENSE`). Wer ihn anders nutzen
will, als die AGPL erlaubt, bekommt eine kaufmännische Lizenz von [NeoTactIQ](https://neotactiq.ai/de/impressum).

Alfred bringt fertige Bausteine mit. Eigene Dienste laufen neben Alfred in ihrem eigenen Container und bleiben unter ihrer eigenen Lizenz.

## Eigene Dienste (unverändert, aus ihren eigenen Quellen geladen)

| Baustein | Wofür | Lizenz |
|---|---|---|
| [PostgreSQL](https://www.postgresql.org) mit [pgvector](https://github.com/pgvector/pgvector) | Datenbank | PostgreSQL License |
| [wyoming-whisper](https://github.com/OHF-Voice/wyoming-whisper) | Spracherkennung (Dienst) | MIT |
| Fluid Speech Pro | Spracherkennung (deutsches Modell) | CC BY 4.0, Namensnennung hiermit |
| [Piper](https://github.com/OHF-Voice/piper1-gpl) | Stimme | GPL-3.0-or-later |
| [SearXNG](https://github.com/searxng/searxng) | Suche im Internet | AGPL-3.0 |
| [KitchenOwl](https://github.com/TomBursch/kitchenowl) | Einkaufsliste, wenn eingeschaltet | AGPL-3.0 |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) | Suchgedächtnis (Vektoren), nur wenn Alfred mit einem KI-Dienst statt mit Ollama denkt | MIT |

## In Alfred

| Baustein | Wofür | Lizenz |
|---|---|---|
| Node.js, Model Context Protocol SDK, pg, ogg-opus-decoder | Grundlage | MIT |
| [web-push](https://github.com/web-push-libs/web-push) | Mitteilungen aufs Handy | MPL-2.0 |
| [Instrument Serif](https://github.com/Instrument/instrument-serif) | Schrift der Überschriften | SIL OFL 1.1 |
| [Noto Color Emoji](https://github.com/googlefonts/noto-emoji) | Emoji-Schrift | SIL OFL 1.1 |
| aioesphomeapi, PyAV, soundfile, numpy, pysilero-vad | Brücke zum Sprachgerät | MIT, BSD |
| python-soxr, zeroconf | Brücke zum Sprachgerät | LGPL-2.1-or-later |
| codec-parser | Töne lesen | LGPL-3.0-or-later |

Alfred lädt beim ersten Gebrauch dazu: [imap-mcp](https://github.com/ni-c/imap-mcp), caldav-mcp,
[google-calendar-mcp](https://github.com/nspady/google-calendar-mcp), google-tasks-mcp und paperless-mcp.

## Die Modelle (lädt Ollama oder das Suchgedächtnis, liegen nicht im Paket)

| Modell | Lizenz |
|---|---|
| Gemma 4 (Google) | Apache-2.0 |
| bge-m3 (BAAI) | MIT |

## Dienste im Internet (nur wenn „im Internet nachsehen“ an ist)

- **Wetter:** [Open-Meteo](https://open-meteo.com), Daten CC BY 4.0. Der freie Zugang gilt nur für nicht gewerbliche Nutzung.
- **Wegzeiten:** Adressen über Nominatim, Routen über den Server von FOSSGIS. Kartendaten © OpenStreetMap-Mitwirkende, ODbL.
