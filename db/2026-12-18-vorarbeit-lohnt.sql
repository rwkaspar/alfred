-- Vorbereitung nur, wo es etwas nachzusehen gibt, für „Müll rausbringen“ nicht. Bis heute arbeitete Alfred jede Aufgabe aus
-- der Aufgabenliste vor. Jetzt fragt er das Modell einmal je Aufgabe, ob es vorab etwas nachzusehen, herauszusuchen oder zu schreiben
-- gibt (vorarbeit.ts, LOHNT_FRAGE). NULL heißt: noch nicht gefragt.
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-18-vorarbeit-lohnt.sql
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS vorarbeit_lohnt boolean;
