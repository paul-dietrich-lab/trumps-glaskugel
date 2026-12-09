-- 09.12.2026: Notizen je Signal fuer die spaetere Auswertung (kein Einfluss auf den Score).
-- Einmal auf die bestehende Datenbank anwenden: npx wrangler d1 execute glaskugel --remote --file migrations/0001_notizen.sql
ALTER TABLE signals ADD COLUMN vorlauf_24h REAL;
ALTER TABLE signals ADD COLUMN warnung_eingepreist INTEGER;
