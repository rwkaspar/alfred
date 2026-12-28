-- Am Rechner: Fühler auf Kims Rechnern melden einmal in der Minute, ob dort gerade jemand arbeitet (worker/src/amrechner.ts).
-- Gespeichert werden nur die Geräte (mit dem Abdruck ihres Schlüssels, nie dem Schlüssel) und Zeitspannen, in denen jemand da war:
-- keine Fenster, keine Programme, keine Inhalte. Zeitspannen älter als 90 Tage löscht Alfred selbst. Für eine bestehende Datenbank:
-- scripts/dc exec -T db psql -U alfred -d alfred < db/2026-12-16-am-rechner.sql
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
