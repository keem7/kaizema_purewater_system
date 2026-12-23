ALTER TABLE daily_expenses
  ADD COLUMN IF NOT EXISTS import_source_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_expenses_import_source_key
  ON daily_expenses(import_source_key)
  WHERE import_source_key IS NOT NULL;

ALTER TABLE record_imports
  ADD COLUMN IF NOT EXISTS import_type TEXT NOT NULL DEFAULT 'daily_records'
  CHECK (import_type IN ('daily_records', 'daily_expenses'));
