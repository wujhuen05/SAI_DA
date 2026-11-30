CREATE TABLE project_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  recipient_user_id uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'task_assigned','task_updated','deadline_soon','overdue',
    'submission','late_submission','new_letter'
  )),
  event_key text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 500),
  related_task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  FOREIGN KEY (project_id, recipient_user_id)
    REFERENCES project_members(project_id, user_id) ON DELETE CASCADE,
  UNIQUE (project_id, recipient_user_id, event_key)
);

CREATE INDEX project_notifications_inbox_idx
  ON project_notifications(project_id, recipient_user_id, created_at DESC);
CREATE INDEX project_notifications_unread_idx
  ON project_notifications(project_id, recipient_user_id, created_at DESC)
  WHERE read_at IS NULL;

CREATE FUNCTION add_project_notification(
  p_project_id uuid, p_recipient_id uuid, p_event_type text,
  p_event_key text, p_title text, p_body text, p_task_id uuid DEFAULT NULL
) RETURNS void LANGUAGE sql AS $$
  INSERT INTO project_notifications(project_id,recipient_user_id,event_type,event_key,title,body,related_task_id)
  SELECT p_project_id,p_recipient_id,p_event_type,p_event_key,p_title,p_body,p_task_id
  WHERE EXISTS (
    SELECT 1 FROM project_members WHERE project_id=p_project_id AND user_id=p_recipient_id
  )
  ON CONFLICT (project_id,recipient_user_id,event_key) DO NOTHING;
$$;

CREATE FUNCTION notify_task_assignment_or_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  recipient record;
  event_stamp text;
  event_title text;
  event_body text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assignee_id IS NOT NULL THEN
      PERFORM add_project_notification(
        NEW.project_id, NEW.assignee_id, 'task_assigned', 'task-assigned:'||NEW.id::text,
        '새 업무가 배정되었습니다', NEW.title, NEW.id
      );
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.assignee_id IS DISTINCT FROM OLD.assignee_id OR NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    event_stamp := COALESCE(NEW.updated_at,now())::text;
    event_title := CASE WHEN NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
      THEN '업무 담당자가 변경되었습니다' ELSE '업무 마감일이 변경되었습니다' END;
    event_body := NEW.title;
    FOR recipient IN
      SELECT DISTINCT pm.user_id FROM project_members pm
      WHERE pm.project_id=NEW.project_id
        AND (pm.role IN ('owner','admin') OR pm.user_id=OLD.assignee_id OR pm.user_id=NEW.assignee_id)
    LOOP
      PERFORM add_project_notification(
        NEW.project_id,recipient.user_id,'task_updated',
        'task-updated:'||NEW.id::text||':'||event_stamp,
        event_title,event_body,NEW.id
      );
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tasks_notify_assignment_insert
  AFTER INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION notify_task_assignment_or_change();
CREATE TRIGGER tasks_notify_assignment_or_change
  AFTER UPDATE OF assignee_id,due_at ON tasks FOR EACH ROW EXECUTE FUNCTION notify_task_assignment_or_change();

CREATE FUNCTION notify_task_submission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  task_row record;
  recipient record;
  notification_type text;
  notification_title text;
  key_prefix text;
BEGIN
  SELECT id,project_id,assignee_id,title INTO task_row FROM tasks WHERE id=NEW.task_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  notification_type := CASE WHEN NEW.is_late THEN 'late_submission' ELSE 'submission' END;
  notification_title := CASE WHEN NEW.is_late THEN '지각 제출이 등록되었습니다' ELSE '업무 결과물이 제출되었습니다' END;
  key_prefix := TG_TABLE_NAME||':'||NEW.id::text;
  FOR recipient IN
    SELECT pm.user_id FROM project_members pm
    WHERE pm.project_id=task_row.project_id AND pm.user_id<>NEW.submitted_by
      AND (pm.role IN ('owner','admin') OR pm.user_id=task_row.assignee_id)
  LOOP
    PERFORM add_project_notification(
      task_row.project_id,recipient.user_id,notification_type,key_prefix,
      notification_title,task_row.title,task_row.id
    );
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER task_submissions_notify_insert
  AFTER INSERT ON task_submissions FOR EACH ROW EXECUTE FUNCTION notify_task_submission();
CREATE TRIGGER task_submission_links_notify_insert
  AFTER INSERT ON task_submission_links FOR EACH ROW EXECUTE FUNCTION notify_task_submission();

CREATE FUNCTION notify_private_letter_received() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM add_project_notification(
    NEW.project_id,NEW.recipient_user_id,'new_letter','private-letter:'||NEW.id::text,
    '새 마음의 편지가 도착했습니다','개인 도우미의 마음의 편지함에서 확인할 수 있습니다.',NULL
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER private_letters_notify_insert
  AFTER INSERT ON private_letters FOR EACH ROW EXECUTE FUNCTION notify_private_letter_received();
