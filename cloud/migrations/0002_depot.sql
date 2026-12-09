-- 10.12.2026: Papier-Depot. Einmal auf die bestehende Datenbank anwenden:
-- npx wrangler d1 execute glaskugel --remote --file migrations/0002_depot.sql
CREATE TABLE IF NOT EXISTS depot (
  id INTEGER PRIMARY KEY, signal_id INTEGER NOT NULL UNIQUE, eroeffnet_at TEXT NOT NULL, symbol TEXT NOT NULL,
  einstieg REAL NOT NULL, stop REAL NOT NULL, ziel REAL NOT NULL, einsatz_eur REAL NOT NULL, bis TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'offen', geschlossen_at TEXT, ausstieg REAL, grund TEXT, rendite REAL, ergebnis_eur REAL,
  letzter_kurs REAL, geprueft_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_depot_status ON depot(status);
