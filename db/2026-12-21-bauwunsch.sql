-- Alfred baut an sich selbst. Was Alfred nicht konnte, als Bauwunsch ohne Kims Daten (selbstbau.ts). Den Bau und das Einspielen erledigt
-- der Baumeister, ein eigenes Programm. Eingespielt wird erst, wenn Kim es sagt.
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-21-bauwunsch.sql
CREATE TABLE IF NOT EXISTS bauwunsch (
  id         serial PRIMARY KEY,
  text       text NOT NULL,                  -- die Fähigkeit, allgemein und ohne Kims Daten: genau das geht an Claude
  stand      text NOT NULL,                  -- angeboten, grenze, nein, bauen, baut, geht_nicht, gescheitert, fertig, verworfen,
                                             -- einspielen, eingespielt, zuruecknehmen, zurueckgenommen
  anzahl     int NOT NULL DEFAULT 1,         -- so oft hat Kim es schon gewollt
  grenze     text NOT NULL DEFAULT '',       -- welche Grenze der Wunsch berührt (bezahlen, loeschen, zusagen, senden, weitergeben)
  grund      text NOT NULL DEFAULT '',       -- warum es nicht ging, in Kims Worten
  bericht    text NOT NULL DEFAULT '',       -- was Alfred jetzt kann („Ich kann dir jetzt …“), von Claude
  zweig      text NOT NULL DEFAULT '',       -- der Git-Zweig mit dem Bau
  basis      text NOT NULL DEFAULT '',       -- der Stand von main, auf dem gebaut wurde
  eingespielt_als text NOT NULL DEFAULT '',  -- der Commit auf main, mit dem es in Betrieb ging (zum Zurücknehmen)
  hinweis    text NOT NULL DEFAULT '',       -- ein Zwischenstand für Kim („Einspielen wartet …“)
  gemeldet   boolean NOT NULL DEFAULT true,  -- der letzte Stand ist Kim gesagt
  zeit       timestamptz NOT NULL DEFAULT now(),
  geaendert  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bauwunsch_offen ON bauwunsch (stand) WHERE NOT gemeldet OR stand IN ('bauen', 'einspielen', 'zuruecknehmen');
