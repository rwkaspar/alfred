-- Wiederholte Aufgaben auf Zuruf: „Jeden Montag die Tonne rausstellen“.
-- wiederholung: wie oft (worker/src/wiederholung.ts), leer = einmalig. vorgaenger: die Aufgabe der Reihe davor. Damit nimmt Alfred die
-- nächste wieder weg, wenn ein Haken zurückgenommen wird.
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-18-wiederholung.sql
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS wiederholung text
  CHECK (wiederholung IN ('täglich','wöchentlich','zweiwöchentlich','monatlich','vierteljährlich','jährlich'));
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS vorgaenger int REFERENCES aufgabe(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS aufgabe_vorgaenger ON aufgabe (vorgaenger) WHERE vorgaenger IS NOT NULL;
