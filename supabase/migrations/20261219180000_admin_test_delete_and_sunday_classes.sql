-- ============================================================================
-- Migration: 20261219180000_admin_test_delete_and_sunday_classes.sql
-- Purpose: Additive, idempotent migration ensuring:
--   1) public.tests DELETE RLS policy allows admin/super_admin (any test) and
--      teachers (own created_by/teacher_id if those columns exist on live tests).
--   2) public.test_submissions DELETE RLS policy allows admin/super_admin.
--   3) public.class_slots.day_of_week allows Sunday (0..7; Scholario uses 0=Mon..6=Sun).
--
-- SAFETY GUARANTEES:
--   - Strictly additive & idempotent (NO DROP TABLE, NO TRUNCATE, NO DELETE FROM).
--   - Zero JOINs in RLS policies; uses ONLY own-table columns + auth.uid() +
--     public.my_profile_role().
--   - Safe to re-run repeatedly; ends with NOTIFY pgrst, 'reload schema'.
-- ============================================================================

-- 1. Role helper (re-declared idempotently; ONLY profiles.id / profiles.role)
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

-- 2. public.tests DELETE policy (admin/super_admin all; teacher own if columns exist)
ALTER TABLE public.tests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tests: admin delete" ON public.tests;
DROP POLICY IF EXISTS "tests: teacher delete own" ON public.tests;

CREATE POLICY "tests: admin delete"
  ON public.tests
  FOR DELETE
  USING (public.my_profile_role() IN ('admin', 'super_admin'));

DO $$
DECLARE
  v_has_created_by boolean;
  v_has_teacher_id boolean;
  v_cond text := '';
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tests' AND column_name = 'created_by'
  ) INTO v_has_created_by;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tests' AND column_name = 'teacher_id'
  ) INTO v_has_teacher_id;

  IF v_has_created_by THEN
    v_cond := 'created_by::text = auth.uid()::text';
  END IF;

  IF v_has_teacher_id THEN
    IF v_cond <> '' THEN
      v_cond := v_cond || ' OR ';
    END IF;
    v_cond := v_cond || 'teacher_id::text = auth.uid()::text';
  END IF;

  IF v_cond <> '' THEN
    EXECUTE format(
      'CREATE POLICY "tests: teacher delete own" ON public.tests FOR DELETE USING (public.my_profile_role() = ''teacher'' AND (%s))',
      v_cond
    );
  END IF;
END $$;

-- 3. public.test_submissions DELETE policy (admin/super_admin only; teacher/student blocked)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'test_submissions'
  ) THEN
    ALTER TABLE public.test_submissions ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "test_submissions: admin delete" ON public.test_submissions;
    CREATE POLICY "test_submissions: admin delete"
      ON public.test_submissions
      FOR DELETE
      USING (public.my_profile_role() IN ('admin', 'super_admin'));
  END IF;
END $$;

-- 4. public.class_slots.day_of_week — allow Sunday (0=Mon..6=Sun, plus 7 defensively)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conrelid = 'public.class_slots'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%day_of_week%'
  LOOP
    -- Remove any restrictive constraint that blocks 6 or 7 (Sunday)
    IF r.def ~* '(\b5\b|<\s*6|BETWEEN\s+0\s+AND\s+5|BETWEEN\s+1\s+AND\s+6)' THEN
      EXECUTE format('ALTER TABLE public.class_slots DROP CONSTRAINT IF EXISTS %I', r.conname);
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.class_slots'::regclass
      AND conname = 'class_slots_day_of_week_allow_sunday_check'
  ) THEN
    ALTER TABLE public.class_slots
      ADD CONSTRAINT class_slots_day_of_week_allow_sunday_check
      CHECK (day_of_week BETWEEN 0 AND 7);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
