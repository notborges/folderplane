-- The preparation version that made each picture. Preparing a file again
-- for a newer version deletes its pictures from older ones.
ALTER TABLE pictures ADD COLUMN version TEXT NOT NULL DEFAULT '';
