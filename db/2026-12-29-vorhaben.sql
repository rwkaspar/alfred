-- Recherchen (vorhaben.ts): was Alfred in mehreren Schritten allein herausfindet und zusammenstellt
CREATE TABLE IF NOT EXISTS vorhaben (
  id         serial PRIMARY KEY,
  text       text NOT NULL,                  -- der Auftrag, für sich verständlich
  stand      text NOT NULL DEFAULT 'offen' CHECK (stand IN ('offen', 'fragt', 'fertig', 'gescheitert', 'beendet')),
  punkte     jsonb NOT NULL DEFAULT '[]',    -- die Teilfragen: wo er nachsieht, was er gefunden hat
  quellen    jsonb NOT NULL DEFAULT '[]',    -- worauf sich die Nummern in den Funden beziehen
  frage      text NOT NULL DEFAULT '',       -- was er von Kim wissen muss (stand = fragt)
  dazu       text NOT NULL DEFAULT '',       -- was Kim nachträglich dazu gesagt hat
  gefragt    int NOT NULL DEFAULT 0,         -- so oft hat er bei Kim nachgefragt
  geplant    boolean NOT NULL DEFAULT false, -- der Plan steht (nach einer Ergänzung plant er neu)
  nachgelegt int NOT NULL DEFAULT 0,         -- so viele Teilfragen kamen nach dem Plan noch dazu
  ergebnis   text NOT NULL DEFAULT '',
  versuche   int NOT NULL DEFAULT 0,         -- so oft hat die KI hintereinander nicht geantwortet
  naechste   timestamptz NOT NULL DEFAULT now(),
  kanal      text NOT NULL DEFAULT '',
  erstellt   timestamptz NOT NULL DEFAULT now(),
  ende       timestamptz
);
CREATE INDEX IF NOT EXISTS vorhaben_offen ON vorhaben (naechste) WHERE stand = 'offen';
