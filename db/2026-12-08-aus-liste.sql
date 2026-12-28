-- Bei Quellen mit mehreren Listen (liste.je) merkt sich Alfred, aus welcher ein Eintrag kommt.
-- Das braucht der Rückweg: eine Aufgabe dort abhaken, wo sie herkommt (Google Tasks: Liste und Aufgabe).
ALTER TABLE eintrag ADD COLUMN IF NOT EXISTS aus_liste text;
