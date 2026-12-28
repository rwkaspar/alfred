-- Die Spalte mit dem Handgriff, der für den Nutzer bleibt, heißt überall gleich.
DO $$ DECLARE alt text; BEGIN
  SELECT column_name INTO alt FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'vorarbeit' AND column_name LIKE 'fuer\_%' AND column_name <> 'fuer_nutzer';
  IF alt IS NOT NULL THEN EXECUTE format('ALTER TABLE vorarbeit RENAME COLUMN %I TO fuer_nutzer', alt); END IF;
END $$;
UPDATE aufgabe SET modell = 'nutzer' WHERE warum = 'Hast du selbst eingetragen.' AND modell IS DISTINCT FROM 'nutzer';
