-- Frist oder Tag. Ein Datum heißt
-- entweder „bis“ (Frist: spätestens dann, mit Vorlauf) oder „am“ (an diesem Tag zu tun, vorher sinnlos: kein Vorlauf, vorher nicht
-- zur Wahl). Das sagt das Modell beim Einordnen (faellig_ist), Haushaltspflichten sind immer „am“. Für eine bestehende Datenbank:
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-16-am-tag.sql
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS am_tag boolean NOT NULL DEFAULT false;
-- Haushaltspflichten lagen vorher über verschoben_auf auf ihrem Tag: jetzt als „am“
UPDATE aufgabe a SET am_tag = true, verschoben_auf = CASE WHEN a.verschoben_auf = a.faellig THEN NULL ELSE a.verschoben_auf END
  FROM eintrag e WHERE e.id = a.eintrag_id AND e.quelle = 'haushalt' AND a.faellig IS NOT NULL;
