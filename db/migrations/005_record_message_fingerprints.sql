CREATE TABLE project_message_fingerprints (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  first_message_id bigint NOT NULL REFERENCES collaboration_messages(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project_id, fingerprint)
);

INSERT INTO project_message_fingerprints(project_id,fingerprint,first_message_id)
SELECT DISTINCT ON (r.project_id,m.fingerprint) r.project_id,m.fingerprint,m.id
FROM collaboration_messages m
JOIN collaboration_records r ON r.id=m.record_id
ORDER BY r.project_id,m.fingerprint,m.id;

UPDATE collaboration_messages m SET is_duplicate=true,duplicate_of_message_id=registry.first_message_id
FROM collaboration_records r
JOIN project_message_fingerprints registry ON registry.project_id=r.project_id
WHERE m.record_id=r.id AND m.fingerprint=registry.fingerprint AND m.id<>registry.first_message_id;
