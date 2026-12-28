-- Gleichlauf: Was auf allen Wegen geschieht (Haken am Brett, in Telegram, am Sprachgerät, in Google Tasks, was Alfred von sich
-- aus gesagt hat), damit jedes Gespräch es weiß (worker/src/geschehen.ts). Die Wortwechsel stehen schon in `gespraech` und kommen hier
-- nicht noch einmal hinein. Nur kurze Sätze, nach zwei Tagen löscht Alfred sie selbst. Für eine bestehende Datenbank:
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-16-geschehen.sql
CREATE TABLE IF NOT EXISTS geschehen (
  id    bigserial PRIMARY KEY,
  zeit  timestamptz NOT NULL DEFAULT now(),
  weg   text NOT NULL DEFAULT '',            -- geraet, telegram, seite, fokus (Brett), liste, google, mcp, alfred
  text  text NOT NULL,                       -- ein kurzer Satz: „abgehakt: „Einkaufen““
  aufgabe_id int                             -- bei Änderungen an einer Aufgabe: welche
);
CREATE INDEX IF NOT EXISTS geschehen_zeit ON geschehen (zeit);
