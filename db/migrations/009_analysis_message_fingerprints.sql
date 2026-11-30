CREATE TABLE record_analysis_source_messages (
  id bigserial PRIMARY KEY,
  draft_id uuid NOT NULL,
  project_id uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  line_number integer CHECK (line_number IS NULL OR line_number > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, fingerprint),
  FOREIGN KEY (draft_id, project_id) REFERENCES record_analysis_drafts(id, project_id) ON DELETE CASCADE
);
CREATE INDEX record_analysis_source_messages_draft_idx ON record_analysis_source_messages(draft_id);
