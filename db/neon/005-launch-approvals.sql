BEGIN;
CREATE TABLE IF NOT EXISTS elysio_vercel.launch_approval_keys (
  owner text PRIMARY KEY, public_key text NOT NULL, wallet_signature text NOT NULL,
  enrolled_origin text NOT NULL, enrolled_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS elysio_vercel.launch_plan_approvals (
  project text NOT NULL REFERENCES elysio_vercel.projects(id), revision integer NOT NULL,
  owner text NOT NULL REFERENCES elysio_vercel.launch_approval_keys(owner), origin text NOT NULL,
  digest text NOT NULL, signature text NOT NULL, approved_at bigint NOT NULL,
  PRIMARY KEY(project, revision, origin)
);
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='elysio_vercel_app') THEN
    GRANT SELECT, INSERT ON elysio_vercel.launch_approval_keys, elysio_vercel.launch_plan_approvals TO elysio_vercel_app;
  END IF;
END $$;
COMMIT;
