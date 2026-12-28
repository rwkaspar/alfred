-- Rechte-Feld: wer das Original sehen darf. Zuhause steht überall "alle".
-- In Firmen kommen hier Personen und Gruppen aus der Quelle hinein, die Suche filtert danach.
ALTER TABLE eintrag   ADD COLUMN IF NOT EXISTS sichtbar_fuer text[] NOT NULL DEFAULT '{alle}';
ALTER TABLE abschnitt ADD COLUMN IF NOT EXISTS sichtbar_fuer text[] NOT NULL DEFAULT '{alle}';
