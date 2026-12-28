-- Linien zwischen Eingängen: Alfred merkt sich, was zur selben Sache gehört und warum (worker/src/verbinden.ts).
CREATE TABLE IF NOT EXISTS verbindung (
  a        int NOT NULL REFERENCES eintrag(id) ON DELETE CASCADE,
  b        int NOT NULL REFERENCES eintrag(id) ON DELETE CASCADE,
  was      text NOT NULL DEFAULT '',          -- die gemeinsame Sache beim Namen („Rahmenvertrag Feinblech“), in beide Richtungen lesbar
  erstellt timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a, b),
  CHECK (a < b)
);
CREATE INDEX IF NOT EXISTS verbindung_b ON verbindung (b);
ALTER TABLE eintrag ADD COLUMN IF NOT EXISTS verbunden timestamptz;   -- wann Alfred nach Verbindungen gesucht hat
