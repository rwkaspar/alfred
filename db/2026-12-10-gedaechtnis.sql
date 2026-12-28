-- Alfreds Gedächtnis: Was Kim ihm sagt, weiß er danach.
-- Einspielen: docker exec -i alfred-db-1 psql -U alfred -d alfred < db/2026-12-10-gedaechtnis.sql
CREATE TABLE IF NOT EXISTS wissen (
  id           bigserial PRIMARY KEY,
  text         text NOT NULL,                 -- eine Tatsache als vollständiger Satz
  embedding    vector(1024),
  gespraech_id bigint REFERENCES gespraech(id) ON DELETE SET NULL,   -- der Satz, aus dem Alfred das gelernt hat
  kanal        text,                          -- wie es gesagt wurde: seite, telegram, geraet
  seit         timestamptz NOT NULL DEFAULT now(),
  geaendert    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wissen_embedding ON wissen USING hnsw (embedding vector_cosine_ops);

ALTER TABLE gespraech ADD COLUMN IF NOT EXISTS gemerkt timestamptz;                   -- wann das Gedächtnis diesen Satz gelesen hat
ALTER TABLE gespraech ADD COLUMN IF NOT EXISTS lernen boolean NOT NULL DEFAULT true;  -- false: daraus wird nichts gelernt (am Sprachgerät ohne Weckwort gesagt, oder „Vergiss das“)
CREATE INDEX IF NOT EXISTS gespraech_ungelesen ON gespraech (id) WHERE von = 'du' AND gemerkt IS NULL;

-- Einmalig: Was vor dem Gedächtnis am Sprachgerät gesagt wurde, zählt nicht. Damals stand noch nicht dabei, ob ein Satz
-- nach dem Weckwort kam oder im Gespräch ohne Weckwort. Getipptes und Telegram zählen.
UPDATE gespraech SET lernen = false WHERE kanal = 'geraet' AND gemerkt IS NULL AND zeit < '2026-12-10 13:00:00+01';
