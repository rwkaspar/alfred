-- Wichtigkeit in Stufen und Vorlauf vor der Frist: Dauert eine Aufgabe eine Woche, darf sie nicht erst am
-- Abgabetermin nach vorn kommen. Für eine bestehende Datenbank:
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-14-stufen.sql
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS wichtigkeit smallint CHECK (wichtigkeit BETWEEN 1 AND 3);
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS vorlauf_tage smallint CHECK (vorlauf_tage BETWEEN 0 AND 90);
UPDATE aufgabe SET wichtigkeit = CASE WHEN wichtig THEN 2 ELSE 1 END WHERE wichtigkeit IS NULL;
-- Termine, Infos und Ablage brauchen keinen Vorlauf: Alfred schätzt ihn nur für Aufgaben und Fristen nach
UPDATE aufgabe SET vorlauf_tage = 0 WHERE vorlauf_tage IS NULL AND art NOT IN ('aufgabe','frist');

-- „wichtig“ folgt der Stufe (ab mittel). Wer nur „wichtig“ setzt (Telegram, Zurückholen), setzt damit die Stufe:
-- wichtig = mindestens mittel (eine hohe bleibt hoch), unwichtig = niedrig.
CREATE OR REPLACE FUNCTION aufgabe_wichtigkeit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.wichtigkeit IS NOT DISTINCT FROM OLD.wichtigkeit AND NEW.wichtig IS DISTINCT FROM OLD.wichtig THEN
    NEW.wichtigkeit := CASE WHEN NEW.wichtig THEN greatest(coalesce(OLD.wichtigkeit, 2), 2) ELSE 1 END;
  END IF;
  IF NEW.wichtigkeit IS NULL THEN NEW.wichtigkeit := CASE WHEN NEW.wichtig THEN 2 ELSE 1 END; END IF;
  NEW.wichtig := NEW.wichtigkeit >= 2;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aufgabe_wichtigkeit ON aufgabe;
CREATE TRIGGER aufgabe_wichtigkeit BEFORE INSERT OR UPDATE ON aufgabe FOR EACH ROW EXECUTE FUNCTION aufgabe_wichtigkeit();

-- Korrekturen an Stufe und Vorlauf sind Beispiele fürs Schätzen. vorher: {"alt": Alfreds Schätzung, "neu": Kims Wert}
ALTER TABLE korrektur DROP CONSTRAINT IF EXISTS korrektur_was_check;
ALTER TABLE korrektur ADD CONSTRAINT korrektur_was_check CHECK (was IN ('erledigt','morgen','unwichtig','wichtig','wichtigkeit','vorlauf'));
