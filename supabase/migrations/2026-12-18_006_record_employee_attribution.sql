ALTER TABLE records
  ADD COLUMN IF NOT EXISTS recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_records_recorded_by_date
  ON records(recorded_by, date);
