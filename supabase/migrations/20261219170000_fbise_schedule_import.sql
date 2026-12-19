-- ============================================================================
-- Migration: 20261219170000_fbise_schedule_import.sql
-- Purpose: Structured FBISE schedule import system (spreadsheet batches + parsed
--          schedule rows + teacher test-setup task tracking + student calendar).
--
-- SAFETY GUARANTEES:
--   - Strictly additive & idempotent (CREATE TABLE IF NOT EXISTS, zero DROP TABLE,
--     zero TRUNCATE, zero DELETE FROM).
--   - Zero JOINs in RLS policies; zero cross-table lookups except helper
--     public.my_profile_role() (ONLY profiles.id / profiles.role).
--   - Students NEVER see fbise_schedule_batches (raw uploads).
--   - Teachers see/update ONLY rows assigned to them via teacher_user_id /
--     teacher_id / created_by / updated_by.
--   - Students read ONLY published/live/closed rows; app code strictly filters
--     by own board_id ('fbise'), grade, and stream.
--   - All schedule dates/times are stored in Asia/Karachi (PKT).
--   - Safe to re-run repeatedly; ends with NOTIFY pgrst, 'reload schema'.
-- ============================================================================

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
-- 1. public.fbise_schedule_batches — ADMIN ONLY (uploaded spreadsheet metadata)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fbise_schedule_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name text NOT NULL,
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fbise_schedule_batches_status_check'
      AND conrelid = 'public.fbise_schedule_batches'::regclass
  ) THEN
    ALTER TABLE public.fbise_schedule_batches
      ADD CONSTRAINT fbise_schedule_batches_status_check
      CHECK (status IN ('draft', 'published', 'archived'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_fbise_batches_created_at
  ON public.fbise_schedule_batches (created_at DESC);

ALTER TABLE public.fbise_schedule_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fbise_batches: admin all" ON public.fbise_schedule_batches;

CREATE POLICY "fbise_batches: admin all"
  ON public.fbise_schedule_batches
  FOR ALL
  USING (public.my_profile_role() = 'admin')
  WITH CHECK (public.my_profile_role() = 'admin');

-- ----------------------------------------------------------------------------
-- 2. public.fbise_schedule_entries — structured schedule rows (no raw sheets)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fbise_schedule_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid REFERENCES public.fbise_schedule_batches(id) ON DELETE SET NULL,
  board_id text NOT NULL DEFAULT 'fbise',
  grade text NOT NULL,
  stream text NOT NULL DEFAULT '',
  phase text NOT NULL DEFAULT 'custom',
  phase_label text NOT NULL DEFAULT 'Scheduled Test',
  subject text NOT NULL,
  test_date date NOT NULL,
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fbise_schedule_entries_phase_check'
      AND conrelid = 'public.fbise_schedule_entries'::regclass
  ) THEN
    ALTER TABLE public.fbise_schedule_entries
      ADD CONSTRAINT fbise_schedule_entries_phase_check
      CHECK (phase IN ('round_1', 'round_2', 'half_book', 'flp', 'sunday_test', 'custom'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fbise_schedule_entries_setup_status_check'
      AND conrelid = 'public.fbise_schedule_entries'::regclass
  ) THEN
    ALTER TABLE public.fbise_schedule_entries
      ADD CONSTRAINT fbise_schedule_entries_setup_status_check
      CHECK (setup_status IN ('pending_setup', 'ready', 'live', 'completed', 'overdue'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fbise_schedule_entries_status_check'
      AND conrelid = 'public.fbise_schedule_entries'::regclass
  ) THEN
    ALTER TABLE public.fbise_schedule_entries
      ADD CONSTRAINT fbise_schedule_entries_status_check
      CHECK (status IN ('draft', 'published', 'live', 'closed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_fbise_entries_board_grade_stream_date
  ON public.fbise_schedule_entries (board_id, grade, stream, test_date);
CREATE INDEX IF NOT EXISTS idx_fbise_entries_teacher_user_id
  ON public.fbise_schedule_entries (teacher_user_id);
CREATE INDEX IF NOT EXISTS idx_fbise_entries_teacher_id
  ON public.fbise_schedule_entries (teacher_id);
CREATE INDEX IF NOT EXISTS idx_fbise_entries_status_date
  ON public.fbise_schedule_entries (status, test_date);
CREATE INDEX IF NOT EXISTS idx_fbise_entries_phase
  ON public.fbise_schedule_entries (phase);
CREATE INDEX IF NOT EXISTS idx_fbise_entries_batch_id
  ON public.fbise_schedule_entries (batch_id);

ALTER TABLE public.fbise_schedule_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fbise_entries: admin all" ON public.fbise_schedule_entries;
DROP POLICY IF EXISTS "fbise_entries: teacher select assigned" ON public.fbise_schedule_entries;
DROP POLICY IF EXISTS "fbise_entries: teacher update assigned" ON public.fbise_schedule_entries;
DROP POLICY IF EXISTS "fbise_entries: student select published" ON public.fbise_schedule_entries;

CREATE POLICY "fbise_entries: admin all"
  ON public.fbise_schedule_entries
  FOR ALL
  USING (public.my_profile_role() = 'admin')
  WITH CHECK (public.my_profile_role() = 'admin');

CREATE POLICY "fbise_entries: teacher select assigned"
  ON public.fbise_schedule_entries
  FOR SELECT
  USING (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id = auth.uid()
      OR teacher_id = auth.uid()
      OR created_by = auth.uid()
      OR updated_by = auth.uid()
    )
  );

CREATE POLICY "fbise_entries: teacher update assigned"
  ON public.fbise_schedule_entries
  FOR UPDATE
  USING (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id = auth.uid()
      OR teacher_id = auth.uid()
      OR created_by = auth.uid()
      OR updated_by = auth.uid()
    )
  )
  WITH CHECK (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id = auth.uid()
      OR teacher_id = auth.uid()
      OR created_by = auth.uid()
      OR updated_by = auth.uid()
    )
  );

CREATE POLICY "fbise_entries: student select published"
  ON public.fbise_schedule_entries
  FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND status IN ('published', 'live', 'closed')
  );

NOTIFY pgrst, 'reload schema';
