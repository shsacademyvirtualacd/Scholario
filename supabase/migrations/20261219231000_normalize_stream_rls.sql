-- Strictly additive & idempotent normalized stream RLS for public.test_schedule_entries.
-- Defines public.normalize_stream(text):
--   biology, bio, medical, pre-medical, pre medical -> 'medical'
--   computer, computer science, cs, ics             -> 'computer'
--   pre-engineering, engineering                    -> 'pre-engineering'
--   general, empty, null                            -> 'general'
-- Students: published/live/closed rows for own grade where normalize_stream(row.stream) = my_student_stream() OR 'general'.
-- Unknown student stream returns 'general' so only General/empty/null rows are visible, never all streams.
-- Zero JOINs and zero FROM public. inside CREATE POLICY.

CREATE OR REPLACE FUNCTION public.normalize_stream(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean text;
BEGIN
  v_clean := regexp_replace(lower(btrim(coalesce(p_raw, ''))), '[_-]+', ' ', 'g');
  v_clean := regexp_replace(v_clean, '\s+', ' ', 'g');

  IF v_clean = '' OR v_clean IN ('general', 'all', 'all streams', 'common') THEN
    RETURN 'general';
  END IF;
  IF v_clean IN ('biology', 'bio', 'medical', 'pre medical', 'pre med')
     OR v_clean ~ '^(?:pre\s*med(?:ical)?|medical|bio(?:logy)?)\b' THEN
    RETURN 'medical';
  END IF;
  IF v_clean IN ('computer', 'computer science', 'cs', 'ics')
     OR v_clean ~ '^(?:computer(?:\s*science)?|comp(?:uter)?|cs|ics)\b' THEN
    RETURN 'computer';
  END IF;
  IF v_clean IN ('pre engineering', 'engineering', 'pre eng')
     OR v_clean ~ '^(?:pre\s*eng(?:ineering)?|engineering)\b' THEN
    RETURN 'pre-engineering';
  END IF;
  RETURN v_clean;
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_stream(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_stream(text) TO authenticated, service_role;

-- Keep legacy SQL helper aligned with normalize_stream
CREATE OR REPLACE FUNCTION public.normalize_fbise_stream_sql(p_raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT public.normalize_stream(p_raw);
$$;

REVOKE ALL ON FUNCTION public.normalize_fbise_stream_sql(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_fbise_stream_sql(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_student_stream()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_stream text := 'general';
  v_subjects text[] := '{}'::text[];
  v_sub text;
BEGIN
  IF v_uid IS NULL OR to_regclass('public.profiles') IS NULL THEN
    RETURN 'general';
  END IF;

  -- 1. Profile stream_id -> public.streams.name
  IF to_regclass('public.streams') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'stream_id'
     )
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'streams' AND column_name = 'name'
     )
  THEN
    EXECUTE $q$
      SELECT public.normalize_stream(s.name::text)
      FROM public.profiles p
      JOIN public.streams s ON s.id::text = p.stream_id::text
      WHERE p.id = $1
      LIMIT 1
    $q$ INTO v_stream USING v_uid;
    v_stream := coalesce(v_stream, 'general');
  END IF;

  -- 2. Profile text column stream
  IF v_stream = 'general'
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'stream'
     )
  THEN
    EXECUTE $q$
      SELECT public.normalize_stream(p.stream::text)
      FROM public.profiles p
      WHERE p.id = $1
      LIMIT 1
    $q$ INTO v_stream USING v_uid;
    v_stream := coalesce(v_stream, 'general');
  END IF;

  -- 3. Fallback: derive from enrolled subjects (student_enrollments -> class_offerings -> subjects)
  IF v_stream = 'general'
     AND to_regclass('public.student_enrollments') IS NOT NULL
     AND to_regclass('public.class_offerings') IS NOT NULL
     AND to_regclass('public.subjects') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'student_enrollments' AND column_name = 'student_id'
     )
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'student_enrollments' AND column_name = 'offering_id'
     )
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'class_offerings' AND column_name = 'subject_id'
     )
  THEN
    EXECUTE $q$
      SELECT coalesce(array_agg(DISTINCT lower(btrim(sub.name::text))), '{}'::text[])
      FROM public.student_enrollments se
      JOIN public.class_offerings co ON co.id::text = se.offering_id::text
      JOIN public.subjects sub ON sub.id::text = co.subject_id::text
      WHERE se.student_id::text = $1::text
        AND coalesce(btrim(sub.name::text), '') <> ''
    $q$ INTO v_subjects USING v_uid;
  END IF;

  -- 4. Fallback: profiles.subjects array column if present
  IF v_stream = 'general'
     AND cardinality(coalesce(v_subjects, '{}'::text[])) = 0
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'subjects'
     )
  THEN
    EXECUTE $q$
      SELECT coalesce(array_agg(DISTINCT lower(btrim(x))), '{}'::text[])
      FROM public.profiles p,
           LATERAL unnest(coalesce(p.subjects, '{}'::text[])) AS x
      WHERE p.id = $1
    $q$ INTO v_subjects USING v_uid;
  END IF;

  IF v_stream = 'general' AND cardinality(coalesce(v_subjects, '{}'::text[])) > 0 THEN
    FOREACH v_sub IN ARRAY v_subjects LOOP
      IF v_sub ~ '(\bbio|\bmedical\b|pre\s*med)' THEN
        RETURN 'medical';
      END IF;
    END LOOP;
    FOREACH v_sub IN ARRAY v_subjects LOOP
      IF v_sub ~ '(computer\s*science|\bcomp|\bics\b|\bcs\b)' THEN
        RETURN 'computer';
      END IF;
    END LOOP;
    FOREACH v_sub IN ARRAY v_subjects LOOP
      IF v_sub ~ '(pre\s*eng|\bengineering\b)' THEN
        RETURN 'pre-engineering';
      END IF;
    END LOOP;
  END IF;

  RETURN coalesce(v_stream, 'general');
END;
$$;

REVOKE ALL ON FUNCTION public.my_student_stream() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_student_stream() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_teacher_assigned_streams()
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_teacher_ids text[] := ARRAY[auth.uid()::text];
  v_streams text[] := '{}'::text[];
  v_extra text[] := '{}'::text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN '{}'::text[];
  END IF;

  IF to_regclass('public.teachers') IS NOT NULL THEN
    EXECUTE $q$
      SELECT coalesce(array_agg(DISTINCT t.id::text), '{}'::text[])
      FROM public.teachers t
      WHERE t.user_id::text = $1::text
         OR EXISTS (
           SELECT 1 FROM auth.users u
           WHERE u.id = $1
             AND lower(coalesce(u.email, '')) = lower(coalesce(t.email, ''))
         )
    $q$ INTO v_extra USING v_uid;
    v_teacher_ids := v_teacher_ids || coalesce(v_extra, '{}'::text[]);
  END IF;

  IF to_regclass('public.class_offerings') IS NOT NULL
     AND to_regclass('public.streams') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'class_offerings' AND column_name = 'stream_id'
     )
  THEN
    EXECUTE $q$
      SELECT coalesce(array_agg(DISTINCT public.normalize_stream(s.name::text)), '{}'::text[])
      FROM public.class_offerings co
      JOIN public.streams s ON s.id::text = co.stream_id::text
      WHERE co.teacher_id::text = ANY($1)
        AND public.normalize_stream(s.name::text) <> 'general'
    $q$ INTO v_extra USING v_teacher_ids;
    v_streams := v_streams || coalesce(v_extra, '{}'::text[]);
  END IF;

  IF to_regclass('public.class_offerings') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'class_offerings' AND column_name = 'stream'
     )
  THEN
    EXECUTE $q$
      SELECT coalesce(array_agg(DISTINCT public.normalize_stream(co.stream::text)), '{}'::text[])
      FROM public.class_offerings co
      WHERE co.teacher_id::text = ANY($1)
        AND public.normalize_stream(co.stream::text) <> 'general'
    $q$ INTO v_extra USING v_teacher_ids;
    v_streams := v_streams || coalesce(v_extra, '{}'::text[]);
  END IF;

  RETURN coalesce(
    (SELECT array_agg(DISTINCT st) FROM unnest(v_streams) AS st WHERE st <> '' AND st <> 'general'),
    '{}'::text[]
  );
END;
$$;

REVOKE ALL ON FUNCTION public.my_teacher_assigned_streams() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_teacher_assigned_streams() TO authenticated, service_role;

ALTER TABLE public.test_schedule_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_schedule_entries: admin all" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: student select published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: student select own grade published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: student select own grade stream published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select assigned" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select assigned grades published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select assigned scope published" ON public.test_schedule_entries;

-- Admins can read and manage all rows (including drafts)
CREATE POLICY "test_schedule_entries: admin all"
  ON public.test_schedule_entries
  FOR ALL
  TO authenticated
  USING (public.my_profile_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.my_profile_role() IN ('admin', 'super_admin'));

-- Students: normalized stream match OR 'general' (unknown student stream sees 'general' only)
CREATE POLICY "test_schedule_entries: student select own grade stream published"
  ON public.test_schedule_entries
  FOR SELECT
  TO authenticated
  USING (
    public.my_profile_role() = 'student'
    AND lower(coalesce(status, '')) IN ('published', 'live', 'closed')
    AND public.my_student_grade() <> ''
    AND public.normalize_fbise_grade_sql(grade::text) = public.my_student_grade()
    AND (
      public.normalize_stream(stream::text) = 'general'
      OR (
        public.my_student_stream() <> 'general'
        AND public.normalize_stream(stream::text) = public.my_student_stream()
      )
    )
  );

-- Teachers: assigned grades, normalized streams (+ 'general'), and subjects (+ General)
CREATE POLICY "test_schedule_entries: teacher select assigned scope published"
  ON public.test_schedule_entries
  FOR SELECT
  TO authenticated
  USING (
    public.my_profile_role() = 'teacher'
    AND lower(coalesce(status, '')) IN ('published', 'live', 'closed')
    AND public.normalize_fbise_grade_sql(grade::text) = ANY(public.my_teacher_assigned_grades())
    AND (
      public.normalize_stream(stream::text) = 'general'
      OR cardinality(public.my_teacher_assigned_streams()) = 0
      OR public.normalize_stream(stream::text) = ANY(public.my_teacher_assigned_streams())
    )
    AND public.subject_matches_my_teacher_scope(subject::text)
  );

NOTIFY pgrst, 'reload schema';
