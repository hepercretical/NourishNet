-- Plans 20 and 22. Depends on 005_connections.sql. Add private invitations and sharing choices.
BEGIN;

CREATE TABLE connection_invitations (
  code_digest text PRIMARY KEY CHECK (code_digest ~ '^[0-9a-f]{64}$'),
  account_id uuid NOT NULL REFERENCES accounts(id),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX connection_invitations_owner_idx ON connection_invitations(account_id) WHERE used_at IS NULL;
CREATE INDEX connections_account_high_idx ON connections(account_high);

ALTER TABLE connection_sharing DROP CONSTRAINT connection_sharing_progress_field_check;
ALTER TABLE connection_sharing ADD CONSTRAINT connection_sharing_progress_field_check
  CHECK (progress_field IN ('calories', 'protein', 'fat', 'carbohydrates', 'sodium', 'outcome', 'distance'));

COMMIT;
