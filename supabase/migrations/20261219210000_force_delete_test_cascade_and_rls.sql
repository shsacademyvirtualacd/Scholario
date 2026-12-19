-- Strictly additive & idempotent migration for atomic test force deletion:
-- 1) Ensures admin/super_admin DELETE RLS policies on tests and related tables.
-- 2) Upgrades any foreign keys referencing public.tests(id) on child tables to ON DELETE CASCADE.
-- 3) Creates public.admin_force_delete_test(p_test_id text) to delete submissions, answers,
--    grades, related rows, and the test itself in one single transaction.

-- 1) Admin DELETE RLS policies (zero-JOIN, safe if optional tables don't exist)
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'tests',
    'test_submissions',
    'test_answers',
    'test_grades',
    'test_submission_files'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = v_tbl
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
      EXECUTE format('DROP POLICY IF EXISTS "%s: admin delete" ON public.%I', v_tbl, v_tbl);
      EXECUTE format(
        'CREATE POLICY "%s: admin delete" ON public.%I FOR DELETE TO authenticated USING (public.my_profile_role() IN (''admin'', ''super_admin''))',
        v_tbl,
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- 2) Upgrade any non-cascading FKs referencing public.tests(id) to ON DELETE CASCADE
DO $$
DECLARE
  r record;
  v_def text;
  v_new_def text;
BEGIN
  FOR r IN
    SELECT
      c.conname,
      c.conrelid,
      c.confdeltype,
      ns.nspname AS schema_name,
      cl.relname AS table_name,
      pg_get_constraintdef(c.oid) AS condef
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = cl.relnamespace
    WHERE c.contype = 'f'
      AND c.confrelid = 'public.tests'::regclass
      AND ns.nspname = 'public'
      AND cl.relname IN ('test_submissions', 'test_answers', 'test_grades', 'test_submission_files')
      AND c.confdeltype <> 'c'
  LOOP
    v_def := r.condef;
    v_new_def := regexp_replace(v_def, '\s+ON\s+DELETE\s+(NO\s+ACTION|RESTRICT|SET\s+NULL|SET\s+DEFAULT)', '', 'i');
    v_new_def := v_new_def || ' ON DELETE CASCADE';
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS %I', r.schema_name, r.table_name, r.conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I %s', r.schema_name, r.table_name, r.conname, v_new_def);
  END LOOP;
END $$;

-- 3) Single-transaction RPC to delete submissions, answers, grades, and the test together
CREATE OR REPLACE FUNCTION public.admin_force_delete_test(p_test_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_removed_grades integer := 0;
  v_removed_answers integer := 0;
  v_removed_files integer := 0;
  v_removed_submissions integer := 0;
  v_removed_tests integer := 0;
BEGIN
  -- Allow service_role (auth.uid() IS NULL) or verified admin/super_admin callers
  IF auth.uid() IS NOT NULL THEN
    v_role := public.my_profile_role();
    IF v_role NOT IN ('admin', 'super_admin') THEN
      RAISE EXCEPTION 'Only administrators can permanently delete tests and submissions.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'test_grades' AND column_name = 'test_id'
  ) THEN
    EXECUTE 'DELETE FROM public.test_grades WHERE test_id::text = $1' USING p_test_id;
    GET DIAGNOSTICS v_removed_grades = ROW_COUNT;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'test_answers' AND column_name = 'test_id'
  ) THEN
    EXECUTE 'DELETE FROM public.test_answers WHERE test_id::text = $1' USING p_test_id;
    GET DIAGNOSTICS v_removed_answers = ROW_COUNT;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'test_submission_files' AND column_name = 'test_id'
  ) THEN
    EXECUTE 'DELETE FROM public.test_submission_files WHERE test_id::text = $1' USING p_test_id;
    GET DIAGNOSTICS v_removed_files = ROW_COUNT;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'test_submissions' AND column_name = 'test_id'
  ) THEN
    EXECUTE 'DELETE FROM public.test_submissions WHERE test_id::text = $1' USING p_test_id;
    GET DIAGNOSTICS v_removed_submissions = ROW_COUNT;
  END IF;

  -- Unlink schedule references without deleting schedule rows
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'test_sessions' AND column_name = 'test_id'
  ) THEN
    EXECUTE 'UPDATE public.test_sessions SET test_id = NULL WHERE test_id::text = $1' USING p_test_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'test_schedule_entries' AND column_name = 'linked_test_id'
  ) THEN
    EXECUTE 'UPDATE public.test_schedule_entries SET linked_test_id = NULL WHERE linked_test_id::text = $1' USING p_test_id;
  END IF;

  EXECUTE 'DELETE FROM public.tests WHERE id::text = $1' USING p_test_id;
  GET DIAGNOSTICS v_removed_tests = ROW_COUNT;

  IF v_removed_tests = 0 THEN
    RAISE EXCEPTION 'Test not found.' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'deletedId', p_test_id,
    'removedGrades', v_removed_grades,
    'removedAnswers', v_removed_answers,
    'removedFiles', v_removed_files,
    'removedSubmissions', v_removed_submissions,
    'removedTests', v_removed_tests
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_force_delete_test(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_force_delete_test(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
