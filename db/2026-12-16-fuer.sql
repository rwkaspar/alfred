-- Wessen Sache eine Aufgabe ist: Alfred erkennt an der Anschrift, an wen im Haushalt ein Brief geht.
-- Leer = Kims (oder gemeinsam). Sonst der Name aus der Anschrift: Die Aufgabe kommt nicht auf sein Brett.
ALTER TABLE aufgabe ADD COLUMN IF NOT EXISTS fuer text NOT NULL DEFAULT '';
