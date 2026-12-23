ALTER TABLE users
  ADD COLUMN IF NOT EXISTS can_import_historical BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS record_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  original_filename TEXT NOT NULL CHECK (BTRIM(original_filename) <> ''),
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  imported_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  records_imported INTEGER NOT NULL DEFAULT 0 CHECK (records_imported >= 0),
  records_skipped INTEGER NOT NULL DEFAULT 0 CHECK (records_skipped >= 0),
  records_attention INTEGER NOT NULL DEFAULT 0 CHECK (records_attention >= 0),
  records_replaced INTEGER NOT NULL DEFAULT 0 CHECK (records_replaced >= 0),
  status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('processing', 'complete', 'partial', 'failed')),
  details JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_record_imports_imported_at
  ON record_imports(imported_at DESC);

ALTER TABLE record_imports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS record_imports_api_only ON record_imports;
CREATE POLICY record_imports_api_only ON record_imports
  AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);
