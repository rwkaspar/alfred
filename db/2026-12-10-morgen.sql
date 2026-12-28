-- Das Morgengespräch des Tages: vorbereitet nach der Morgennachricht, damit Alfred auf „Guten Morgen“ sofort erzählt.
-- stand = Prüfsumme der Tatsachen: Ändert sich bis zum Vormittag etwas, formuliert Alfred neu. Für eine bestehende Datenbank:
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-10-morgen.sql
CREATE TABLE IF NOT EXISTS morgen (
  tag      date PRIMARY KEY,
  text     text NOT NULL,
  stand    text NOT NULL,
  erstellt timestamptz NOT NULL DEFAULT now()
);
