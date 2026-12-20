-- Strictly additive & idempotent migration for FBISE Test Paper PDF uploads.
-- 1. Adds paper_file_path and paper_file_url columns on public.test_schedule_entries.
-- 2. Creates private Storage bucket 'test-papers' (10 MB max, PDF only).
-- 3. Configures storage.objects RLS:
--    - Teachers and admins can upload, replace, delete, and read files in 'test-papers'.
--    - Students can read (generate signed URLs) ONLY after Publish Live (status = 'live'
--      or setup_status = 'live') and ONLY for their own normalized grade and stream.
--    - Nobody else has access.

ALTER TABLE public.test_schedule_entries
  ADD COLUMN IF NOT EXISTS paper_file_path text,
  ADD COLUMN IF NOT EXISTS paper_file_url text;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'test-papers',
  'test-papers',
  false,
  10485760,
  ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['application/pdf'];

-- Security definer helper so storage.objects policies never need JOIN/FROM on public tables.
CREATE OR REPLACE FUNCTION public.can_student_read_test_paper(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean text := btrim(coalesce(p_object_name, ''));
  v_role text := public.my_profile_role();
  v_grade text := public.my_student_grade();
  v_stream text := public.my_student_stream();
  v_allowed boolean := false;
BEGIN
  IF v_clean = '' OR v_role <> 'student' OR coalesce(v_grade, '') = '' THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.test_schedule_entries tse
    WHERE (
      tse.paper_file_path = v_clean
      OR tse.paper_file_path = ('test-papers/' || v_clean)
      OR ('test-papers/' || tse.paper_file_path) = v_clean
    )
    AND (
      lower(coalesce(tse.status, '')) = 'live'
      OR lower(coalesce(tse.setup_status, '')) = 'live'
    )
    AND public.normalize_fbise_grade_sql(tse.grade::text) = v_grade
    AND (
      public.normalize_stream(tse.stream::text) = 'general'
      OR (
        coalesce(v_stream, 'general') <> 'general'
        AND public.normalize_stream(tse.stream::text) = v_stream
      )
    )
  ) INTO v_allowed;

  RETURN coalesce(v_allowed, false);
END;
$$;

REVOKE ALL ON FUNCTION public.can_student_read_test_paper(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_student_read_test_paper(text) TO authenticated, service_role;

DROP POLICY IF EXISTS "test_papers: teacher admin insert" ON storage.objects;
DROP POLICY IF EXISTS "test_papers: teacher admin update" ON storage.objects;
DROP POLICY IF EXISTS "test_papers: teacher admin delete" ON storage.objects;
DROP POLICY IF EXISTS "test_papers: teacher admin select" ON storage.objects;
DROP POLICY IF EXISTS "test_papers: student select live own scope" ON storage.objects;

CREATE POLICY "test_papers: teacher admin insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'test-papers'
    AND public.my_profile_role() IN ('admin', 'super_admin', 'teacher')
  );

CREATE POLICY "test_papers: teacher admin update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'test-papers'
    AND public.my_profile_role() IN ('admin', 'super_admin', 'teacher')
  )
  WITH CHECK (
    bucket_id = 'test-papers'
    AND public.my_profile_role() IN ('admin', 'super_admin', 'teacher')
  );

CREATE POLICY "test_papers: teacher admin delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'test-papers'
    AND public.my_profile_role() IN ('admin', 'super_admin', 'teacher')
  );

CREATE POLICY "test_papers: teacher admin select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'test-papers'
    AND public.my_profile_role() IN ('admin', 'super_admin', 'teacher')
  );

CREATE POLICY "test_papers: student select live own scope"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'test-papers'
    AND public.can_student_read_test_paper(name)
  );

NOTIFY pgrst, 'reload schema';
