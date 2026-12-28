-- Daueraufträge (dauerauftrag.ts): was Alfred von selbst tut, zu einer Zeit, wenn etwas eintrifft oder wenn etwas so ist
CREATE TABLE IF NOT EXISTS dauerauftrag (
  id         serial PRIMARY KEY,
  text       text NOT NULL,                  -- Alfreds Zusage: „Jeden Freitag um 17 Uhr sage ich dir, was nächste Woche ansteht.“
  anstoss    text NOT NULL CHECK (anstoss IN ('uhrzeit', 'eingang', 'nachsehen')),
  wenn       text NOT NULL DEFAULT '',       -- bei eingang und nachsehen: worauf er wartet („sobald das Paket zugestellt ist“)
  tage       text NOT NULL DEFAULT '',       -- täglich, einmal, „Montag, Donnerstag“ oder „monatlich 1“
  tag        date,                           -- bei einmal: der Tag
  zeiten     text NOT NULL DEFAULT '',       -- „07:00“ oder „09:00, 12:00“
  womit      text NOT NULL DEFAULT '',       -- welche Werkzeuge er dafür nehmen darf, wenn eine Mail der Anstoß ist
  einmal     boolean NOT NULL DEFAULT false, -- nach dem ersten Mal erledigt
  bis        date,                           -- danach hat es keinen Sinn mehr
  naechste   timestamptz,                    -- wann er das nächste Mal dran ist (uhrzeit, nachsehen)
  gesehen    int NOT NULL DEFAULT 0,         -- eingang: bis zu diesem Eintrag hat er schon verglichen
  versuche   int NOT NULL DEFAULT 0,         -- so oft hat die KI beim letzten Mal nicht geantwortet
  mal        int NOT NULL DEFAULT 0,
  zuletzt    timestamptz,
  gesagt     text NOT NULL DEFAULT '',       -- was er zuletzt dazu gesagt hat, damit er nichts doppelt meldet
  kanal      text NOT NULL DEFAULT '',
  ende       timestamptz,
  wie        text NOT NULL DEFAULT '',       -- erledigt, beendet, abgelaufen
  erstellt   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dauerauftrag_offen ON dauerauftrag (anstoss) WHERE ende IS NULL;
