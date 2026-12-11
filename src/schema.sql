CREATE EXTENSION IF NOT EXISTS vector;
DROP TABLE IF EXISTS audit_log, handoff_cases, pending_actions, appointments, slots, messages, patient_preferences, sessions, patients, doctors CASCADE;

CREATE TABLE doctors  (id serial PRIMARY KEY, name text NOT NULL, specialty text NOT NULL);
CREATE TABLE patients (id serial PRIMARY KEY, name text NOT NULL, preferences_forgot_at timestamptz);
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  patient_id int NOT NULL REFERENCES patients(id),
  summary text,
  summarized_through int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE patient_preferences (
  id serial PRIMARY KEY,
  patient_id int NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('appointment_time', 'doctor', 'communication')),
  value text NOT NULL,
  embedding vector(384) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (patient_id, category)
);
CREATE TABLE messages (
  id serial PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_session_id_idx ON messages (session_id, id);
CREATE TABLE slots (
  id serial PRIMARY KEY,
  doctor_id int NOT NULL REFERENCES doctors(id),
  starts_at timestamptz NOT NULL,
  booked boolean NOT NULL DEFAULT false
);
CREATE TABLE appointments (
  id serial PRIMARY KEY,
  patient_id int NOT NULL REFERENCES patients(id),
  slot_id int NOT NULL REFERENCES slots(id),
  status text NOT NULL DEFAULT 'booked',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX appointments_booked_slot_key ON appointments (slot_id) WHERE status = 'booked';
CREATE TABLE pending_actions (
  id serial PRIMARY KEY,
  patient_id int NOT NULL REFERENCES patients(id),
  tool_name text NOT NULL,
  args jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_log (
  id serial PRIMARY KEY,
  patient_id int NOT NULL,
  session_id text,
  action_id int,
  tool_name text NOT NULL,
  event text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE handoff_cases (
  id serial PRIMARY KEY,
  patient_id int NOT NULL REFERENCES patients(id),
  summary text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO doctors (name, specialty) VALUES
  ('Dr. Khan', 'dermatology'), ('Dr. Ayesha', 'dermatology'), ('Dr. Raza', 'general');
INSERT INTO patients (name) VALUES ('Test Patient');

INSERT INTO slots (doctor_id, starts_at)
SELECT d.id, ((current_date + g) + t) AT TIME ZONE 'Asia/Karachi'
FROM doctors d, generate_series(1, 7) g, unnest(array['10:00','11:30','18:00']::time[]) t;
