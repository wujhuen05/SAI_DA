CREATE TABLE private_letters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  anonymous boolean NOT NULL DEFAULT true,
  request_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  FOREIGN KEY (project_id, sender_user_id) REFERENCES project_members(project_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, recipient_user_id) REFERENCES project_members(project_id, user_id) ON DELETE CASCADE,
  UNIQUE (project_id, sender_user_id, request_key, recipient_user_id)
);

CREATE INDEX private_letters_inbox_idx ON private_letters(project_id, recipient_user_id, created_at DESC);
CREATE INDEX private_letters_sender_idx ON private_letters(project_id, sender_user_id, created_at DESC);
