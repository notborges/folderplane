-- Every file the worker found in a source, as it was when last seen. A file
-- whose size or modification time changes is prepared again.
CREATE TABLE files (
    source_id   TEXT NOT NULL,
    path        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    modified_ns INTEGER NOT NULL,
    -- The walk that last saw the file; files an entire walk missed are gone.
    walk        INTEGER NOT NULL,
    -- The preparation version the file is done for; NULL until then.
    prepared    TEXT,
    -- Why preparing failed, when it did. Not retried until the file changes.
    failure     TEXT,
    PRIMARY KEY (source_id, path)
) WITHOUT ROWID;

-- What a reader found in a file (video, image or audio details) as JSON, or
-- the error that says it can't be read. Valid only for the size and time.
CREATE TABLE details (
    source_id   TEXT NOT NULL,
    path        TEXT NOT NULL,
    kind        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    modified_ns INTEGER NOT NULL,
    body        TEXT,
    error       TEXT,
    PRIMARY KEY (source_id, path, kind)
) WITHOUT ROWID;

-- Pictures in the cache directory and the file each was made from, so a
-- changed or removed file's pictures can be deleted.
CREATE TABLE pictures (
    cache_path TEXT PRIMARY KEY,
    source_id  TEXT NOT NULL,
    path       TEXT NOT NULL,
    bytes      INTEGER NOT NULL
) WITHOUT ROWID;

CREATE INDEX pictures_file ON pictures (source_id, path);

CREATE TABLE walks (
    source_id   TEXT PRIMARY KEY,
    walk        INTEGER NOT NULL,
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    error       TEXT
) WITHOUT ROWID;
