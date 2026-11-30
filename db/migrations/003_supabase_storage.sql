ALTER TABLE collaboration_records
  DROP CONSTRAINT IF EXISTS collaboration_records_status_check;
ALTER TABLE collaboration_records
  ADD CONSTRAINT collaboration_records_status_check CHECK (status = 'pending_analysis');

ALTER TABLE collaboration_records
  ADD COLUMN retention_state text NOT NULL DEFAULT 'retained_pending_analysis'
    CHECK (retention_state IN ('retained_pending_analysis','analysis_complete','awaiting_user_approval','approved_evidence_verified','deletion_pending','deletion_failed','deleted')),
  ADD COLUMN analysis_completed_at timestamptz,
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN approved_by uuid REFERENCES users(id),
  ADD COLUMN evidence_verified_at timestamptz,
  ADD COLUMN delete_attempt_count integer NOT NULL DEFAULT 0 CHECK (delete_attempt_count >= 0),
  ADD COLUMN last_delete_error text,
  ADD COLUMN original_deleted_at timestamptz;

ALTER TABLE collaboration_messages
  ADD COLUMN line_number integer,
  ADD COLUMN is_duplicate boolean NOT NULL DEFAULT false,
  ADD COLUMN duplicate_of_message_id bigint REFERENCES collaboration_messages(id);

CREATE TABLE storage_upload_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id uuid REFERENCES tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('record','submission')),
  original_name text NOT NULL,
  object_key text NOT NULL UNIQUE,
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  reservation_bytes bigint NOT NULL CHECK (reservation_bytes >= byte_size),
  mime_type text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','completed','failed','expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE INDEX storage_upload_intents_project_pending_idx ON storage_upload_intents(project_id, expires_at) WHERE state='pending';

CREATE TABLE task_submission_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  submitted_by uuid NOT NULL REFERENCES users(id),
  url text NOT NULL CHECK (char_length(url) <= 2048),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  is_late boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_submission_links_task_idx ON task_submission_links(task_id, submitted_at DESC);
