CREATE TABLE auth_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    factor_key_digest BLOB,
    mfa_policy TEXT NOT NULL DEFAULT 'optional' CHECK (mfa_policy IN ('optional', 'admins', 'all'))
);
INSERT INTO auth_settings (id) VALUES (1);

CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'disabled')),
    password_hash TEXT NOT NULL DEFAULT '',
    factor BLOB,
    force_mfa INTEGER NOT NULL DEFAULT 0,
    last_counter INTEGER NOT NULL DEFAULT -1,
    created_at INTEGER NOT NULL
);

CREATE TABLE activations (
    digest BLOB PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);

CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    digest BLOB NOT NULL UNIQUE,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('preauth', 'mfa', 'enroll', 'full')),
    origin TEXT NOT NULL,
    csrf TEXT NOT NULL,
    pending_factor BLOB,
    pending_expires_at INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    active_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    fresh_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE recovery_codes (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    digest BLOB NOT NULL,
    PRIMARY KEY (user_id, digest)
);

CREATE TABLE source_bindings (
    id TEXT PRIMARY KEY,
    root_digest BLOB NOT NULL,
    generation TEXT NOT NULL,
    read_only INTEGER NOT NULL DEFAULT 1,
    present INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE source_grants (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES source_bindings(id) ON DELETE CASCADE,
    permission TEXT NOT NULL CHECK (permission IN ('read', 'write')),
    PRIMARY KEY (user_id, source_id)
);

CREATE TABLE auth_limits (
    bucket TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    attempts INTEGER NOT NULL
);

CREATE TABLE security_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    actor_id TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    event TEXT NOT NULL
);
CREATE INDEX security_events_time ON security_events(created_at);
