-- Strictly additive & idempotent RLS hardening for public.test_schedule_entries.
-- Students: SELECT ONLY published/live/closed rows for their own normalized grade.
-- Teachers: SELECT ONLY published/live/closed rows for their assigned normalized grades.
-- Admins / Super Admins: full access (including drafts).
-- Neither students nor teachers can read drafts.
-- Zero JOINs inside CREATE POLICY; safe dynamic schema checks inside SECURITY DEFINER helpers.

CREATE OR REPLACE FUNCTION public.normalize_fbise_grade_sql(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean text;
  v_match text[];
BEGIN
  v_clean := regexp_replace(lower(btrim(coalesce(p_raw, ''))), '[_-]+', ' ', 'g');
  v_clean := regexp_replace(v_clean, '\s+', ' ', 'g');
  IF v_clean = '' THEN
    RETURN '';
  END IF;

  v_match := regexp_match(v_clean, '^(?:grade|class|gr|std)?\s*(9|10|11|12)(?:th|st|nd|rd)?$');
  IF v_match IS NOT NULL THEN
    RETURN v_match[1];
  END IF;

  IF v_clean ~ '^(?:grade\s+|class\s+)?ix$' OR v_clean ~ '^(?:ssc\s*i|ssc\s*1|matric\s*part\s*1|matric\s*i)$' THEN
    RETURN '9';
  END IF;
  IF v_clean ~ '^(?:grade\s+|class\s+)?x$' OR v_clean ~ '^(?:ssc\s*ii|ssc\s*2|matric\s*part\s*2|matric\s*ii)$' THEN
    RETURN '10';
  END IF;
  IF v_clean ~ '^(?:grade\s+|class\s+)?xi$' OR v_clean ~ '^(?:hssc\s*i|hssc\s*1|f\.?sc\s*i|1st\s*year|first\s*year)$' THEN
    RETURN '11';
  END IF;
  IF v_clean ~ '^(?:grade\s+|class\s+)?xii$' OR v_clean ~ '^(?:hssc\s*ii|hssc\s*2|f\.?sc\s*ii|2nd\s*year|second\s*year)$' THEN
    RETURN '12';
  END IF;

  RETURN v_clean;
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_fbise_grade_sql(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_fbise_grade_sql(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_student_grade()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_grade text := '';
BEGIN
  IF v_uid IS NULL OR to_regclass('public.profiles') IS NULL THEN
    RETURN '';
  END IF;

  IF to_regclass('public.classes') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'class_id'
     )
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'classes' AND column_name = 'grade'
     )
  THEN
    EXECUTE $q$
      SELECT public.normalize_fbise_grade_sql(c.grade::text)
      FROM public.profiles p
      JOIN public.classes c ON c.id::text = p.class_id::text
      WHERE p.id = $1
      LIMIT 1
    $q$ INTO v_grade USING v_uid;
  END IF;

  IF coalesce(v_grade, '') = ''
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'grade'
     )
  THEN
    EXECUTE $q$
      SELECT public.normalize_fbise_grade_sql(p.grade::text)
      FROM public.profiles p
      WHERE p.id = $1
      LIMIT 1
    $q$ INTO v_grade USING v_uid;
  END IF;

  RETURN coalesce(v_grade, '');
END;
$$;

REVOKE ALL ON FUNCTION public.my_student_grade() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_student_grade() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_teacher_assigned_grades()
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_teacher_ids text[] := ARRAY[auth.uid()::text];
  v_grades text[] := '{}'::text[];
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
         OR (
           EXISTS (
             SELECT 1 FROM auth.users u
             WHERE u.id = $1
               AND lower(coalesce(u.email, '')) = lower(coalesce(t.email, ''))
           )
         )
    $q$ INTO v_extra USING v_uid;
    v_teacher_ids := v_teacher_ids || coalesce(v_extra, '{}'::text[]);
  END IF;

  IF to_regclass('public.class_offerings') IS NOT NULL
     AND to_regclass('public.classes') IS NOT NULL
  THEN
    EXECUTE $q$
      SELECT coalesce(array_agg(DISTINCT public.normalize_fbise_grade_sql(c.grade::text)), '{}'::text[])
      FROM public.class_offerings co
      JOIN public.classes c ON c.id::text = co.class_id::text
      WHERE co.teacher_id::text = ANY($1)
        AND public.normalize_fbise_grade_sql(c.grade::text) <> ''
    $q$ INTO v_extra USING v_teacher_ids;
    v_grades := v_grades || coalesce(v_extra, '{}'::text[]);
  END IF;

  IF to_regclass('public.classes') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'classes' AND column_name = 'teacher_id'
     )
  THEN
    EXECUTE $q$
      SELECT coalesce(array_agg(DISTINCT public.normalize_fbise_grade_sql(c.grade::text)), '{}'::text[])
      FROM public.classes c
      WHERE c.teacher_id::text = ANY($1)
        AND public.normalize_fbise_grade_sql(c.grade::text) <> ''
    $q$ INTO v_extra USING v_teacher_ids;
    v_grades := v_grades || coalesce(v_extra, '{}'::text[]);
  END IF;

  RETURN coalesce(
    (SELECT array_agg(DISTINCT g) FROM unnest(v_grades) AS g WHERE g <> ''),
    '{}'::text[]
  );
END;
$$;

REVOKE ALL ON FUNCTION public.my_teacher_assigned_grades() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_teacher_assigned_grades() TO authenticated, service_role;

ALTER TABLE public.test_schedule_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_schedule_entries: admin all" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: student select published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: student select own grade published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select published" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select assigned" ON public.test_schedule_entries;
DROP POLICY IF EXISTS "test_schedule_entries: teacher select assigned grades published" ON public.test_schedule_entries;

-- Admins can read and manage all rows (including drafts)
CREATE POLICY "test_schedule_entries: admin all"
  ON public.test_schedule_entries
  FOR ALL
  TO authenticated
  USING (public.my_profile_role() IN ('admin', 'super_admin'))
  WITH CHECK (public.my_profile_role() IN ('admin', 'super_admin'));

-- Students can read ONLY published rows for their own grade (never drafts)
CREATE POLICY "test_schedule_entries: student select own grade published"
  ON public.test_schedule_entries
  FOR SELECT
  TO authenticated
  USING (
    public.my_profile_role() = 'student'
    AND lower(coalesce(status, '')) IN ('published', 'live', 'closed')
    AND public.my_student_grade() <> ''
    AND public.normalize_fbise_grade_sql(grade::text) = public.my_student_grade()
  );

-- Teachers can read ONLY published rows for their assigned grades (never drafts)
CREATE POLICY "test_schedule_entries: teacher select assigned grades published"
  ON public.test_schedule_entries
  FOR SELECT
  TO authenticated
  USING (
    public.my_profile_role() = 'teacher'
    AND lower(coalesce(status, '')) IN ('published', 'live', 'closed')
    AND public.normalize_fbise_grade_sql(grade::text) = ANY(public.my_teacher_assigned_grades())
  );

NOTIFY pgrst, 'reload schema';
