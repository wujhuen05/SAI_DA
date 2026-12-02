CREATE TABLE kakao_notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notifications_enabled boolean NOT NULL DEFAULT false,
  assignment_enabled boolean NOT NULL DEFAULT false,
  deadline_enabled boolean NOT NULL DEFAULT false,
  project_enabled boolean NOT NULL DEFAULT false,
  letter_enabled boolean NOT NULL DEFAULT false,
  quiet_hours_enabled boolean NOT NULL DEFAULT false,
  quiet_start time NOT NULL DEFAULT '22:00',
  quiet_end time NOT NULL DEFAULT '08:00',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kakao_message_credentials (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token_encrypted text,
  refresh_token_encrypted text,
  access_expires_at timestamptz,
  refresh_expires_at timestamptz,
  granted_scopes text[] NOT NULL DEFAULT '{}',
  consent_granted_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kakao_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL UNIQUE REFERENCES project_notifications(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  user_id uuid NOT NULL,
  category text NOT NULL CHECK (category IN ('assignment','deadline','project','letter')),
  status text NOT NULL CHECK (status IN ('candidate','blocked','cancelled','sending','sent','failed')),
  reason_code text CHECK (reason_code IN (
    'account_not_linked','message_consent_required','token_refresh_required','preference_disabled'
  )),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_code text,
  next_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  FOREIGN KEY (project_id, user_id) REFERENCES project_members(project_id, user_id) ON DELETE CASCADE
);

CREATE INDEX kakao_notification_outbox_ready_idx
  ON kakao_notification_outbox(status, created_at)
  WHERE status = 'candidate';
CREATE INDEX kakao_notification_outbox_user_idx
  ON kakao_notification_outbox(user_id, created_at DESC);

CREATE FUNCTION create_kakao_notification_candidate() RETURNS trigger LANGUAGE plpgsql AS $$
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
      WHEN 'overdue' THEN 'deadline'
      WHEN 'milestone_deadline_soon' THEN 'deadline'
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

CREATE TRIGGER project_notifications_kakao_candidate
  AFTER INSERT ON project_notifications
  FOR EACH ROW EXECUTE FUNCTION create_kakao_notification_candidate();
