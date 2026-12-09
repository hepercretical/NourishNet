-- Plan-19B. Depends on 009_personal_tracking.sql. Existing versions keep their values.
BEGIN;

ALTER TABLE personal_goal_versions ADD COLUMN objective text
  CHECK (objective IN ('gain', 'lose', 'maintain', 'muscle-gain'));

COMMIT;
