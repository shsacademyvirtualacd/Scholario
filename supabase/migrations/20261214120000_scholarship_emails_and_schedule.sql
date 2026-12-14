-- ==============================================================================
-- SCHOLARIO: PUBLIC SCHOLARSHIP FLOW, PROVISIONING TRACKING & PKT TEST GATING
-- Migration: 20261214120000_scholarship_emails_and_schedule.sql
-- ==============================================================================

BEGIN;

-- 1. Extend scholarship_applications for logged-out applicants, email confirmation,
--    notification timestamps, and idempotent account provisioning.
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

-- Existing student-submitted applications are already from confirmed accounts
UPDATE public.scholarship_applications
SET
  email_confirmed = true,
  email_confirmed_at = COALESCE(email_confirmed_at, created_at)
WHERE student_id IS NOT NULL
  AND email_confirmed = false;

-- Block duplicate confirmed pending applications for the same email (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS idx_scholarship_apps_email_pending_confirmed
ON public.scholarship_applications (lower(applicant_email))
WHERE status = 'pending' AND email_confirmed = true;

CREATE INDEX IF NOT EXISTS idx_scholarship_apps_confirm_token
ON public.scholarship_applications (confirmation_token_hash)
WHERE confirmation_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scholarship_apps_email_lower
ON public.scholarship_applications (lower(applicant_email));

-- Tighten RLS policies so only authenticated owners (with non-null student_id) or admins access rows directly
DROP POLICY IF EXISTS "Students can view their own scholarship applications" ON public.scholarship_applications;
CREATE POLICY "Students can view their own scholarship applications"
  ON public.scholarship_applications FOR SELECT
  TO authenticated
  USING (
    (student_id IS NOT NULL AND student_id = (SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
  );

DROP POLICY IF EXISTS "Students can insert their own scholarship application" ON public.scholarship_applications;
CREATE POLICY "Students can insert their own scholarship application"
  ON public.scholarship_applications FOR INSERT
  TO authenticated
  WITH CHECK (
    (student_id IS NOT NULL AND student_id = (SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = (SELECT auth.uid()) AND role = 'admin'
    )
  );

-- 2. Service-role-only lookup helpers for exact, race-safe email account verification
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

  IF EXISTS (SELECT 1 FROM public.roster WHERE lower(email) = v_clean AND profile_id IS NOT NULL) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.scholario_find_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scholario_find_user_id_by_email(text) TO service_role;

REVOKE ALL ON FUNCTION public.scholario_email_has_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scholario_email_has_account(text) TO service_role;

-- 3. Add scholarship test visibility & PKT unlock timestamp to public.tests
ALTER TABLE public.tests
  ADD COLUMN IF NOT EXISTS is_scholarship_test BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_tests_scholarship_schedule
ON public.tests (is_scholarship_test, scheduled_at)
WHERE is_scholarship_test = true;

-- Enforce scholarship approval + scheduled unlock time in Postgres RLS too
DROP POLICY IF EXISTS "tests_select_policy" ON public.tests;
CREATE POLICY "tests_select_policy"
  ON public.tests
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid()) AND p.role = 'admin'
    )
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

COMMIT;
