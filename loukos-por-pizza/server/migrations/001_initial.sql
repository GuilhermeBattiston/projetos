PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), request_id TEXT NOT NULL,
  digest TEXT NOT NULL, payload TEXT NOT NULL, products_cents INTEGER NOT NULL CHECK(products_cents>0),
  delivery_cents INTEGER NOT NULL CHECK(delivery_cents>=0), total_cents INTEGER NOT NULL CHECK(total_cents=products_cents+delivery_cents),
  currency TEXT NOT NULL CHECK(currency='BRL'), created_at INTEGER NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'pending', order_status TEXT NOT NULL DEFAULT 'awaiting_payment',
  review_required INTEGER NOT NULL DEFAULT 0 CHECK(review_required IN(0,1)),
  UNIQUE(session_id,request_id)
);
CREATE INDEX IF NOT EXISTS orders_owner_digest ON orders(session_id,digest,created_at);
CREATE TABLE IF NOT EXISTS attempts (
  order_id TEXT PRIMARY KEY REFERENCES orders(id), idempotency_key TEXT NOT NULL UNIQUE,
  method TEXT NOT NULL CHECK(method IN('pix','card')), payment_id TEXT UNIQUE,
  status TEXT NOT NULL, status_detail TEXT, updated_at INTEGER NOT NULL DEFAULT 0, pix TEXT, three_ds TEXT,
  created_at INTEGER NOT NULL, last_checked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS webhook_jobs (
  id TEXT PRIMARY KEY, payment_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, run_after INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'queued'
);
CREATE INDEX IF NOT EXISTS jobs_ready ON webhook_jobs(state,run_after,lease_until);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, event TEXT NOT NULL, correlation TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL
);
PRAGMA user_version=1;
PRAGMA application_id=1280334170;
