ALTER TABLE storage_upload_intents
  DROP CONSTRAINT IF EXISTS storage_upload_intents_state_check;
ALTER TABLE storage_upload_intents
  ADD CONSTRAINT storage_upload_intents_state_check
  CHECK (state IN ('pending','processing','completed','failed','expired'));
DROP INDEX IF EXISTS storage_upload_intents_project_pending_idx;
CREATE INDEX storage_upload_intents_project_reserved_idx ON storage_upload_intents(project_id, expires_at)
  WHERE state IN ('pending','processing','failed');
