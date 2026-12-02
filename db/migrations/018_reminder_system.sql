ALTER TABLE project_notifications
  DROP CONSTRAINT project_notifications_event_type_check;

ALTER TABLE project_notifications
  ADD CONSTRAINT project_notifications_event_type_check CHECK (event_type IN (
    'task_assigned','task_updated','task_completed','deadline_soon','deadline_today','overdue',
    'submission','late_submission','new_letter',
    'milestone_deadline_soon','milestone_deadline_today','milestone_overdue',
    'milestone_completed','milestone_schedule_changed'
  ));

ALTER TABLE project_notifications
  ADD COLUMN related_milestone_id uuid;

ALTER TABLE project_notifications
  ADD CONSTRAINT project_notifications_related_milestone_fkey
  FOREIGN KEY (project_id, related_milestone_id)
  REFERENCES project_milestones(project_id, id)
  ON DELETE SET NULL (related_milestone_id);

CREATE INDEX project_notifications_milestone_idx
  ON project_notifications(project_id, related_milestone_id)
  WHERE related_milestone_id IS NOT NULL;

CREATE TABLE user_reminder_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reminders_enabled boolean NOT NULL DEFAULT true,
  time_zone text NOT NULL DEFAULT 'Asia/Seoul'
    CHECK (char_length(time_zone) BETWEEN 1 AND 100),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION notify_task_completed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO project_notifications(
      project_id,recipient_user_id,event_type,event_key,title,body,related_task_id
    )
    SELECT NEW.project_id,pm.user_id,'task_completed',
      'task-completed:'||NEW.id::text||':'||extract(epoch FROM COALESCE(NEW.updated_at,now()))::text,
      '업무가 완료됐어요',NEW.title,NEW.id
    FROM project_members pm
    WHERE pm.project_id=NEW.project_id
      AND (pm.role IN ('owner','admin') OR pm.user_id=NEW.assignee_id)
    ON CONFLICT(project_id,recipient_user_id,event_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_notify_completed
  AFTER UPDATE OF status ON tasks
  FOR EACH ROW EXECUTE FUNCTION notify_task_completed();

CREATE OR REPLACE FUNCTION create_kakao_notification_candidate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  candidate_category text;
  preference_enabled boolean;
  candidate_status text;
  candidate_reason text;
BEGIN
  BEGIN
    candidate_category := CASE NEW.event_type
      WHEN 'task_assigned' THEN 'assignment'
      WHEN 'deadline_soon' THEN 'deadline'
      WHEN 'deadline_today' THEN 'deadline'
      WHEN 'overdue' THEN 'deadline'
      WHEN 'milestone_deadline_soon' THEN 'deadline'
      WHEN 'milestone_deadline_today' THEN 'deadline'
      WHEN 'milestone_overdue' THEN 'deadline'
      WHEN 'milestone_completed' THEN 'project'
      WHEN 'milestone_schedule_changed' THEN 'project'
      WHEN 'new_letter' THEN 'letter'
      ELSE NULL
    END;
    IF candidate_category IS NULL THEN RETURN NEW; END IF;

    SELECT notifications_enabled AND CASE candidate_category
      WHEN 'assignment' THEN assignment_enabled
      WHEN 'deadline' THEN deadline_enabled
      WHEN 'project' THEN project_enabled
      WHEN 'letter' THEN letter_enabled
    END
    INTO preference_enabled
    FROM kakao_notification_preferences WHERE user_id=NEW.recipient_user_id;
    IF NOT coalesce(preference_enabled,false) THEN RETURN NEW; END IF;

    IF NOT EXISTS(
      SELECT 1 FROM user_identities
      WHERE user_id=NEW.recipient_user_id AND provider='kakao'
    ) THEN
      candidate_status := 'blocked';
      candidate_reason := 'account_not_linked';
    ELSIF NOT EXISTS(
      SELECT 1 FROM kakao_message_credentials
      WHERE user_id=NEW.recipient_user_id AND revoked_at IS NULL
        AND consent_granted_at IS NOT NULL AND 'talk_message'=ANY(granted_scopes)
    ) THEN
      candidate_status := 'blocked';
      candidate_reason := 'message_consent_required';
    ELSIF NOT EXISTS(
      SELECT 1 FROM kakao_message_credentials
      WHERE user_id=NEW.recipient_user_id AND revoked_at IS NULL
        AND refresh_token_encrypted IS NOT NULL AND refresh_expires_at>now()
    ) THEN
      candidate_status := 'blocked';
      candidate_reason := 'token_refresh_required';
    ELSE
      candidate_status := 'candidate';
      candidate_reason := NULL;
    END IF;

    INSERT INTO kakao_notification_outbox(
      notification_id,project_id,user_id,category,status,reason_code
    ) VALUES(
      NEW.id,NEW.project_id,NEW.recipient_user_id,candidate_category,candidate_status,candidate_reason
    ) ON CONFLICT(notification_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    -- Kakao candidate creation is best-effort and must not roll back the internal notification.
    RETURN NEW;
  END;
  RETURN NEW;
END;
$$;
