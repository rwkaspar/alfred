-- Kims Regeln: Berichtigt Kim etwas („nee, falsch“), wird das sofort eine feste Regel, und sie hat immer Vorrang. Das Gedächtnis lernt jetzt auch Anweisungen, wie Alfred etwas künftig einordnen oder behandeln soll.
-- Sie stehen als Satz in `wissen` mit regel = true und gehen beim Einsortieren den allgemeinen Regeln vor (auswerten.ts).
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-18-regel.sql
ALTER TABLE wissen ADD COLUMN IF NOT EXISTS regel boolean NOT NULL DEFAULT false;
