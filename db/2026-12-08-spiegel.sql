-- Alfreds eigene Liste in einer Aufgaben-App: welcher Punkt dort zu welcher Aufgabe gehört.
CREATE TABLE IF NOT EXISTS spiegel (
  aufgabe_id int PRIMARY KEY REFERENCES aufgabe(id) ON DELETE CASCADE,
  dort_id    text NOT NULL,
  angelegt   timestamptz NOT NULL DEFAULT now(),
  weg_am     timestamptz          -- dort abgehakt oder entfernt. Die Zeile bleibt, bis das Ding wieder aufs Brett kommt
);
