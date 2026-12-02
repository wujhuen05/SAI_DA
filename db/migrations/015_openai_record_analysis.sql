ALTER TABLE record_analysis_drafts
  DROP CONSTRAINT record_analysis_drafts_mode_check,
  ADD CONSTRAINT record_analysis_drafts_mode_check CHECK (mode IN ('mock', 'openai')),
  ADD COLUMN summary text,
  ADD COLUMN summary_evidence jsonb;

ALTER TABLE record_analysis_items ADD COLUMN analysis_metadata jsonb;
ALTER TABLE record_analysis_evidence ADD COLUMN speaker text, ADD COLUMN occurred_at timestamptz;

ALTER TABLE record_analysis_items
  DROP CONSTRAINT record_analysis_items_category_check,
  ADD CONSTRAINT record_analysis_items_category_check
    CHECK (category IN ('discussion','issue','decision','unresolved','task','next_step','schedule','verification'));

CREATE UNIQUE INDEX record_analysis_drafts_openai_source_idx
  ON record_analysis_drafts(project_id, content_sha256) WHERE mode = 'openai';
