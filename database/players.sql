SELECT pg_advisory_xact_lock(494627, 23);
CREATE TABLE IF NOT EXISTS player_accounts (
  player_id VARCHAR(50) PRIMARY KEY REFERENCES users(id),
  handle TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS player_sessions (
  token_hash TEXT PRIMARY KEY,
  player_id VARCHAR(50) NOT NULL REFERENCES player_accounts(player_id),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS player_sessions_expiry ON player_sessions(expires_at);
CREATE TABLE IF NOT EXISTS google_players (
  subject TEXT PRIMARY KEY,
  player_id VARCHAR(50) UNIQUE NOT NULL REFERENCES users(id)
);
