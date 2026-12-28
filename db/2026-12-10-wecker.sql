-- Timer und Wecker: Alfred merkt sich, wann es klingeln soll, das Sprachgerät klingelt. Für eine bestehende Datenbank:
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-10-wecker.sql
CREATE TABLE IF NOT EXISTS wecker (
  id       serial PRIMARY KEY,
  art      text NOT NULL CHECK (art IN ('timer', 'wecker')),
  um       timestamptz NOT NULL,                -- wann es klingeln soll
  dauer    int,                                 -- Sekunden, nur beim Timer
  wofuer   text NOT NULL DEFAULT '',            -- „die Nudeln“: passt hinter „für“, Alfred sagt es nach dem Klingeln
  kanal    text,                                -- wo Kim ihn gestellt hat (geraet, chat, telegram)
  erstellt timestamptz NOT NULL DEFAULT now(),
  erledigt timestamptz,                         -- vorbei: geklingelt, abgesagt oder verpasst (siehe wie)
  wie      text CHECK (wie IN ('geklingelt', 'abgesagt', 'verpasst'))
);
CREATE INDEX IF NOT EXISTS wecker_offen ON wecker (um) WHERE erledigt IS NULL;
