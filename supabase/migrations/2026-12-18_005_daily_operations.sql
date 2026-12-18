CREATE TABLE IF NOT EXISTS distribution_trips (
  id BIGSERIAL PRIMARY KEY,
  work_date DATE NOT NULL,
  trip_number INTEGER NOT NULL CHECK (trip_number > 0),
  vehicle_registration TEXT NOT NULL CHECK (BTRIM(vehicle_registration) <> ''),
  driver_name TEXT NOT NULL CHECK (BTRIM(driver_name) <> ''),
  destination TEXT NOT NULL CHECK (BTRIM(destination) <> ''),
  departure_time TIMESTAMPTZ,
  return_time TIMESTAMPTZ,
  bundles_loaded INTEGER NOT NULL DEFAULT 0 CHECK (bundles_loaded >= 0),
  bundles_sold INTEGER NOT NULL DEFAULT 0 CHECK (bundles_sold >= 0),
  bundles_returned INTEGER NOT NULL DEFAULT 0 CHECK (bundles_returned >= 0),
  selling_price NUMERIC(10,2) NOT NULL CHECK (selling_price >= 0),
  revenue NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (revenue >= 0),
  amount_collected NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (amount_collected >= 0),
  outstanding_balance NUMERIC(10,2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (work_date, trip_number)
);

CREATE INDEX IF NOT EXISTS idx_distribution_trips_date ON distribution_trips(work_date);

CREATE TABLE IF NOT EXISTS daily_expenses (
  id BIGSERIAL PRIMARY KEY,
  work_date DATE NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  amount NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
  responsible_person TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_daily_expenses_date ON daily_expenses(work_date);
CREATE INDEX IF NOT EXISTS idx_daily_expenses_category ON daily_expenses(category);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_name TEXT NOT NULL CHECK (BTRIM(employee_name) <> ''),
  position TEXT NOT NULL CHECK (position IN ('Operator', 'Manager', 'Driver', 'Apprentice')),
  work_date DATE NOT NULL,
  clock_in_at TIMESTAMPTZ NOT NULL,
  clock_out_at TIMESTAMPTZ,
  working_minutes INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (clock_out_at IS NULL OR clock_out_at >= clock_in_at)
);

CREATE INDEX IF NOT EXISTS idx_attendance_sessions_employee_date
  ON attendance_sessions(employee_name, work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_open
  ON attendance_sessions(employee_name, work_date)
  WHERE clock_out_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_sessions_one_open
  ON attendance_sessions(LOWER(BTRIM(employee_name)), work_date)
  WHERE clock_out_at IS NULL;

CREATE TABLE IF NOT EXISTS attendance_events (
  id BIGSERIAL PRIMARY KEY,
  session_id UUID REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  position TEXT NOT NULL,
  work_date DATE NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('clock_in', 'clock_out')),
  event_at TIMESTAMPTZ NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE distribution_trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_events ENABLE ROW LEVEL SECURITY;
