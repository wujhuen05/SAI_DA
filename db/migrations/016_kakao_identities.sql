CREATE TABLE user_identities (
  provider text NOT NULL CHECK (provider IN ('kakao')),
  provider_user_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_user_id),
  UNIQUE (provider, user_id)
);
