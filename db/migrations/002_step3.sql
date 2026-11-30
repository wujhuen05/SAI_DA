CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
  requirements text NOT NULL DEFAULT '' CHECK (char_length(requirements) <= 5000),
  assignee_id uuid REFERENCES users(id) ON DELETE SET NULL,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','completed','blocked')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_project_due_idx ON tasks(project_id, due_at);

CREATE TABLE collaboration_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES users(id), original_name text NOT NULL, sha256 text NOT NULL,
  object_key text NOT NULL, byte_size bigint NOT NULL, mime_type text NOT NULL,
  status text NOT NULL DEFAULT 'pending_analysis' CHECK (status = 'pending_analysis'),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(project_id, sha256)
);
CREATE TABLE collaboration_messages (
  id bigserial PRIMARY KEY, record_id uuid NOT NULL REFERENCES collaboration_records(id) ON DELETE CASCADE,
  speaker text, occurred_at timestamptz, content text NOT NULL, fingerprint text NOT NULL
);
CREATE INDEX collaboration_messages_fingerprint_idx ON collaboration_messages(record_id, fingerprint);

CREATE TABLE task_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  submitted_by uuid NOT NULL REFERENCES users(id), original_name text NOT NULL, object_key text NOT NULL,
  sha256 text NOT NULL, byte_size bigint NOT NULL, mime_type text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(), is_late boolean NOT NULL
);
CREATE INDEX task_submissions_task_idx ON task_submissions(task_id, submitted_at DESC);
