CREATE SCHEMA IF NOT EXISTS elysio_vercel;
CREATE TABLE IF NOT EXISTS elysio_vercel.projects (
  id text PRIMARY KEY, owner text NOT NULL, revision integer NOT NULL,
  profile text NOT NULL, updated bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS studio_owner ON elysio_vercel.projects(owner);
CREATE TABLE IF NOT EXISTS elysio_vercel.montra_attempts (
  project text PRIMARY KEY, owner text NOT NULL, ref text NOT NULL, creator text NOT NULL,
  factory text NOT NULL, predicted text NOT NULL, hash text, state text NOT NULL,
  quote text, revision integer
);
CREATE INDEX IF NOT EXISTS montra_market_address ON elysio_vercel.montra_attempts(lower(predicted));
CREATE TABLE IF NOT EXISTS elysio_vercel.route_launches (
  project text NOT NULL, route text NOT NULL, ref text NOT NULL, revision integer NOT NULL,
  quote text NOT NULL, state text NOT NULL, hash text, token text, evidence text,
  updated bigint NOT NULL, PRIMARY KEY(project, route)
);
CREATE INDEX IF NOT EXISTS route_market_address ON elysio_vercel.route_launches(route,lower(token));
CREATE TABLE IF NOT EXISTS elysio_vercel.terminal_labels (
  project text NOT NULL, route text NOT NULL, token text NOT NULL, checked bigint NOT NULL,
  state text NOT NULL, label text, platform_id text, PRIMARY KEY(project,route)
);
CREATE TABLE IF NOT EXISTS elysio_vercel.launch_catalog (
  route text NOT NULL, token text NOT NULL, name text NOT NULL, symbol text NOT NULL,
  hash text, pair text, logo text NOT NULL, description text NOT NULL, created_at bigint,
  observed_at bigint NOT NULL, socials text NOT NULL DEFAULT '{}', profile_ref text,
  profile_checked_at bigint NOT NULL DEFAULT 0, PRIMARY KEY(route,token)
);
CREATE INDEX IF NOT EXISTS launch_catalog_time ON elysio_vercel.launch_catalog(route, created_at DESC NULLS LAST, token);
CREATE TABLE IF NOT EXISTS elysio_vercel.market_history (
  market_key text PRIMARY KEY, observed_at bigint NOT NULL, snapshot jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS market_history_expiry ON elysio_vercel.market_history(observed_at);
