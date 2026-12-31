-- Alfred, Schema
-- eintrag   = alles, was ankommt (Mail, Dokument, Notiz), mit Quelle und mit dem Recht, wer es sehen darf (sichtbar_fuer)
-- abschnitt = Text in Stücken von etwa 800 Zeichen, mit Vektor und Volltext
-- aufgabe   = der Datensatz, den der Denker aus einem Eintrag macht
-- korrektur = was Kim daran geändert hat (wird als Beispiel mitgegeben)
-- tagesplan = die höchstens drei Dinge eines Tages
-- lauf      = Protokoll der Läufe, zustand = Merker (z. B. letzte Mail-UID)

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE eintrag (
  id          serial PRIMARY KEY,
  quelle      text NOT NULL,                      -- Name der Quelle aus alfred.json, oder telegram/beispiel
  quelle_id   text NOT NULL,
  titel       text NOT NULL DEFAULT '',
  absender    text NOT NULL DEFAULT '',
  datum       timestamptz NOT NULL DEFAULT now(),
  text        text NOT NULL DEFAULT '',
  link        text,                               -- Original in Gmail bzw. Paperless
  aus_liste   text,                               -- bei Quellen mit mehreren Listen (liste.je): aus welcher der Eintrag kommt, z. B. die Aufgabenliste
  tags        text[] NOT NULL DEFAULT '{}',
  pruefsumme  text NOT NULL,
  vorfilter   text,                               -- gesetzt = geht nicht zur KI (werbung, alt)
  sichtbar_fuer text[] NOT NULL DEFAULT '{alle}',  -- wer das Original sehen darf. Zuhause immer "alle", in Firmen Personen und Gruppen aus der Quelle
  zerlegt     boolean NOT NULL DEFAULT false,     -- Abschnitte und Vektoren sind da
  ausgewertet timestamptz,
  versuche    int NOT NULL DEFAULT 0,             -- fehlgeschlagene Auswertungen
  erstellt    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quelle, quelle_id)
);
CREATE INDEX eintrag_offen ON eintrag (datum DESC) WHERE ausgewertet IS NULL AND vorfilter IS NULL;

CREATE TABLE abschnitt (
  id         serial PRIMARY KEY,
  eintrag_id int NOT NULL REFERENCES eintrag(id) ON DELETE CASCADE,
  nr         int NOT NULL,
  text       text NOT NULL,
  embedding  vector(1024),
  sichtbar_fuer text[] NOT NULL DEFAULT '{alle}',  -- vom Eintrag übernommen, damit die Suche filtert, bevor das Modell etwas sieht
  tsv        tsvector GENERATED ALWAYS AS (to_tsvector('german', text)) STORED,
  UNIQUE (eintrag_id, nr)
);
CREATE INDEX abschnitt_embedding ON abschnitt USING hnsw (embedding vector_cosine_ops);
CREATE INDEX abschnitt_tsv ON abschnitt USING gin (tsv);

CREATE TABLE aufgabe (
  id                serial PRIMARY KEY,
  eintrag_id        int REFERENCES eintrag(id) ON DELETE CASCADE,
  art               text NOT NULL CHECK (art IN ('aufgabe','frist','termin','info','ablage')),
  titel             text NOT NULL,
  faellig           date,
  wichtig           boolean NOT NULL DEFAULT false,  -- folgt der Stufe (ab 2), siehe aufgabe_wichtigkeit()
  wichtigkeit       smallint CHECK (wichtigkeit BETWEEN 1 AND 3),  -- 3 hoch, 2 mittel, 1 niedrig (Alfreds Schätzung oder Kims Wort)
  dringend          boolean NOT NULL DEFAULT false,  -- eilt unabhängig vom Datum: jemand wartet auf Kim. Fristen rechnet der Code
  vorlauf_tage      smallint CHECK (vorlauf_tage BETWEEN 0 AND 90),  -- so viele Tage vor der Frist anfangen; leer = noch nicht geschätzt
  am_tag            boolean NOT NULL DEFAULT false,  -- faellig heißt „am“ (an diesem Tag zu tun, vorher nicht zur Wahl), sonst „bis“ (Frist)
  vorziehbar        boolean NOT NULL DEFAULT false,  -- nur mit am_tag: der geplante Tag, früher ginge auch. Sonst der früheste Tag
  vorarbeit_lohnt   boolean,                         -- gibt es vorab etwas nachzusehen oder zu schreiben? NULL: noch nicht gefragt (vorarbeit.ts)
  um                time,                            -- Uhrzeit (zurzeit.ts erinnert daran), NULL: keine
  nachhaken         boolean NOT NULL DEFAULT false,  -- nachfragen, bis Kim abgehakt hat
  vorher_min        smallint NOT NULL DEFAULT 0 CHECK (vorher_min BETWEEN 0 AND 240),  -- so viele Minuten vor der Uhrzeit erinnern
  fuer              text NOT NULL DEFAULT '',        -- wessen Sache, wenn nicht Kims: Name aus der Anschrift (auswerten.ts), dann nicht auf sein Brett
  warum             text NOT NULL DEFAULT '',
  naechster_schritt text NOT NULL DEFAULT '',
  dauer_min         int,                           -- Alfreds Schätzung in Minuten (5, 15, 30, 60, 120), leer = keine
  wiederholung      text CHECK (wiederholung IN ('täglich','wöchentlich','zweiwöchentlich','monatlich','vierteljährlich','jährlich')),  -- leer = einmalig (wiederholung.ts)
  vorgaenger        int REFERENCES aufgabe(id) ON DELETE SET NULL,  -- die Aufgabe der Reihe davor
  stand             text NOT NULL DEFAULT 'offen' CHECK (stand IN ('offen','erledigt','verworfen','abgelegt')),
  verschoben_auf    date,                          -- "morgen": bis dahin nicht zeigen
  vorgezogen_auf    date,                          -- Kim will sie an diesem Tag machen: an dem Tag ganz vorn
  verschoben        int NOT NULL DEFAULT 0,        -- wie oft schon verschoben
  erledigt_am       timestamptz,
  modell            text,
  erstellt          timestamptz NOT NULL DEFAULT now(),
  geaendert         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX aufgabe_offen ON aufgabe (faellig) WHERE stand = 'offen';
CREATE INDEX aufgabe_vorgaenger ON aufgabe (vorgaenger) WHERE vorgaenger IS NOT NULL;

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
CREATE TRIGGER aufgabe_wichtigkeit BEFORE INSERT OR UPDATE ON aufgabe FOR EACH ROW EXECUTE FUNCTION aufgabe_wichtigkeit();

CREATE TABLE korrektur (
  id         serial PRIMARY KEY,
  aufgabe_id int NOT NULL REFERENCES aufgabe(id) ON DELETE CASCADE,
  was        text NOT NULL CHECK (was IN ('erledigt','morgen','unwichtig','wichtig','wichtigkeit','vorlauf','zum_datum')),
  kanal      text NOT NULL DEFAULT 'telegram',
  vorher     jsonb NOT NULL DEFAULT '{}',
  erstellt   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tagesplan (
  tag           date PRIMARY KEY,
  aufgaben      int[] NOT NULL DEFAULT '{}',
  nachricht_id  bigint,                            -- Telegram-Nachricht vom Morgen
  rueckblick_id bigint,                            -- Telegram-Nachricht vom Abend
  erstellt      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lauf (
  id     serial PRIMARY KEY,
  art    text NOT NULL,
  beginn timestamptz NOT NULL DEFAULT now(),
  ende   timestamptz,
  ok     boolean,
  zahlen jsonb NOT NULL DEFAULT '{}',
  fehler text
);
CREATE INDEX lauf_art ON lauf (art, beginn DESC);

-- Das Gespräch mit Alfred, über alle Kanäle (Telegram, Chat-Seite). Die Chat-Seite zeigt es an.
CREATE TABLE gespraech (
  id     bigserial PRIMARY KEY,
  von    text NOT NULL CHECK (von IN ('du','alfred')),
  text   text NOT NULL,           -- von Alfred mit <b>, <i>, <a> wie in Telegram, von dir als reiner Text
  tasten jsonb,                   -- Tasten unter der Nachricht: [[{ "text": "…", "callback_data": "e:12" }]]
  kanal  text NOT NULL DEFAULT 'seite',
  zeit   timestamptz NOT NULL DEFAULT now(),
  gemerkt timestamptz,                   -- wann das Gedächtnis diesen Satz gelesen hat
  lernen  boolean NOT NULL DEFAULT true  -- false: daraus wird nichts gelernt (am Sprachgerät ohne Weckwort gesagt, oder „Vergiss das“)
);
CREATE INDEX gespraech_ungelesen ON gespraech (id) WHERE von = 'du' AND gemerkt IS NULL;

-- Alfreds Gedächtnis: was Kim ihm gesagt hat und was davon bleibt. Eine Tatsache je Zeile, als vollständiger Satz.
CREATE TABLE wissen (
  id           bigserial PRIMARY KEY,
  text         text NOT NULL,
  embedding    vector(1024),
  gespraech_id bigint REFERENCES gespraech(id) ON DELETE SET NULL,   -- der Satz, aus dem Alfred das gelernt hat
  kanal        text,                          -- wie es gesagt wurde: seite, telegram, geraet
  regel        boolean NOT NULL DEFAULT false,  -- eine Anweisung, wie Alfred etwas einordnen oder behandeln soll (geht beim Einsortieren vor)
  anlass       text,                          -- gesetzt, wenn Kim Alfred damit beigebracht hat, wie er selbst etwas macht: wann es gilt
  womit        text,                          -- dazu: mit welchen Werkzeugen er es dann tut
  seit         timestamptz NOT NULL DEFAULT now(),
  geaendert    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wissen_embedding ON wissen USING hnsw (embedding vector_cosine_ops);

-- Alfreds eigene Liste in einer Aufgaben-App: welcher Punkt dort zu welcher Aufgabe gehört.
CREATE TABLE spiegel (
  aufgabe_id int PRIMARY KEY REFERENCES aufgabe(id) ON DELETE CASCADE,
  dort_id    text NOT NULL,
  angelegt   timestamptz NOT NULL DEFAULT now(),
  weg_am     timestamptz          -- dort abgehakt oder entfernt. Die Zeile bleibt, bis das Ding wieder aufs Brett kommt
);

CREATE TABLE zustand (
  schluessel text PRIMARY KEY,
  wert       jsonb NOT NULL,
  geaendert  timestamptz NOT NULL DEFAULT now()
);

-- Was Alfred für eine Aufgabe vorgearbeitet hat
CREATE TABLE IF NOT EXISTS vorarbeit (
  aufgabe_id  int PRIMARY KEY REFERENCES aufgabe(id) ON DELETE CASCADE,
  stand       text NOT NULL CHECK (stand IN ('vorbereitet', 'braucht_dich')),
  bericht     text NOT NULL,                 -- ein, zwei Sätze an Kim: was Alfred getan oder gefunden hat
  fuer_nutzer text NOT NULL DEFAULT '',      -- der Handgriff, der für den Nutzer bleibt
  entwurf     jsonb,                         -- {betreff, an, ordner}, wenn ein Antwortentwurf im Postfach liegt
  werkzeuge   text[] NOT NULL DEFAULT '{}',  -- welche Werkzeuge Alfred dafür genommen hat, in dieser Reihenfolge
  quelle_stand text,                         -- Prüfsumme des Eintrags: Ändert er sich, arbeitet Alfred neu vor
  dauer_ms    int,
  erstellt    timestamptz NOT NULL DEFAULT now()
);

-- Das Morgengespräch des Tages
CREATE TABLE IF NOT EXISTS morgen (
  tag      date PRIMARY KEY,
  text     text NOT NULL,
  stand    text NOT NULL,
  erstellt timestamptz NOT NULL DEFAULT now()
);

-- Timer und Wecker
CREATE TABLE IF NOT EXISTS wecker (
  id       serial PRIMARY KEY,
  art      text NOT NULL CHECK (art IN ('timer', 'wecker')),
  um       timestamptz NOT NULL,                -- wann es klingeln soll
  dauer    int,                                 -- Sekunden, nur beim Timer
  wofuer   text NOT NULL DEFAULT '',            -- „die Nudeln“: passt hinter „für“, Alfred sagt es nach dem Klingeln
  kanal    text,                                -- wo Kim ihn gestellt hat (geraet, chat, telegram)
  erstellt timestamptz NOT NULL DEFAULT now(),
  erledigt timestamptz,                         -- vorbei: geklingelt, abgesagt oder verpasst (siehe wie)
  wie      text CHECK (wie IN ('geklingelt', 'abgesagt', 'verpasst'))
);
CREATE INDEX IF NOT EXISTS wecker_offen ON wecker (um) WHERE erledigt IS NULL;

-- Am Rechner: Fühler melden, ob an einem Rechner gerade jemand arbeitet. Nur Geräte (Abdruck des Schlüssels) und
-- Zeitspannen, keine Fenster, Programme oder Inhalte. Siehe db/2026-12-16-am-rechner.sql und worker/src/amrechner.ts.
CREATE TABLE IF NOT EXISTS fuehler (
  id        serial PRIMARY KEY,
  abdruck   text NOT NULL UNIQUE,              -- sha256 des Schlüssels
  name      text NOT NULL DEFAULT '',          -- wie der Rechner sich nennt (Rechnername), kommt mit dem ersten Puls
  art       text NOT NULL DEFAULT 'linux',     -- welcher Fühler (linux; später windows, mac, …)
  wie       text NOT NULL DEFAULT '',          -- woher er weiß, ob jemand da ist (gnome, screensaver, x11, loginctl)
  angelegt  timestamptz NOT NULL DEFAULT now(),
  zuletzt   timestamptz,                       -- letzter Puls
  aktiv_um  timestamptz                        -- letzter Puls, bei dem jemand da war
);
CREATE TABLE IF NOT EXISTS am_rechner (
  id         bigserial PRIMARY KEY,
  fuehler_id int REFERENCES fuehler(id) ON DELETE SET NULL,   -- getrennt: Die Zeiten bleiben, bis „Alles löschen“
  von        timestamptz NOT NULL,
  bis        timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS am_rechner_bis ON am_rechner (bis);
CREATE INDEX IF NOT EXISTS am_rechner_geraet ON am_rechner (fuehler_id, bis);

-- Gleichlauf: was auf allen Wegen geschieht, damit jedes Gespräch es weiß (geschehen.ts). Die Wortwechsel stehen in gespraech.
-- Nach zwei Tagen löscht Alfred die Zeilen selbst
CREATE TABLE IF NOT EXISTS geschehen (
  id    bigserial PRIMARY KEY,
  zeit  timestamptz NOT NULL DEFAULT now(),
  weg   text NOT NULL DEFAULT '',            -- geraet, telegram, seite, fokus (Brett), liste, google, mcp, alfred
  text  text NOT NULL,                       -- ein kurzer Satz: „abgehakt: „Einkaufen““
  aufgabe_id int                             -- bei Änderungen an einer Aufgabe: welche
);
CREATE INDEX IF NOT EXISTS geschehen_zeit ON geschehen (zeit);

-- Anhänge in Paperless ablegen (ablage.ts): was Alfred mit jedem Anhang einer Mail gemacht hat
CREATE TABLE IF NOT EXISTS ablage (
  id         serial PRIMARY KEY,
  mail_id    text NOT NULL,                  -- Googles Kennung der Mail
  teil       text NOT NULL DEFAULT '',       -- Teil der Mail (partId), '' = die Mail selbst
  stand      text NOT NULL,                  -- Mail: fertig, keiner, eigene, warnung. Anhang: nein, bereit, gesendet, abgelegt, doppelt, fehler
  betreff    text NOT NULL DEFAULT '',
  titel      text NOT NULL DEFAULT '',       -- der Titel in Paperless
  paperless_task text,                       -- Kennung der Aufgabe bei Paperless, solange es verarbeitet
  dokument   int,                            -- das Dokument in Paperless
  gemeldet   boolean NOT NULL DEFAULT false, -- in Telegram gesagt
  zeit       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mail_id, teil)
);
CREATE INDEX IF NOT EXISTS ablage_offen ON ablage (stand) WHERE stand IN ('bereit', 'gesendet') OR (stand = 'abgelegt' AND NOT gemeldet);

-- Alfred baut an sich selbst (selbstbau.ts): Bauwünsche ohne Kims Daten
CREATE TABLE IF NOT EXISTS bauwunsch (
  id         serial PRIMARY KEY,
  text       text NOT NULL,                  -- die Fähigkeit, allgemein und ohne Kims Daten: nur das bekommt der Baumeister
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

-- Linien zwischen Eingängen: Alfred merkt sich, was zur selben Sache gehört und warum (worker/src/verbinden.ts).
CREATE TABLE IF NOT EXISTS verbindung (
  a        int NOT NULL REFERENCES eintrag(id) ON DELETE CASCADE,
  b        int NOT NULL REFERENCES eintrag(id) ON DELETE CASCADE,
  was      text NOT NULL DEFAULT '',          -- die gemeinsame Sache beim Namen („Rahmenvertrag Feinblech“), in beide Richtungen lesbar
  erstellt timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a, b),
  CHECK (a < b)
);
CREATE INDEX IF NOT EXISTS verbindung_b ON verbindung (b);
ALTER TABLE eintrag ADD COLUMN IF NOT EXISTS verbunden timestamptz;   -- wann Alfred nach Verbindungen gesucht hat

-- Daueraufträge (dauerauftrag.ts): was Alfred von selbst tut, zu einer Zeit, wenn etwas eintrifft oder wenn etwas so ist
CREATE TABLE IF NOT EXISTS dauerauftrag (
  id         serial PRIMARY KEY,
  text       text NOT NULL,                  -- Alfreds Zusage: „Jeden Freitag um 17 Uhr sage ich dir, was nächste Woche ansteht.“
  anstoss    text NOT NULL CHECK (anstoss IN ('uhrzeit', 'eingang', 'nachsehen')),
  wenn       text NOT NULL DEFAULT '',       -- bei eingang und nachsehen: worauf er wartet („sobald das Paket zugestellt ist“)
  tage       text NOT NULL DEFAULT '',       -- täglich, einmal, „Montag, Donnerstag“ oder „monatlich 1“
  tag        date,                           -- bei einmal: der Tag
  zeiten     text NOT NULL DEFAULT '',       -- „07:00“ oder „09:00, 12:00“
  womit      text NOT NULL DEFAULT '',       -- welche Werkzeuge er dafür nehmen darf, wenn eine Mail der Anstoß ist
  einmal     boolean NOT NULL DEFAULT false, -- nach dem ersten Mal erledigt
  bis        date,                           -- danach hat es keinen Sinn mehr
  naechste   timestamptz,                    -- wann er das nächste Mal dran ist (uhrzeit, nachsehen)
  gesehen    int NOT NULL DEFAULT 0,         -- eingang: bis zu diesem Eintrag hat er schon verglichen
  versuche   int NOT NULL DEFAULT 0,         -- so oft hat die KI beim letzten Mal nicht geantwortet
  mal        int NOT NULL DEFAULT 0,
  zuletzt    timestamptz,
  gesagt     text NOT NULL DEFAULT '',       -- was er zuletzt dazu gesagt hat, damit er nichts doppelt meldet
  kanal      text NOT NULL DEFAULT '',
  ende       timestamptz,
  wie        text NOT NULL DEFAULT '',       -- erledigt, beendet, abgelaufen
  erstellt   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dauerauftrag_offen ON dauerauftrag (anstoss) WHERE ende IS NULL;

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
