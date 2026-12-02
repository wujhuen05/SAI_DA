CREATE TABLE project_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
  start_at timestamptz,
  due_at timestamptz NOT NULL,
  assignee_id uuid,
  sort_order integer NOT NULL CHECK (sort_order > 0),
  status text NOT NULL CHECK (status IN ('planned', 'in_progress', 'completed')),
  completion_mode text NOT NULL CHECK (completion_mode IN ('manual', 'automatic')),
  completed_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1,
  UNIQUE (project_id, id),
  FOREIGN KEY (project_id, assignee_id) REFERENCES project_members(project_id, user_id)
    ON DELETE SET NULL (assignee_id),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
  CHECK (start_at IS NULL OR start_at <= due_at)
);

CREATE INDEX project_milestones_order_idx ON project_milestones(project_id, sort_order, due_at);
ALTER TABLE tasks ADD CONSTRAINT tasks_project_id_id_unique UNIQUE (project_id, id);

CREATE TABLE milestone_tasks (
  task_id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  milestone_id uuid NOT NULL,
  required boolean NOT NULL DEFAULT true,
  submission_required boolean NOT NULL DEFAULT false,
  FOREIGN KEY (project_id, task_id) REFERENCES tasks(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, milestone_id) REFERENCES project_milestones(project_id, id) ON DELETE CASCADE,
  CHECK (required OR NOT submission_required)
);
CREATE INDEX milestone_tasks_milestone_idx ON milestone_tasks(project_id, milestone_id);

CREATE TABLE milestone_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id uuid NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('created', 'updated', 'completed', 'auto_completed', 'deleted')),
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX milestone_history_lookup_idx ON milestone_history(project_id, milestone_id, id DESC);

ALTER TABLE project_notifications DROP CONSTRAINT project_notifications_event_type_check;
ALTER TABLE project_notifications ADD CONSTRAINT project_notifications_event_type_check CHECK (event_type IN (
  'task_assigned','task_updated','deadline_soon','overdue','submission','late_submission','new_letter',
  'milestone_deadline_soon','milestone_overdue','milestone_completed','milestone_schedule_changed'
));

CREATE VIEW milestone_task_progress AS
SELECT link.*, t.title, t.status, t.due_at, u.display_name AS assignee_name,
  submission.is_late,
  submission.submitted_at IS NOT NULL AS submitted,
  (t.status = 'completed' AND (NOT link.submission_required OR submission.submitted_at IS NOT NULL)) AS satisfied
FROM milestone_tasks link
JOIN tasks t ON t.project_id = link.project_id AND t.id = link.task_id
LEFT JOIN users u ON u.id = t.assignee_id
LEFT JOIN LATERAL (
  SELECT submitted_at, is_late FROM (
    SELECT submitted_at, is_late FROM task_submissions WHERE task_id = t.id
    UNION ALL
    SELECT submitted_at, is_late FROM task_submission_links WHERE task_id = t.id
  ) submissions ORDER BY submitted_at DESC, is_late DESC LIMIT 1
) submission ON true;
