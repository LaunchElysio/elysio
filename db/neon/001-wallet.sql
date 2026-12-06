CREATE TABLE IF NOT EXISTS wallet_profiles (
  wallet_id text PRIMARY KEY CONSTRAINT wallet_profiles_id_check CHECK (wallet_id ~ '^(eip155:[1-9][0-9]*:)?0x[0-9a-f]{40}$'),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 48),
  created bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet_challenges (
  digest text PRIMARY KEY, address text NOT NULL,
  chain bigint NOT NULL, message text NOT NULL, origin text NOT NULL, expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS wallet_challenge_expiry ON wallet_challenges(expires);
CREATE TABLE IF NOT EXISTS wallet_sessions (
  digest text PRIMARY KEY, wallet_id text NOT NULL REFERENCES wallet_profiles(wallet_id),
  origin text NOT NULL, expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS wallet_session_expiry ON wallet_sessions(expires);
