-- ============================================================================
-- Scholario: Remove MCQs Section — Safe, Re-Runnable Supabase Cleanup Script
-- ============================================================================
-- Safety guarantees:
--   1. Does NOT drop any tables or delete any existing rows/data.
--   2. Only drops the 5 unused RLS policies attached exclusively to
--      public.student_mcq_attempts so they cannot be queried via PostgREST.
--   3. Preserves shared tables (public.tests, public.test_submissions,
--      public.profiles) and shared helper functions (public.is_admin(),
--      public.is_teacher_assigned_to()).
--   4. Safe to run multiple times (idempotent via IF EXISTS checks).
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.student_mcq_attempts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "student_mcq_attempts_select_admin" ON public.student_mcq_attempts;
    DROP POLICY IF EXISTS "student_mcq_attempts_select_student" ON public.student_mcq_attempts;
    DROP POLICY IF EXISTS "student_mcq_attempts_select_teacher" ON public.student_mcq_attempts;
    DROP POLICY IF EXISTS "student_mcq_attempts_insert_student" ON public.student_mcq_attempts;
    DROP POLICY IF EXISTS "student_mcq_attempts_all_admin" ON public.student_mcq_attempts;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ============================================================================
-- OPTIONAL DESTRUCTIVE CLEANUP (COMMENTED OUT — DECIDE LATER)
-- ============================================================================
-- Uncomment and run ONLY if you are certain you no longer need historical
-- MCQ attempt records or legacy proctored MCQ test rows:
--
-- BEGIN;
--
-- -- 1. Permanently delete the standalone MCQ attempts table and all its rows:
-- DROP TABLE IF EXISTS public.student_mcq_attempts;
--
-- -- 2. (Optional) Remove legacy proctored MCQ rows stored inside public.tests
-- --    (also cascades any linked rows in public.test_submissions):
-- -- DELETE FROM public.tests WHERE file_type = 'mcq_proctored';
--
-- NOTIFY pgrst, 'reload schema';
--
-- COMMIT;
