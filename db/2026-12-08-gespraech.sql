-- Das Gespräch mit Alfred, über alle Kanäle (Telegram, Chat-Seite). Die Chat-Seite zeigt es an.
CREATE TABLE IF NOT EXISTS gespraech (
  id     bigserial PRIMARY KEY,
  von    text NOT NULL CHECK (von IN ('du','alfred')),
  text   text NOT NULL,           -- von Alfred mit <b>, <i>, <a> wie in Telegram, von dir als reiner Text
  tasten jsonb,                   -- Tasten unter der Nachricht: [[{ "text": "…", "callback_data": "e:12" }]]
  kanal  text NOT NULL DEFAULT 'seite',
  zeit   timestamptz NOT NULL DEFAULT now()
);
