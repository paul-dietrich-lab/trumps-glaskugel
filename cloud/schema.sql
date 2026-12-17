CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL, external_id TEXT NOT NULL, kind TEXT NOT NULL,
  published_at TEXT NOT NULL, fetched_at TEXT NOT NULL,
  text TEXT NOT NULL, url TEXT NOT NULL, image_urls TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'neu', tries INTEGER NOT NULL DEFAULT 0, claimed_at TEXT,
  UNIQUE(source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status, published_at);
CREATE INDEX IF NOT EXISTS idx_items_published ON items(published_at);
CREATE TABLE IF NOT EXISTS analyses (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, created_at TEXT NOT NULL,
  prefilter_json TEXT, analysis_json TEXT, model TEXT, latency_ms INTEGER
);
CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, created_at TEXT NOT NULL,
  symbol TEXT NOT NULL, name TEXT, richtung TEXT NOT NULL, horizont TEXT, art TEXT, themen TEXT,
  konfidenz REAL, score REAL, preis_beim_post REAL, preis_beim_signal REAL,
  bewegung_seit_post REAL, eingepreist INTEGER, gesendet INTEGER NOT NULL DEFAULT 0,
  vorlauf_24h REAL, warnung_eingepreist INTEGER -- seit 09.12.2026, nur Notizen (bestehende DB: migrations/0001_notizen.sql)
);
CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(created_at);
CREATE TABLE IF NOT EXISTS signal_checks (
  id INTEGER PRIMARY KEY, signal_id INTEGER NOT NULL, stunden INTEGER NOT NULL,
  checked_at TEXT NOT NULL, preis REAL, rendite REAL, treffer INTEGER,
  UNIQUE(signal_id, stunden)
);
CREATE TABLE IF NOT EXISTS api_costs (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL,
  purpose TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER,
  cache_read_tokens INTEGER, cache_write_tokens INTEGER, cost_eur REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_costs_day ON api_costs(day);
CREATE TABLE IF NOT EXISTS latency (
  id INTEGER PRIMARY KEY, item_id INTEGER, step TEXT NOT NULL, ms INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT);
-- Papier-Depot (seit 10.12.2026): virtueller Kauf je gemeldeter Beobachtung "steigt". Bestehende DB: migrations/0002_depot.sql
CREATE TABLE IF NOT EXISTS depot (
  id INTEGER PRIMARY KEY, signal_id INTEGER NOT NULL UNIQUE, eroeffnet_at TEXT NOT NULL, symbol TEXT NOT NULL,
  einstieg REAL NOT NULL, stop REAL NOT NULL, ziel REAL NOT NULL, einsatz_eur REAL NOT NULL, bis TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'offen', geschlossen_at TEXT, ausstieg REAL, grund TEXT, rendite REAL, ergebnis_eur REAL,
  letzter_kurs REAL, geprueft_at TEXT, einstieg_bestaetigt INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_depot_status ON depot(status);
