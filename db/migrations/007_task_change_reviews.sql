ALTER TABLE record_analysis_items
  ADD CONSTRAINT record_analysis_items_id_project_key UNIQUE (id, project_id);

CREATE TABLE record_analysis_task_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL UNIQUE REFERENCES record_analysis_items(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','ignored','already_applied')),
  comparison_type text NOT NULL CHECK (comparison_type IN ('new_candidate','possible_duplicate','already_applied')),
  candidate_matches jsonb NOT NULL DEFAULT '[]'::jsonb,
  selected_action text CHECK (selected_action IN ('create','update','ignore','already_applied')),
  target_task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  before_snapshot jsonb,
  after_snapshot jsonb,
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  applied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (item_id, project_id) REFERENCES record_analysis_items(id, project_id) ON DELETE CASCADE
);
CREATE INDEX record_analysis_task_reviews_project_idx ON record_analysis_task_reviews(project_id, status, updated_at DESC);
