-- Was Kim Alfred beibringt: wie Alfred selbst etwas machen soll. `anlass` ist gesetzt, wenn die Zeile so eine Anleitung ist
ALTER TABLE wissen ADD COLUMN IF NOT EXISTS anlass text;
-- Mit welchen Werkzeugen Alfred es dann tut („bildschirm, musik“)
ALTER TABLE wissen ADD COLUMN IF NOT EXISTS womit text;
