ALTER TABLE record_analysis_drafts
  ADD COLUMN duplicate_message_count integer NOT NULL DEFAULT 0 CHECK (duplicate_message_count >= 0);

CREATE INDEX record_analysis_drafts_project_digest_idx
  ON record_analysis_drafts(project_id, content_sha256);
