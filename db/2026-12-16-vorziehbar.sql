-- Geplanter Tag oder frühester Tag. Ein Datum „am“ (am_tag) ist entweder der Tag, den sich jemand dafür
-- vorgenommen hat (vorziehbar: früher ginge auch), oder der früheste Tag (vorher geht es nicht). Bestehende bleiben „frühester Tag“:
-- So waren sie bis heute gemeint (vorher sinnlos). Dazu lernt Alfred aus Kims Umstellen auf der Aufgabenseite (korrektur zum_datum).
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-16-vorziehbar.sql
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS vorziehbar boolean NOT NULL DEFAULT false;
ALTER TABLE korrektur DROP CONSTRAINT IF EXISTS korrektur_was_check;
ALTER TABLE korrektur ADD CONSTRAINT korrektur_was_check CHECK (was IN ('erledigt','morgen','unwichtig','wichtig','wichtigkeit','vorlauf','zum_datum'));
