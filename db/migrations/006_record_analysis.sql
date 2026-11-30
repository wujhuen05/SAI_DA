CREATE TABLE record_analysis_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id),
  original_name text NOT NULL CHECK (char_length(original_name) BETWEEN 1 AND 240),
  source_kind text NOT NULL CHECK (source_kind IN ('kakao','meeting')),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  mode text NOT NULL DEFAULT 'mock' CHECK (mode = 'mock'),
  mode_label text NOT NULL DEFAULT 'Mock · 규칙 기반 v1',
  status text NOT NULL DEFAULT 'reviewing' CHECK (status IN ('reviewing','reviewed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, project_id)
);
CREATE INDEX record_analysis_drafts_project_created_idx ON record_analysis_drafts(project_id, created_at DESC);

CREATE TABLE record_analysis_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL,
  project_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('discussion','issue','decision','unresolved','task','next_step')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
  details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 3000),
  assignee_name text CHECK (char_length(assignee_name) <= 80),
  assignee_id uuid REFERENCES users(id),
  due_at timestamptz,
  requirements text NOT NULL DEFAULT '' CHECK (char_length(requirements) <= 5000),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 3000),
  next_step text NOT NULL DEFAULT '' CHECK (char_length(next_step) <= 1000),
  confidence text NOT NULL CHECK (confidence IN ('high','medium','low')),
  uncertainty text NOT NULL DEFAULT '' CHECK (char_length(uncertainty) <= 1000),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected')),
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  resulting_task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (draft_id, project_id) REFERENCES record_analysis_drafts(id, project_id) ON DELETE CASCADE
);
CREATE INDEX record_analysis_items_project_draft_idx ON record_analysis_items(project_id, draft_id, created_at);

CREATE TABLE record_analysis_evidence (
  id bigserial PRIMARY KEY,
  item_id uuid NOT NULL REFERENCES record_analysis_items(id) ON DELETE CASCADE,
  line_number integer CHECK (line_number IS NULL OR line_number > 0),
  excerpt text NOT NULL CHECK (char_length(excerpt) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX record_analysis_evidence_item_idx ON record_analysis_evidence(item_id);
