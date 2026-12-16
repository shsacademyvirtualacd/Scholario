-- ==============================================================================
-- SCHOLARIO: UNIFIED SCHOLARSHIP SYSTEM, TEACHER CHECKING & SAFE EMAIL/SCHEDULE
-- Migration: 20261215120000_unified_scholarship_teacher_review.sql
--
-- Strictly additive & idempotent. Safe to run on live Supabase where #120-#124
-- (sch_* tables/RPCs) already exist and 20261214120000 was NOT yet applied.
-- Does NOT drop, reset, or overwrite existing tables or data.
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- PART A: Safe additive updates from 20261214120000 (Email confirmation helpers,
--         merit fee-waiver columns, PKT test scheduling, without conflicting RLS)
-- ==============================================================================

ALTER TABLE public.scholarship_applications
  ALTER COLUMN student_id DROP NOT NULL,
  ALTER COLUMN proof_document_url SET DEFAULT '',
  ADD COLUMN IF NOT EXISTS stream TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS is_improvement BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_confirmed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS confirmation_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS confirmation_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS receipt_email_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS provisioned_student_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS account_provisioned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_email_sent_at TIMESTAMPTZ;

UPDATE public.scholarship_applications
SET
  email_confirmed = true,
  email_confirmed_at = COALESCE(email_confirmed_at, created_at)
WHERE student_id IS NOT NULL
  AND email_confirmed = false;

-- Scope public pending-confirmation uniqueness to logged-out submissions (student_id IS NULL)
-- so existing enrolled students with multi-term rows are never disrupted.
CREATE UNIQUE INDEX IF NOT EXISTS idx_scholarship_apps_public_email_pending_confirmed
ON public.scholarship_applications (lower(applicant_email))
WHERE student_id IS NULL AND status = 'pending' AND email_confirmed = true;

CREATE INDEX IF NOT EXISTS idx_scholarship_apps_confirm_token
ON public.scholarship_applications (confirmation_token_hash)
WHERE confirmation_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scholarship_apps_email_lower
ON public.scholarship_applications (lower(applicant_email));

DROP POLICY IF EXISTS "Students can view their own scholarship applications" ON public.scholarship_applications;
CREATE POLICY "Students can view their own scholarship applications"
  ON public.scholarship_applications FOR SELECT
  TO authenticated
  USING (
    (student_id IS NOT NULL AND student_id = (SELECT auth.uid()))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Students can insert their own scholarship application" ON public.scholarship_applications;
CREATE POLICY "Students can insert their own scholarship application"
  ON public.scholarship_applications FOR INSERT
  TO authenticated
  WITH CHECK (
    (student_id IS NOT NULL AND student_id = (SELECT auth.uid()))
    OR public.is_admin()
  );

-- Service-role-only lookup helpers for exact, race-safe email account verification
CREATE OR REPLACE FUNCTION public.scholario_find_user_id_by_email(p_email text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean text := lower(btrim(COALESCE(p_email, '')));
  v_user_id uuid;
BEGIN
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_user_id
  FROM auth.users
  WHERE lower(email) = v_clean
  LIMIT 1;

  RETURN v_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.scholario_email_has_account(p_email text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean text := lower(btrim(COALESCE(p_email, '')));
BEGIN
  IF v_clean = '' THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_clean) THEN
    RETURN true;
  END IF;

  IF EXISTS (SELECT 1 FROM public.roster WHERE lower(email) = v_clean) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.scholario_find_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scholario_find_user_id_by_email(text) TO service_role;

REVOKE ALL ON FUNCTION public.scholario_email_has_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scholario_email_has_account(text) TO service_role;

-- PKT test scheduling columns on public.tests (compatible with restrictive scholario_section_tests)
ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS is_scholarship_test BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_tests_scholarship_schedule
ON public.tests (is_scholarship_test, scheduled_at)
WHERE is_scholarship_test = true;

DROP POLICY IF EXISTS "tests_select_policy" ON public.tests;
CREATE POLICY "tests_select_policy"
  ON public.tests
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR teacher_id = (SELECT auth.uid())
    OR public.is_teacher_assigned_to(grade, subject)
    OR (
      COALESCE(is_scholarship_test, false) = false
      AND EXISTS (
        SELECT 1 FROM public.profiles p
        JOIN public.classes c ON c.id = p.class_id
        WHERE p.id = (SELECT auth.uid()) AND c.grade = public.tests.grade
      )
    )
    OR (
      is_scholarship_test = true
      AND (scheduled_at IS NULL OR scheduled_at <= NOW())
      AND EXISTS (
        SELECT 1 FROM public.scholarship_applications sa
        WHERE sa.student_id = (SELECT auth.uid())
          AND sa.status = 'verified'
      )
      AND (
        grade IS NULL OR grade = '' OR lower(grade) = 'all'
        OR EXISTS (
          SELECT 1 FROM public.profiles p
          JOIN public.classes c ON c.id = p.class_id
          WHERE p.id = (SELECT auth.uid()) AND c.grade = public.tests.grade
        )
      )
    )
  );

-- ==============================================================================
-- PART B: Unified #120-#124 Live Scholarship Teacher Checking & Admin Approval
-- ==============================================================================

-- 1. Additive teacher-checking & admin-review audit columns on sch_live_attempts
ALTER TABLE public.sch_live_attempts
  ADD COLUMN IF NOT EXISTS teacher_score INTEGER CHECK (teacher_score BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS teacher_notes TEXT CHECK (char_length(teacher_notes) <= 500),
  ADD COLUMN IF NOT EXISTS teacher_checked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS teacher_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'teacher_checked', 'admin_approved')),
  ADD COLUMN IF NOT EXISTS admin_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_review_note TEXT CHECK (char_length(admin_review_note) <= 500);

-- Backfill any pre-existing scored attempts so they are recognized as admin_approved
UPDATE public.sch_live_attempts
SET review_status = 'admin_approved'
WHERE score IS NOT NULL AND review_status = 'pending';

-- 2. Additive tracking columns on sch_public_applications for idempotent email & retry
ALTER TABLE public.sch_public_applications
  ADD COLUMN IF NOT EXISTS provisioned_student_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS receipt_email_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_email_sent_at TIMESTAMPTZ;

-- 3. Active teacher verification helper (mirrors sch_active_student)
CREATE OR REPLACE FUNCTION public.sch_active_teacher(teacher uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    JOIN public.roster r ON lower(r.email) = lower(u.email)
      AND r.role::text = 'teacher'
      AND (r.profile_id IS NULL OR r.profile_id = p.id)
    WHERE p.id = teacher
      AND p.role::text = 'teacher'
      AND NOT COALESCE(r.suspended, false)
  );
$$;

REVOKE ALL ON FUNCTION public.sch_active_teacher(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sch_active_teacher(uuid) TO service_role;

-- 4. Teacher checking RPC: allows active teachers to save teacher_score + teacher_notes
--    for closed attempts that have not yet been finalized/admin-approved.
--    NEVER modifies official score, winner, or student_section_grants.
CREATE OR REPLACE FUNCTION public.sch_live_teacher_check(
  target_student uuid,
  target_grade text,
  target_stream text,
  checked_score integer,
  notes text DEFAULT NULL,
  teacher_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid;
  awarded timestamptz;
  current_review text;
BEGIN
  IF current_user = 'service_role' THEN
    actor := COALESCE(teacher_id, auth.uid());
  ELSE
    actor := auth.uid();
  END IF;

  IF actor IS NULL OR NOT public.sch_active_teacher(actor) THEN
    RAISE EXCEPTION 'Active teacher access is required.' USING errcode = '42501';
  END IF;

  SELECT awarded_at INTO awarded FROM public.sch_live_state WHERE id FOR SHARE;
  IF awarded IS NOT NULL THEN
    RAISE EXCEPTION 'Scholarship results have already been finalized.';
  END IF;

  IF checked_score IS NULL OR checked_score < 0 OR checked_score > 100 THEN
    RAISE EXCEPTION 'Enter a whole score from 0 to 100.';
  END IF;

  IF char_length(COALESCE(notes, '')) > 500 THEN
    RAISE EXCEPTION 'Checking remarks must be 500 characters or fewer.';
  END IF;

  SELECT a.review_status INTO current_review
  FROM public.sch_live_attempts a
  JOIN public.sch_live_papers p ON p.grade = a.grade AND p.stream_key = a.stream_key
  WHERE a.student_id = target_student
    AND a.grade = target_grade
    AND a.stream_key = target_stream
    AND p.closes <= clock_timestamp()
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This submission is not closed or could not be found.';
  END IF;

  IF current_review = 'admin_approved' THEN
    RAISE EXCEPTION 'Admin has already approved this score. Checking is locked.';
  END IF;

  UPDATE public.sch_live_attempts
  SET
    teacher_score = checked_score,
    teacher_notes = NULLIF(btrim(COALESCE(notes, '')), ''),
    teacher_checked_by = actor,
    teacher_checked_at = clock_timestamp(),
    review_status = 'teacher_checked',
    finished_at = COALESCE(finished_at, ends_at),
    reason = COALESCE(reason, 'time')
  WHERE student_id = target_student
    AND grade = target_grade
    AND stream_key = target_stream;

  RETURN jsonb_build_object(
    'ok', true,
    'reviewStatus', 'teacher_checked',
    'teacherScore', checked_score
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sch_live_teacher_check(uuid, text, text, integer, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sch_live_teacher_check(uuid, text, text, integer, text, uuid) TO authenticated, service_role;

-- 5. Update sch_live_manage so:
--    - 'score' approves official score & marks review_status = 'admin_approved'
--    - 'award' requires ALL submissions to be admin_approved & scored before awarding Top 10
CREATE OR REPLACE FUNCTION public.sch_live_manage(operation text, args jsonb, admin_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  awarded timestamptz;
  g text := args->>'grade';
  sk text := args->>'stream';
  questions text[];
  winners uuid[];
  target_score integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = admin_id AND role::text = 'admin') THEN
    RAISE EXCEPTION 'Administrator access required.' USING errcode = '42501';
  END IF;

  SELECT awarded_at INTO awarded FROM public.sch_live_state WHERE id FOR UPDATE;
  IF awarded IS NOT NULL THEN
    RAISE EXCEPTION 'Scholarship results have been finalized.';
  END IF;

  IF operation = 'publish' THEN
    IF jsonb_typeof(args->'questions') IS DISTINCT FROM 'array'
       OR (args->>'opens')::timestamptz <= clock_timestamp()
       OR NOT EXISTS (SELECT 1 FROM public.sch_live_stream_catalog WHERE grade = g AND stream_key = sk) THEN
      RAISE EXCEPTION 'Choose an offered grade and stream, and a future opening time.';
    END IF;

    SELECT array_agg(btrim(q) ORDER BY seq) INTO questions
    FROM jsonb_array_elements_text(args->'questions') WITH ORDINALITY AS j(q, seq);

    IF questions IS NULL OR cardinality(questions) NOT BETWEEN 2 AND 20
       OR EXISTS (SELECT 1 FROM unnest(questions) q WHERE q IS NULL OR char_length(q) NOT BETWEEN 1 AND 1500) THEN
      RAISE EXCEPTION 'Set 2 to 20 questions, each up to 1,500 characters.';
    END IF;

    INSERT INTO public.sch_live_papers(grade, stream_key, title, questions, seconds_per_question, opens, closes)
    VALUES (g, sk, btrim(args->>'title'), questions, (args->>'seconds')::integer, (args->>'opens')::timestamptz, (args->>'closes')::timestamptz)
    ON CONFLICT (grade, stream_key) DO UPDATE SET
      title = EXCLUDED.title,
      questions = EXCLUDED.questions,
      seconds_per_question = EXCLUDED.seconds_per_question,
      opens = EXCLUDED.opens,
      closes = EXCLUDED.closes
    WHERE public.sch_live_papers.opens IS NULL OR public.sch_live_papers.opens > clock_timestamp();

    IF NOT FOUND THEN
      RAISE EXCEPTION 'A live paper cannot be changed after it opens.';
    END IF;
    RETURN jsonb_build_object('ok', true);

  ELSIF operation = 'score' THEN
    IF args ? 'approveTeacher' AND (args->>'approveTeacher')::boolean = true AND NOT (args ? 'score') THEN
      SELECT a.teacher_score INTO target_score
      FROM public.sch_live_attempts a
      WHERE a.student_id = (args->>'student')::uuid AND a.grade = g AND a.stream_key = sk;
      IF target_score IS NULL THEN
        RAISE EXCEPTION 'Teacher has not entered a score for this submission yet.';
      END IF;
    ELSE
      IF jsonb_typeof(args->'score') IS DISTINCT FROM 'number' OR (args->>'score') !~ '^(100|[1-9]?[0-9])$' THEN
        RAISE EXCEPTION 'Enter a whole score from 0 to 100.';
      END IF;
      target_score := (args->>'score')::integer;
    END IF;

    IF char_length(COALESCE(args->>'note', '')) > 500 THEN
      RAISE EXCEPTION 'Admin review note must be 500 characters or fewer.';
    END IF;

    UPDATE public.sch_live_attempts a
    SET
      score = target_score,
      review_status = 'admin_approved',
      admin_reviewed_by = admin_id,
      admin_reviewed_at = clock_timestamp(),
      admin_review_note = NULLIF(btrim(COALESCE(args->>'note', '')), ''),
      finished_at = COALESCE(a.finished_at, a.ends_at),
      reason = COALESCE(a.reason, 'time')
    FROM public.sch_live_papers p
    WHERE a.grade = p.grade
      AND a.stream_key = p.stream_key
      AND p.closes <= clock_timestamp()
      AND a.student_id = (args->>'student')::uuid
      AND a.grade = g
      AND a.stream_key = sk;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'This attempt is not available for grading.';
    END IF;
    RETURN jsonb_build_object('ok', true, 'reviewStatus', 'admin_approved', 'score', target_score);

  ELSIF operation = 'award' THEN
    IF EXISTS (SELECT 1 FROM public.sch_live_papers WHERE opens IS NULL) THEN
      RAISE EXCEPTION 'Schedule every participating stream first. Some papers are still private drafts.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.sch_live_papers WHERE closes > clock_timestamp()) THEN
      RAISE EXCEPTION 'Wait until all scheduled class papers have closed.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.sch_live_attempts
      WHERE score IS NULL OR review_status <> 'admin_approved'
    ) THEN
      RAISE EXCEPTION 'Review and approve every submission in Admin Review before awarding the top 10.';
    END IF;

    SELECT array_agg(student_id) INTO winners FROM (
      SELECT student_id
      FROM public.sch_live_attempts
      WHERE public.sch_active_student(student_id)
      ORDER BY score DESC, (COALESCE(finished_at, ends_at) - started_at) ASC, student_id ASC
      LIMIT 10
    ) shortlist;

    IF winners IS NULL THEN
      RAISE EXCEPTION 'No eligible submissions to award.';
    END IF;

    UPDATE public.sch_live_attempts SET winner = true WHERE student_id = ANY(winners);

    INSERT INTO public.student_section_grants AS existing(student_id, sections, updated_by)
    SELECT w, ARRAY['tests']::text[], admin_id FROM unnest(winners) w
    ON CONFLICT (student_id) DO UPDATE SET
      sections = CASE
        WHEN 'tests' = ANY(existing.sections) THEN existing.sections
        ELSE array_append(existing.sections, 'tests')
      END,
      updated_by = admin_id,
      updated_at = clock_timestamp();

    UPDATE public.sch_live_state SET awarded_at = clock_timestamp() WHERE id;
    RETURN jsonb_build_object('ok', true, 'awarded', cardinality(winners));
  END IF;

  RAISE EXCEPTION 'Unknown action.';
END;
$$;

REVOKE ALL ON FUNCTION public.sch_live_manage(text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sch_live_manage(text, jsonb, uuid) TO service_role;

-- 6. Make public intake re-submittable when unverified (within rate limits)
CREATE OR REPLACE FUNCTION public.sch_intake_submit(address text, name text, chosen_class uuid, chosen_stream text, reason text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  chosen record;
  result uuid;
BEGIN
  SELECT * INTO chosen FROM public.sch_intake_tracks WHERE class_id = chosen_class AND stream_key = chosen_stream;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This exam is no longer accepting applications.';
  END IF;

  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = address)
     OR EXISTS (SELECT 1 FROM public.roster WHERE lower(email) = address) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.sch_public_applications AS a(email, full_name, class_id, grade, stream_key, motivation)
  VALUES (address, name, chosen.class_id, chosen.grade, chosen.stream_key, reason)
  ON CONFLICT (email) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    class_id = EXCLUDED.class_id,
    grade = EXCLUDED.grade,
    stream_key = EXCLUDED.stream_key,
    motivation = EXCLUDED.motivation,
    created_at = clock_timestamp(),
    id = gen_random_uuid()
  WHERE a.status = 'unverified'
  RETURNING id INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.sch_intake_submit(text, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sch_intake_submit(text, text, uuid, text, text) TO service_role;

-- 7. Defense-in-depth RLS policies blocking direct client mutations on live scholarship tables
--    (Privileges remain revoked for anon/authenticated; these policies provide a second barrier.)
DROP POLICY IF EXISTS "sch_live_attempts_no_direct_client_writes" ON public.sch_live_attempts;
CREATE POLICY "sch_live_attempts_no_direct_client_writes"
  ON public.sch_live_attempts AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "sch_live_papers_no_direct_client_writes" ON public.sch_live_papers;
CREATE POLICY "sch_live_papers_no_direct_client_writes"
  ON public.sch_live_papers AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "sch_live_state_no_direct_client_writes" ON public.sch_live_state;
CREATE POLICY "sch_live_state_no_direct_client_writes"
  ON public.sch_live_state AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS "sch_section_grants_no_direct_client_writes" ON public.student_section_grants;
CREATE POLICY "sch_section_grants_no_direct_client_writes"
  ON public.student_section_grants AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

NOTIFY pgrst, 'reload schema';

COMMIT;
