BEGIN;
ALTER TABLE elysio_vercel.launch_catalog
  ADD COLUMN IF NOT EXISTS bond jsonb,
  ADD COLUMN IF NOT EXISTS bond_observed_at bigint;
CREATE INDEX IF NOT EXISTS launch_catalog_bond_stage
  ON elysio_vercel.launch_catalog (route, (bond->>'kind'), bond_observed_at DESC)
  WHERE bond IS NOT NULL;
COMMIT;
