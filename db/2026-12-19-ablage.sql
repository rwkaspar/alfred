-- Anhänge in Paperless ablegen. Was Alfred mit jedem Anhang einer Mail gemacht hat (ablage.ts). Je Mail eine Zeile mit
-- teil = '' (die Mail ist durch), dazu eine je Anhang (teil = Nummer des Teils in der Mail).
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-19-ablage.sql
CREATE TABLE IF NOT EXISTS ablage (
  id         serial PRIMARY KEY,
  mail_id    text NOT NULL,                  -- Googles Kennung der Mail
  teil       text NOT NULL DEFAULT '',       -- Teil der Mail (partId), '' = die Mail selbst
  stand      text NOT NULL,                  -- Mail: fertig, keiner, eigene, warnung. Anhang: nein, bereit, gesendet, abgelegt, doppelt, fehler
  betreff    text NOT NULL DEFAULT '',
  titel      text NOT NULL DEFAULT '',       -- der Titel in Paperless
  paperless_task text,                       -- Kennung der Aufgabe bei Paperless, solange es verarbeitet
  dokument   int,                            -- das Dokument in Paperless
  gemeldet   boolean NOT NULL DEFAULT false, -- in Telegram gesagt
  zeit       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mail_id, teil)
);
CREATE INDEX IF NOT EXISTS ablage_offen ON ablage (stand) WHERE stand IN ('bereit', 'gesendet') OR (stand = 'abgelegt' AND NOT gemeldet);
