-- Alfred schätzt beim Einsortieren, wie lange eine Aufgabe etwa dauert (Minuten). Leer = noch keine Schätzung.
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS dauer_min int;
