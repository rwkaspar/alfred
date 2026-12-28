-- Erinnerung zur Uhrzeit („Tablette nehmen“, „Kinder abholen“). Bis heute hatten Aufgaben nur einen Tag,
-- eine Uhrzeit aus „um 8 die Tablette“ ging verloren. `um`: die Uhrzeit. `nachhaken`: nachfragen, bis Kim abgehakt hat.
-- `vorher_min`: so viele Minuten vorher erinnern (30, wenn zu der Zeit etwas anfängt und Kim vorher los muss). zurzeit.ts
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-18-uhrzeit.sql
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS um time;
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS nachhaken boolean NOT NULL DEFAULT false;
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS vorher_min smallint NOT NULL DEFAULT 0 CHECK (vorher_min BETWEEN 0 AND 240);
