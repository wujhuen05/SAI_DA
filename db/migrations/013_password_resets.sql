CREATE TABLE password_resets (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  token_hash bytea UNIQUE,
  expires_at timestamptz,
  delivery text NOT NULL CHECK (delivery IN ('smtp', 'console')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'issued', 'used', 'failed')),
  CHECK ((status = 'issued') = (token_hash IS NOT NULL AND expires_at IS NOT NULL))
);

CREATE INDEX password_resets_pending_idx ON password_resets (delivery, requested_at) WHERE status = 'pending';
