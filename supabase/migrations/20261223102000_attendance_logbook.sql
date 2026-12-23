CREATE TABLE IF NOT EXISTS attendance_logbook (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_name TEXT NOT NULL CHECK (BTRIM(employee_name) <> ''),
  employee_key TEXT NOT NULL CHECK (employee_key <> ''),
  position TEXT NOT NULL CHECK (position IN ('Operator', 'Manager', 'Driver', 'Apprentice')),
  work_date DATE NOT NULL,
  clock_in_time TIME NOT NULL,
  clock_out_time TIME NOT NULL,
  attendance_status TEXT NOT NULL DEFAULT 'present' CHECK (attendance_status = 'present'),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (clock_out_time >= clock_in_time),
  UNIQUE (work_date, employee_key)
);

CREATE INDEX IF NOT EXISTS idx_attendance_logbook_date
  ON attendance_logbook(work_date);

ALTER TABLE attendance_logbook ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS attendance_logbook_api_only ON attendance_logbook;
CREATE POLICY attendance_logbook_api_only ON attendance_logbook
  AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

ALTER TABLE records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS records_api_only ON records;
CREATE POLICY records_api_only ON records
  AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);
