-- Uhrzeiten aus Mails und Dokumenten, die beim Eintreffen schon vorbei waren („Anmeldung um 02:08 bemerkt“), sind keine Zeit zum
-- Erinnern (ohneVorbei in auswerten.ts). Bei offenen Aufgaben von vorher fallen sie weg, die Aufgabe selbst bleibt.
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-31-uhrzeit-vorbei.sql
UPDATE aufgabe a SET um = NULL, nachhaken = false, vorher_min = 0
  FROM eintrag e
 WHERE e.id = a.eintrag_id AND e.quelle IN ('mail', 'paperless') AND a.stand = 'offen' AND a.art <> 'termin'
   AND a.um IS NOT NULL AND a.faellig IS NOT NULL AND a.faellig + a.um <= e.datum AT TIME ZONE current_setting('TimeZone');
