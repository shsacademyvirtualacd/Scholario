-- Strictly additive RLS visibility fix for FBISE Test Schedule.
-- Ensures authenticated students and teachers can SELECT published rows
-- without requiring teacher assignment or setup fields.
-- Zero DROP TABLE / TRUNCATE / DELETE FROM. Zero JOINs inside CREATE POLICY.

ALTER TABLE public.test_schedule_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_schedule_entries: student select published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select assigned" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher update assigned" ON public.test_schedule_entries;

-- Any authenticated student can read published/live/closed rows (grade & stream filtered in app)
CREATE POLICY "test_schedule_entries: student select published"
  ON public.test_schedule_entries
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND lower(coalesce(status, '')) IN ('published', 'live', 'closed')
  );

-- Any authenticated teacher can read published/live/closed rows (even with no teacher assigned)
CREATE POLICY "test_schedule_entries: teacher select published"
  ON public.test_schedule_entries
  FOR SELECT
  TO authenticated
  USING (
    public.my_profile_role() = 'teacher'
    AND (
      lower(coalesce(status, '')) IN ('published', 'live', 'closed')
      OR teacher_user_id::text = auth.uid()::text
      OR teacher_id::text = auth.uid()::text
      OR created_by::text = auth.uid()::text
      OR updated_by::text = auth.uid()::text
    )
  );

-- Teachers can configure/attach tests on rows assigned to them or unassigned published rows
CREATE POLICY "test_schedule_entries: teacher update assigned"
  ON public.test_schedule_entries
  FOR UPDATE
  TO authenticated
  USING (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id::text = auth.uid()::text
      OR teacher_id::text = auth.uid()::text
      OR (
        teacher_user_id IS NULL
        AND teacher_id IS NULL
        AND lower(coalesce(status, '')) IN ('published', 'live')
      )
    )
  )
  WITH CHECK (
    public.my_profile_role() = 'teacher'
    AND (
      teacher_user_id::text = auth.uid()::text
      OR teacher_id::text = auth.uid()::text
      OR teacher_user_id IS NULL
    )
  );

-- Mirror safe published SELECT policy on legacy table name if it exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'fbise_schedule_entries'
  ) THEN
    EXECUTE 'ALTER TABLE public.fbise_schedule_entries ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "fbise_entries: student select published" ON public.fbise_schedule_entries';
    EXECUTE 'CREATE POLICY "fbise_entries: student select published" ON public.fbise_schedule_entries FOR SELECT TO authenticated USING (auth.uid() IS NOT NULL AND lower(coalesce(status, '''')) IN (''published'', ''live'', ''closed''))';
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
