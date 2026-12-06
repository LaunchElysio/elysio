CREATE TABLE IF NOT EXISTS wallet_trades (
  wallet_id text NOT NULL REFERENCES wallet_profiles(wallet_id),
  route text NOT NULL CHECK(route IN ('bankr','flap')),
  hash text NOT NULL, token text NOT NULL,
  side text NOT NULL CHECK(side IN ('Buy','Sell')),
  symbol text NOT NULL, amount text NOT NULL, occurred bigint NOT NULL,
  PRIMARY KEY(wallet_id,route,hash,token)
);
CREATE INDEX IF NOT EXISTS wallet_trade_time ON wallet_trades(wallet_id,route,occurred DESC);
