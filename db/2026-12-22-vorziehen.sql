-- Aufgaben auf heute vorziehen: Was Kim für einen Tag
-- vorzieht, steht an dem Tag ganz vorn (rangfolge.ts).
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-22-vorziehen.sql
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS vorgezogen_auf date;
