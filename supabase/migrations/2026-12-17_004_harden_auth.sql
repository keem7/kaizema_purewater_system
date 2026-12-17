-- Production auth hardening for the existing users table.
-- Existing plaintext values are cleared only after the application migration
-- has written bcrypt hashes (run the app startup migration first).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_username_not_blank'
      AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_username_not_blank
      CHECK (BTRIM(username) <> '');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_role_allowed'
      AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_role_allowed
      CHECK (role IN ('employee', 'admin'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique_lower
  ON users (LOWER(BTRIM(username)));

CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);
