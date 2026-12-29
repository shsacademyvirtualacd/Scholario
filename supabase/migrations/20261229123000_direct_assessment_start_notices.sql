-- One pre-start alert per eligible student and direct timed paper. No reminders
-- after opening, no changes to class notifications, and no question contents.
BEGIN;
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK
  (type IN ('announcement','class_reminder','privacy','attendance_claim','attendance','test_start'));

CREATE OR REPLACE FUNCTION public.claim_direct_assessment_start_notices()
RETURNS TABLE(recipient uuid, notice_title text, notice_body text, notice_key text)
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
WITH clock_now AS (SELECT statement_timestamp() AS now_at),
papers AS MATERIALIZED (
  SELECT t.*, CASE WHEN t.due_date ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$'
     AND pg_catalog.pg_input_is_valid(t.due_date,'timestamp with time zone')
     THEN t.due_date::timestamptz END AS closes_at
  FROM public.tests t
  WHERE t.file_type IN ('pdf','image','doc')
    AND t.status='published' AND t.published_at IS NOT NULL AND t.file_path IS NOT NULL
    AND t.schedule_entry_id IS NULL AND t.duration_minutes BETWEEN 1 AND 1440
),
upcoming AS (
  SELECT p.*, p.closes_at - pg_catalog.make_interval(mins=>p.duration_minutes) AS starts_at
  FROM papers p CROSS JOIN clock_now n
  WHERE p.closes_at - pg_catalog.make_interval(mins=>p.duration_minutes)>n.now_at
    AND p.closes_at - pg_catalog.make_interval(mins=>p.duration_minutes)<=n.now_at+interval '5 minutes'
),
eligible AS (
  SELECT DISTINCT u.id AS test_id, p.id AS student_id,
    'Upcoming test: '||u.title AS title,
    'Starts '||pg_catalog.to_char(u.starts_at AT TIME ZONE 'Asia/Karachi','HH12:MI AM')||
    ' PKT · closes '||pg_catalog.to_char(u.closes_at AT TIME ZONE 'Asia/Karachi','HH12:MI AM')||' PKT.' AS body,
    'assessment-start:'||u.id||':'||p.id::text AS dedupe_key
  FROM upcoming u CROSS JOIN public.profiles p
  WHERE p.role='student'
    AND public.sch_exam_student_stream_scope(p.id,u.stream,coalesce(nullif(u.board_id,''),u.board),u.grade,u.subject,u.offering_id)
    AND EXISTS(SELECT 1 FROM public.roster r JOIN auth.users a ON a.id=p.id
      WHERE r.role='student' AND lower(r.email)=lower(a.email)
        AND (r.profile_id IS NULL OR r.profile_id=p.id)
        AND r.suspended IS NOT TRUE AND r.fee_suspended IS NOT TRUE AND r.awaiting_termination IS NOT TRUE)
    AND (EXISTS(SELECT 1 FROM public.fee_statuses f WHERE f.student_id=p.id AND f.status::text='paid')
      OR (statement_timestamp()>=timestamptz '2026-12-20 00:00:00+05'
        AND EXISTS(SELECT 1 FROM public.sch_live_attempts e WHERE e.student_id=p.id AND e.winner)
        AND EXISTS(SELECT 1 FROM public.student_section_grants g WHERE g.student_id=p.id AND 'tests'=any(g.sections))))
),
inserted AS (
  INSERT INTO public.notifications(recipient_id,user_id,type,title,message,body,url,is_read,dedupe_key)
  SELECT student_id,student_id,'test_start',title,body,body,'/student/tests',false,dedupe_key FROM eligible
  ON CONFLICT DO NOTHING
  RETURNING recipient_id,title,body,dedupe_key
)
SELECT recipient_id,title,body,dedupe_key FROM inserted;
$$;
REVOKE ALL ON FUNCTION public.claim_direct_assessment_start_notices() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_direct_assessment_start_notices() TO service_role;
COMMIT;
