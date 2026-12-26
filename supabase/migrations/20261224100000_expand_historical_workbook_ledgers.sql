ALTER TABLE record_imports
  DROP CONSTRAINT IF EXISTS record_imports_import_type_check;

ALTER TABLE record_imports
  ADD CONSTRAINT record_imports_import_type_check
  CHECK (import_type IN (
    'daily_records',
    'daily_expenses',
    'stock',
    'production',
    'sales',
    'trip_system'
  ));

CREATE TABLE IF NOT EXISTS historical_stock_entries (
  id BIGSERIAL PRIMARY KEY,
  work_date DATE NOT NULL,
  entry_data JSONB NOT NULL CHECK (jsonb_typeof(entry_data) = 'object'),
  import_source_key TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS historical_production_entries (
  id BIGSERIAL PRIMARY KEY,
  work_date DATE NOT NULL,
  entry_data JSONB NOT NULL CHECK (jsonb_typeof(entry_data) = 'object'),
  import_source_key TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS historical_sales_entries (
  id BIGSERIAL PRIMARY KEY,
  work_date DATE NOT NULL,
  entry_data JSONB NOT NULL CHECK (jsonb_typeof(entry_data) = 'object'),
  import_source_key TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS historical_trip_entries (
  id BIGSERIAL PRIMARY KEY,
  work_date DATE NOT NULL,
  entry_data JSONB NOT NULL CHECK (jsonb_typeof(entry_data) = 'object'),
  import_source_key TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_historical_stock_entries_date
  ON historical_stock_entries(work_date);
CREATE INDEX IF NOT EXISTS idx_historical_production_entries_date
  ON historical_production_entries(work_date);
CREATE INDEX IF NOT EXISTS idx_historical_sales_entries_date
  ON historical_sales_entries(work_date);
CREATE INDEX IF NOT EXISTS idx_historical_trip_entries_date
  ON historical_trip_entries(work_date);

ALTER TABLE historical_stock_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE historical_production_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE historical_sales_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE historical_trip_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  historical_stock_entries,
  historical_production_entries,
  historical_sales_entries,
  historical_trip_entries
FROM anon, authenticated;

GRANT ALL ON TABLE
  historical_stock_entries,
  historical_production_entries,
  historical_sales_entries,
  historical_trip_entries
TO service_role;

REVOKE ALL ON SEQUENCE
  historical_stock_entries_id_seq,
  historical_production_entries_id_seq,
  historical_sales_entries_id_seq,
  historical_trip_entries_id_seq
FROM anon, authenticated;

GRANT USAGE, SELECT ON SEQUENCE
  historical_stock_entries_id_seq,
  historical_production_entries_id_seq,
  historical_sales_entries_id_seq,
  historical_trip_entries_id_seq
TO service_role;
