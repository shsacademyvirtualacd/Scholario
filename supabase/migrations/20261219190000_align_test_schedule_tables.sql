-- ============================================================================
-- Migration: 20261219190000_align_test_schedule_tables.sql
-- Purpose: Fixes "column test_schedule_entries.test_date does not exist" and
--          safely aligns public.test_schedule_entries, public.test_schedule_imports,
--          and public.test_schedule_settings with the FBISE Test Schedule app.
--
-- SAFETY GUARANTEES:
--   - Strictly additive & idempotent (CREATE TABLE IF NOT EXISTS,
--     ALTER TABLE ... ADD COLUMN IF NOT EXISTS).
--   - ZERO DROP TABLE, ZERO TRUNCATE, ZERO DELETE FROM, ZERO destructive changes.
--   - Preserves all existing rows and backfills test_date safely if a legacy date
--     column (scheduled_date / exam_date / session_date / date / test_day) exists.
--   - Zero JOINs in RLS policies; uses ::text comparisons so uuid or text ID
--     columns on older live tables never fail with operator mismatch errors.
--   - Students NEVER see test_schedule_imports (raw spreadsheet uploads).
--   - Safe to re-run repeatedly; ends with NOTIFY pgrst, 'reload schema'.
-- ============================================================================

-- 1. Role helper (idempotent; ONLY profiles.id / profiles.role)
CREATE OR REPLACE FUNCTION public.my_profile_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lower(coalesce(role, ''))
  FROM public.profiles
  WHERE id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.my_profile_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_profile_role() TO authenticated, anon;

-- ----------------------------------------------------------------------------
-- 2. public.test_schedule_imports — ADMIN ONLY (uploaded spreadsheet metadata)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.test_schedule_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name text NOT NULL DEFAULT 'schedule.xlsx',
  criteria_file_name text,
  criteria_notes text,
  default_grade text,
  default_stream text,
  total_rows integer NOT NULL DEFAULT 0,
  imported_rows integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft',
  uploaded_by uuid,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.test_schedule_imports
  ADD COLUMN IF NOT EXISTS file_name text,
  ADD COLUMN IF NOT EXISTS criteria_file_name text,
  ADD COLUMN IF NOT EXISTS criteria_notes text,
  ADD COLUMN IF NOT EXISTS default_grade text,
  ADD COLUMN IF NOT EXISTS default_stream text,
  ADD COLUMN IF NOT EXISTS total_rows integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS imported_rows integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS uploaded_by uuid,
  ADD COLUMN IF NOT EXISTS published_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_test_schedule_imports_created_at
  ON public.test_schedule_imports (created_at DESC);

ALTER TABLE public.test_schedule_imports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_schedule_imports: admin all" ON public.test_schedule_imports;
CREATE POLICY "test_schedule_imports: admin all"
  ON public.test_schedule_imports
  FOR ALL
  USING (public.my_profile_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.my_profile_role() IN ('admin', 'super_admin'));

-- ----------------------------------------------------------------------------
-- 3. public.test_schedule_settings — Teacher Add Test window & Sunday override
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.test_schedule_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  window_days_before integer NOT NULL DEFAULT 7,
  allow_sunday_override boolean NOT NULL DEFAULT true,
  session_start_date text NOT NULL DEFAULT '2026-12-28',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.test_schedule_settings
  ADD COLUMN IF NOT EXISTS window_days_before integer NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS allow_sunday_override boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS session_start_date text NOT NULL DEFAULT '2026-12-28',
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

INSERT INTO public.test_schedule_settings (window_days_before, allow_sunday_override, session_start_date)
SELECT 7, true, '2026-12-28'
WHERE NOT EXISTS (SELECT 1 FROM public.test_schedule_settings);

ALTER TABLE public.test_schedule_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_schedule_settings: authenticated select" ON public.test_schedule_settings;
DROP POLICY IF EXISTS "test_schedule_settings: admin write" ON public.test_schedule_settings;

CREATE POLICY "test_schedule_settings: authenticated select"
  ON public.test_schedule_settings
  FOR SELECT
  USING (auth.uid() IS NOT NULL);

CREATE POLICY "test_schedule_settings: admin write"
  ON public.test_schedule_settings
  FOR ALL
  USING (public.my_profile_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.my_profile_role() IN ('admin', 'super_admin'));

-- ----------------------------------------------------------------------------
-- 4. public.test_schedule_entries — structured schedule rows (no raw sheets)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.test_schedule_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid,
  board_id text NOT NULL DEFAULT 'fbise',
  grade text NOT NULL DEFAULT '9',
  stream text NOT NULL DEFAULT '',
  phase text NOT NULL DEFAULT 'custom',
  phase_label text NOT NULL DEFAULT 'Scheduled Test',
  subject text NOT NULL DEFAULT '',
  test_date date,
  start_time time,
  end_time time,
  duration_minutes integer,
  total_marks integer,
  syllabus text,
  instructions text,
  teacher_id uuid,
  teacher_user_id uuid,
  teacher_name text,
  setup_status text NOT NULL DEFAULT 'pending_setup',
  linked_test_id text,
  test_url text,
  material_url text,
  result_summary text,
  status text NOT NULL DEFAULT 'draft',
  source_row_number integer,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Add every expected column safely if the live table already existed with an older schema
ALTER TABLE public.test_schedule_entries
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS board_id text NOT NULL DEFAULT 'fbise',
  ADD COLUMN IF NOT EXISTS grade text NOT NULL DEFAULT '9',
  ADD COLUMN IF NOT EXISTS stream text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS phase text NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS phase_label text NOT NULL DEFAULT 'Scheduled Test',
  ADD COLUMN IF NOT EXISTS subject text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS test_date date,
  ADD COLUMN IF NOT EXISTS start_time time,
  ADD COLUMN IF NOT EXISTS end_time time,
  ADD COLUMN IF NOT EXISTS duration_minutes integer,
  ADD COLUMN IF NOT EXISTS total_marks integer,
  ADD COLUMN IF NOT EXISTS syllabus text,
  ADD COLUMN IF NOT EXISTS instructions text,
  ADD COLUMN IF NOT EXISTS teacher_id uuid,
  ADD COLUMN IF NOT EXISTS teacher_user_id uuid,
  ADD COLUMN IF NOT EXISTS teacher_name text,
  ADD COLUMN IF NOT EXISTS setup_status text NOT NULL DEFAULT 'pending_setup',
  ADD COLUMN IF NOT EXISTS linked_test_id text,
  ADD COLUMN IF NOT EXISTS test_url text,
  ADD COLUMN IF NOT EXISTS material_url text,
  ADD COLUMN IF NOT EXISTS result_summary text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS source_row_number integer,
  ADD COLUMN IF NOT EXISTS created_by uuid,
  ADD COLUMN IF NOT EXISTS updated_by uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Safely backfill test_date from any legacy date column on existing live rows
DO $$
DECLARE
  v_col text;
  v_candidates text[] := ARRAY['scheduled_date', 'exam_date', 'session_date', 'date', 'test_day'];
BEGIN
  FOREACH v_col IN ARRAY v_candidates LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'test_schedule_entries'
        AND column_name = v_col
    ) THEN
      EXECUTE format(
        $sql$
          UPDATE public.test_schedule_entries
          SET test_date = CASE
            WHEN %I::text ~ '^\d{4}-\d{2}-\d{2}' THEN left(%I::text, 10)::date
            ELSE NULL
          END
          WHERE test_date IS NULL
            AND %I IS NOT NULL
        $sql$,
        v_col, v_col, v_col
      );
    END IF;
  END LOOP;
END $$;

-- Helpful indexes (now guaranteed that test_date & related columns exist)
CREATE INDEX IF NOT EXISTS idx_test_schedule_entries_board_grade_stream_date
  ON public.test_schedule_entries (board_id, grade, stream, test_date);
CREATE INDEX IF NOT EXISTS idx_test_schedule_entries_teacher_user_id
  ON public.test_schedule_entries (teacher_user_id);
CREATE INDEX IF NOT EXISTS idx_test_schedule_entries_teacher_id
  ON public.test_schedule_entries (teacher_id);
CREATE INDEX IF NOT EXISTS idx_test_schedule_entries_status_date
  ON public.test_schedule_entries (status, test_date);
CREATE INDEX IF NOT EXISTS idx_test_schedule_entries_phase
  ON public.test_schedule_entries (phase);
CREATE INDEX IF NOT EXISTS idx_test_schedule_entries_batch_id
  ON public.test_schedule_entries (batch_id);

-- Zero-JOIN RLS policies (using ::text so uuid/text columns on older tables both work)
ALTER TABLE public.test_schedule_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_schedule_entries: admin all" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select assigned" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher update assigned" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: student select published" ON public.test_schedule_entries;

CREATE POLICY "test_schedule_entries: admin all"
  ON public.test_schedule_entries
  FOR ALL
  USING (public.my_profile_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.my_profile_role() IN ('admin', 'super_admin'));

CREATE POLICY "test_schedule_entries: teacher select assigned"
  ON public.test_schedule_entries
  FOR SELECT
  USING (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id::text = auth.uid()::text
      OR teacher_id::text = auth.uid()::text
      OR created_by::text = auth.uid()::text
      OR updated_by::text = auth.uid()::text
    )
  );

CREATE POLICY "test_schedule_entries: teacher update assigned"
  ON public.test_schedule_entries
  FOR UPDATE
  USING (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id::text = auth.uid()::text
      OR teacher_id::text = auth.uid()::text
      OR created_by::text = auth.uid()::text
      OR updated_by::text = auth.uid()::text
    )
  )
  WITH CHECK (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id::text = auth.uid()::text
      OR teacher_id::text = auth.uid()::text
      OR created_by::text = auth.uid()::text
      OR updated_by::text = auth.uid()::text
    )
  );

CREATE POLICY "test_schedule_entries: student select published"
  ON public.test_schedule_entries
  FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND status IN ('published', 'live', 'closed')
  );

NOTIFY pgrst, 'reload schema';
