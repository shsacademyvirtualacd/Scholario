-- Restrict *new* student signed-URL issuance to the exact manually published
-- exam window. Existing schedule/paper/submission rows are not changed.
-- The test-papers bucket stays private; teacher/admin storage policies are unchanged.
CREATE OR REPLACE FUNCTION public.can_student_read_test_paper(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_clean text := btrim(coalesce(p_object_name, ''));
  v_role text := public.my_profile_role();
  v_grade text := public.my_student_grade();
  v_stream text := public.my_student_stream();
  v_allowed boolean := false;
BEGIN
  IF v_clean = '' OR v_role IS DISTINCT FROM 'student' OR coalesce(v_grade, '') = '' THEN
    RETURN false;
  END IF;
  SELECT EXISTS (
    SELECT 1
    FROM public.test_schedule_entries tse
    CROSS JOIN LATERAL (
      SELECT
        coalesce(tse.starts_at, (coalesce(tse.test_date, tse.session_date) + tse.start_time) AT TIME ZONE 'Asia/Karachi') AS open_at,
        coalesce(tse.ends_at, (coalesce(tse.test_date, tse.session_date) + tse.end_time) AT TIME ZONE 'Asia/Karachi') AS close_at
    ) w
    WHERE (
      tse.paper_file_path = v_clean
      OR tse.paper_file_path = ('test-papers/' || v_clean)
      OR ('test-papers/' || tse.paper_file_path) = v_clean
    )
    AND lower(coalesce(tse.status, '')) IN ('published','live')
    AND lower(coalesce(tse.setup_status, '')) NOT IN ('completed','overdue','closed','draft')
    AND (lower(coalesce(tse.status, '')) = 'live' OR lower(coalesce(tse.setup_status, '')) = 'live')
    AND w.open_at IS NOT NULL AND w.close_at IS NOT NULL AND w.open_at < w.close_at
    AND CURRENT_TIMESTAMP >= w.open_at AND CURRENT_TIMESTAMP <= w.close_at
    AND (
      tse.starts_at IS NULL OR coalesce(tse.test_date,tse.session_date) IS NULL OR tse.start_time IS NULL
      OR tse.starts_at = ((coalesce(tse.test_date,tse.session_date)+tse.start_time) AT TIME ZONE 'Asia/Karachi')
    )
    AND (
      tse.ends_at IS NULL OR coalesce(tse.test_date,tse.session_date) IS NULL OR tse.end_time IS NULL
      OR tse.ends_at = ((coalesce(tse.test_date,tse.session_date)+tse.end_time) AT TIME ZONE 'Asia/Karachi')
    )
    AND public.normalize_fbise_grade_sql(tse.grade::text) = v_grade
    AND (
      public.normalize_stream(tse.stream::text) = 'general'
      OR (coalesce(v_stream, 'general') <> 'general' AND public.normalize_stream(tse.stream::text) = v_stream)
    )
  ) INTO v_allowed;
  RETURN coalesce(v_allowed, false);
END;
$function$;
REVOKE ALL ON FUNCTION public.can_student_read_test_paper(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_student_read_test_paper(text) TO authenticated, service_role;
