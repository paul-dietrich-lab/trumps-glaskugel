-- 17.12.2026: Papier-Depot kauft zum ersten Kurs, zu dem Paul handeln kann (Mo bis Fr 7:30 bis 23:00 Uhr).
-- Bestehende Positionen bekommen 0 und werden bei der naechsten Pruefung auf diesen Kurs umgestellt.
-- npx wrangler d1 execute glaskugel --remote --file migrations/0003_einstieg.sql
ALTER TABLE depot ADD COLUMN einstieg_bestaetigt INTEGER NOT NULL DEFAULT 0;
