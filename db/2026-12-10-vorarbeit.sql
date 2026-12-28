-- Was Alfred für eine Aufgabe vorgearbeitet hat.
-- Für eine bestehende Datenbank: scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-10-vorarbeit.sql
CREATE TABLE IF NOT EXISTS vorarbeit (
  aufgabe_id  int PRIMARY KEY REFERENCES aufgabe(id) ON DELETE CASCADE,
  stand       text NOT NULL CHECK (stand IN ('vorbereitet', 'braucht_dich')),
  bericht     text NOT NULL,                 -- ein, zwei Sätze an Kim: was Alfred getan oder gefunden hat
  fuer_nutzer text NOT NULL DEFAULT '',      -- der Handgriff, der für Kim bleibt
  entwurf     jsonb,                         -- {betreff, an, ordner}, wenn ein Antwortentwurf im Postfach liegt
  werkzeuge   text[] NOT NULL DEFAULT '{}',  -- welche Werkzeuge Alfred dafür genommen hat, in dieser Reihenfolge
  quelle_stand text,                         -- Prüfsumme des Eintrags: Ändert er sich, arbeitet Alfred neu vor
  dauer_ms    int,
  erstellt    timestamptz NOT NULL DEFAULT now()
);
