ALTER TABLE password_resets
  DROP CONSTRAINT IF EXISTS password_resets_delivery_check;

ALTER TABLE password_resets
  ADD CONSTRAINT password_resets_delivery_check
  CHECK (delivery IN ('smtp', 'console', 'resend'));

CREATE TABLE resend_email_quota (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  usage_day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  daily_attempts integer NOT NULL DEFAULT 0 CHECK (daily_attempts BETWEEN 0 AND 100),
  usage_month date NOT NULL DEFAULT date_trunc('month', now() AT TIME ZONE 'UTC')::date,
  monthly_attempts integer NOT NULL DEFAULT 0 CHECK (monthly_attempts BETWEEN 0 AND 3000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO resend_email_quota (id) VALUES (true);
