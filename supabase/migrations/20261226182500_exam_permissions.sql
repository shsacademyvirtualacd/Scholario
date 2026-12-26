-- Existing rows and IDs are not rewritten. Ordinary papers and answer writes
-- go through verified Worker routes; written assessment records remain API-only.
BEGIN;
ALTER TABLE public.tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.test_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tests, public.test_submissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.tests, public.test_submissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tests, public.test_submissions TO service_role;

-- Remove all previous permissive policies, including unnamed legacy all-users
-- policies. Preserve any existing restrictive policies, e.g. entitlement gate.
DO $$
DECLARE p record;
BEGIN
 FOR p IN SELECT tablename, policyname FROM pg_catalog.pg_policies
   WHERE schemaname='public' AND tablename IN ('tests','test_submissions')
     AND permissive='PERMISSIVE'
 LOOP
   EXECUTE pg_catalog.format('DROP POLICY %I ON public.%I',p.policyname,p.tablename);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.sch_exam_norm_board(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=''
AS $$
 SELECT CASE 
   WHEN v LIKE '%fbise%' OR v LIKE '%federal%' THEN 'fbise'
   WHEN v LIKE '%punjab%' OR v LIKE '%lahore%' OR v LIKE '%rawalpindi%' OR v LIKE '%faisalabad%' OR v LIKE '%multan%' OR v LIKE '%gujranwala%' THEN 'punjab'
   WHEN v LIKE '%sindh%' OR v LIKE '%karachi%' THEN 'sindh'
   WHEN v LIKE '%kpk%' OR v LIKE '%khyber%' OR v LIKE '%peshawar%' THEN 'kpk'
   WHEN v LIKE '%balochistan%' OR v LIKE '%quetta%' THEN 'balochistan'
   WHEN v LIKE '%olevel%' OR v LIKE '%o level%' THEN 'olevel'
   WHEN v LIKE '%alevel%' OR v LIKE '%a level%' THEN 'alevel'
   WHEN v LIKE '%ielts%' THEN 'ielts'
   ELSE btrim(regexp_replace(v,'\s+board$','')) END
 FROM (SELECT regexp_replace(lower(btrim(coalesce(p_value,''))), '[_[:space:]-]+', ' ', 'g') v) q
$$;
CREATE OR REPLACE FUNCTION public.sch_exam_board_matches(p_candidate text,p_board_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT coalesce(btrim(p_candidate),'') <> '' AND coalesce(btrim(p_board_id),'') <> '' AND (
   btrim(p_candidate)=btrim(p_board_id)
   OR public.sch_exam_norm_board(p_candidate)=public.sch_exam_norm_board(p_board_id)
   OR EXISTS (SELECT 1 FROM public.boards b WHERE b.id::text=p_board_id AND public.sch_exam_norm_board(b.name::text)=public.sch_exam_norm_board(p_candidate))
 )
$$;
CREATE OR REPLACE FUNCTION public.sch_exam_ordinary_test(p_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=''
AS $$ SELECT lower(coalesce(p_type,'')) IN ('pdf','image','doc') $$;
CREATE OR REPLACE FUNCTION public.sch_exam_ordinary_answer(p_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=''
AS $$ SELECT lower(coalesce(p_type,'')) IN ('pdf','image','doc') $$;

-- Exact scope: a linked teacher's offering (board/grade/subject/stream together,
-- not separately pooled) OR a specific admin-assigned schedule entry with the
-- corresponding paper and consistent scope. No name/email attribution fallback.
CREATE OR REPLACE FUNCTION public.sch_exam_staff_scope(p_paper jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_uid uuid:=auth.uid(); v_role text; v_teacher_ids uuid[];
 v_board text:=coalesce(nullif(p_paper->>'board',''),nullif(p_paper->>'board_id',''),'');
 v_grade text:=public.normalize_fbise_grade_sql(p_paper->>'grade');
 v_subject text:=lower(btrim(coalesce(p_paper->>'subject','')));
 v_stream text:=public.normalize_stream(p_paper->>'stream');
 v_has_import boolean; v_import_assigned boolean; v_legacy_assigned boolean;
BEGIN
 IF v_uid IS NULL THEN RETURN false; END IF;
 SELECT lower(btrim(p.role)) INTO v_role FROM public.profiles p WHERE p.id=v_uid;
 IF v_role IN ('admin','super_admin') THEN RETURN true; END IF;
 IF v_role IS DISTINCT FROM 'teacher' OR v_board='' OR v_grade='' OR v_subject='' THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.teachers WHERE user_id=v_uid) AND NOT EXISTS(
    SELECT 1 FROM public.teachers WHERE user_id=v_uid AND directory_archived_at IS NULL AND coalesce(is_active,true)) THEN RETURN false; END IF;
 SELECT array_prepend(v_uid,coalesce(array_agg(t.id),'{}'::uuid[])) INTO v_teacher_ids
   FROM public.teachers t WHERE t.user_id=v_uid
     AND t.directory_archived_at IS NULL AND coalesce(t.is_active,true);
 -- Explicit imported scheduling assignment takes precedence over a broad
 -- exact offering match, not just as a fallback. A second teacher in the same
 -- offering cannot inspect another explicitly assigned teacher's paper.
 SELECT nullif(p_paper->>'schedule_entry_id','') IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.test_schedule_entries s WHERE s.test_id=p_paper->>'id' OR s.linked_test_id=p_paper->>'id')
      OR EXISTS(SELECT 1 FROM public.fbise_schedule_entries s WHERE s.linked_test_id=p_paper->>'id')
 INTO v_has_import;
 SELECT EXISTS (SELECT 1 FROM public.test_schedule_entries s
    WHERE (s.test_id=p_paper->>'id' OR s.linked_test_id=p_paper->>'id' OR s.id::text=p_paper->>'schedule_entry_id')
    AND (nullif(p_paper->>'schedule_entry_id','') IS NULL OR p_paper->>'schedule_entry_id'=s.id::text)
    AND (s.teacher_id IS NOT NULL OR s.teacher_user_id IS NOT NULL)) INTO v_import_assigned;
 IF v_import_assigned THEN
 RETURN EXISTS(
  SELECT 1 FROM public.test_schedule_entries s
  WHERE (s.teacher_id=ANY(v_teacher_ids) OR s.teacher_user_id=v_uid)
    AND (s.teacher_id IS NULL OR s.teacher_id=ANY(v_teacher_ids))
    AND (s.teacher_user_id IS NULL OR s.teacher_user_id=v_uid)
    AND (s.linked_test_id=p_paper->>'id' OR s.test_id=p_paper->>'id')
    AND (s.linked_test_id IS NULL OR s.linked_test_id=p_paper->>'id')
    AND (s.test_id IS NULL OR s.test_id=p_paper->>'id')
    AND (nullif(p_paper->>'schedule_entry_id','') IS NULL OR p_paper->>'schedule_entry_id'=s.id::text)
    AND (public.sch_exam_board_matches(v_board,coalesce(nullif(s.board_id,''),s.board)) OR public.sch_exam_board_matches(coalesce(nullif(s.board_id,''),s.board),v_board))
    AND public.normalize_fbise_grade_sql(s.grade)=v_grade
    AND lower(btrim(s.subject))=v_subject
    AND (v_stream='general' OR public.normalize_stream(s.stream)=v_stream)
 );
 END IF;
 IF NOT v_has_import THEN
  SELECT EXISTS (SELECT 1 FROM public.test_sessions s WHERE s.test_id=p_paper->>'id' AND s.teacher_id IS NOT NULL) INTO v_legacy_assigned;
  IF v_legacy_assigned THEN
 RETURN EXISTS(
  SELECT 1 FROM public.test_sessions s
  WHERE s.test_id=p_paper->>'id' AND s.teacher_id=ANY(v_teacher_ids)
    AND (public.sch_exam_board_matches(v_board,coalesce(nullif(s.board_id,''),s.board)) OR public.sch_exam_board_matches(coalesce(nullif(s.board_id,''),s.board),v_board))
    AND public.normalize_fbise_grade_sql(s.grade)=v_grade
    AND lower(btrim(s.subject))=v_subject
    AND (v_stream='general' OR public.normalize_stream(s.stream)=v_stream)
 );

  END IF;
 END IF;
 IF (nullif(p_paper->>'teacher_id','') IS NULL AND nullif(p_paper->>'subject_teacher_id','') IS NULL
   OR p_paper->>'teacher_id'=ANY(v_teacher_ids::text[])
   OR p_paper->>'subject_teacher_id'=ANY(v_teacher_ids::text[])) AND EXISTS (
  SELECT 1 FROM public.class_offerings co
  JOIN public.classes c ON c.id=co.class_id
  JOIN public.subjects sub ON sub.id=co.subject_id
  LEFT JOIN public.streams st ON st.id=co.stream_id
  WHERE co.teacher_id=ANY(v_teacher_ids)
   AND public.sch_exam_board_matches(v_board,c.board_id::text)
   AND (nullif(p_paper->>'board_id','') IS NULL OR public.sch_exam_board_matches(p_paper->>'board_id',c.board_id::text))
   AND public.normalize_fbise_grade_sql(c.grade::text)=v_grade
   AND lower(btrim(sub.name::text))=v_subject
   AND (nullif(p_paper->>'offering_id','') IS NULL OR p_paper->>'offering_id'=co.id::text)
   AND (v_stream='general' OR (co.stream_id IS NOT NULL AND
      (v_stream=public.normalize_stream(st.name::text) OR p_paper->>'stream'=co.stream_id::text)))
 ) THEN RETURN true; END IF;
 RETURN false;
END $$;
CREATE OR REPLACE FUNCTION public.sch_exam_submission_read(p_test_id text,p_student_id uuid,p_type text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_uid uuid:=auth.uid(); v_role text; v_paper jsonb;
BEGIN
 IF v_uid IS NULL OR NOT public.sch_exam_ordinary_answer(p_type) THEN RETURN false; END IF;
 SELECT lower(btrim(p.role)) INTO v_role FROM public.profiles p WHERE p.id=v_uid;
 SELECT to_jsonb(t) INTO v_paper FROM public.tests t WHERE t.id=p_test_id;
 -- Never expose written/proctored answers disguised as ordinary file types.
 IF v_paper IS NOT NULL AND NOT public.sch_exam_ordinary_test(v_paper->>'file_type') THEN RETURN false; END IF;
 IF v_role='student' THEN RETURN p_student_id=v_uid; END IF;
 IF v_role IN ('admin','super_admin') THEN RETURN true; END IF;
 IF v_role='teacher' AND v_paper IS NOT NULL THEN RETURN public.sch_exam_staff_scope(v_paper); END IF;
 RETURN false;
END $$;

REVOKE ALL ON FUNCTION public.sch_exam_norm_board(text), public.sch_exam_board_matches(text,text), public.sch_exam_ordinary_test(text), public.sch_exam_ordinary_answer(text), public.sch_exam_staff_scope(jsonb), public.sch_exam_submission_read(text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sch_exam_ordinary_test(text), public.sch_exam_staff_scope(jsonb), public.sch_exam_submission_read(text,uuid,text) TO authenticated;

-- No direct paper SELECT for student: SELECT * would disclose answer-key
-- locations/instructions. Student metadata is returned by the Worker list.
DROP POLICY IF EXISTS scholario_section_tests ON public.tests;
CREATE POLICY scholario_section_tests ON public.tests AS RESTRICTIVE FOR ALL TO authenticated
 USING(public.my_profile_role() IN ('teacher','admin','super_admin') OR public.sch_student_section_allowed('tests'))
 WITH CHECK(public.my_profile_role() IN ('teacher','admin','super_admin') OR public.sch_student_section_allowed('tests'));
DROP POLICY IF EXISTS scholario_section_submissions ON public.test_submissions;
CREATE POLICY scholario_section_submissions ON public.test_submissions AS RESTRICTIVE FOR ALL TO authenticated
 USING(public.my_profile_role() IN ('teacher','admin','super_admin') OR public.sch_student_section_allowed('tests'))
 WITH CHECK(public.my_profile_role() IN ('teacher','admin','super_admin') OR public.sch_student_section_allowed('tests'));
CREATE POLICY sch_exam_staff_read ON public.tests FOR SELECT TO authenticated
 USING(public.sch_exam_ordinary_test(file_type) AND public.sch_exam_staff_scope(to_jsonb(tests)));
CREATE POLICY sch_exam_ordinary_submission_read ON public.test_submissions FOR SELECT TO authenticated
 USING(public.sch_exam_submission_read(test_id,student_id,file_type));

-- Also block arbitrary column grants left by earlier migrations, if any.
DO $$
DECLARE t text; cols text;
BEGIN
 FOREACH t IN ARRAY ARRAY['tests','test_submissions'] LOOP
  SELECT string_agg(quote_ident(column_name),',') INTO cols FROM information_schema.columns WHERE table_schema='public' AND table_name=t;
  EXECUTE format('REVOKE SELECT (%s),INSERT (%s),UPDATE (%s),REFERENCES (%s) ON public.%I FROM PUBLIC,anon,authenticated',cols,cols,cols,cols,t);
 END LOOP;
END $$;

-- SQL commit-time time guard complements the verified Worker actor check.
-- Does not rewrite prior submissions or restrict historical grade-only updates.
CREATE OR REPLACE FUNCTION public.sch_exam_due_at(p_value text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path=''
AS $$
BEGIN
 IF p_value IS NULL OR btrim(p_value)='' THEN RETURN NULL; END IF;
 IF p_value ~ '^\d{4}-\d{2}-\d{2}$' THEN
  RETURN ((p_value::date + 1)::timestamp AT TIME ZONE 'Asia/Karachi') - interval '1 millisecond';
 END IF;
 -- Legacy due_date strings without zone have always been rendered in PKT.
 IF p_value ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$' THEN
  RETURN p_value::timestamp AT TIME ZONE 'Asia/Karachi';
 END IF;
 RETURN p_value::timestamptz;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.sch_exam_schedule_scope(p_board text,p_grade text,p_subject text,p_stream text,
  q_board text,q_grade text,q_subject text,q_stream text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT public.sch_exam_norm_board(p_board)<>'' AND public.sch_exam_norm_board(q_board)<>'' AND
   (public.sch_exam_board_matches(p_board,q_board) OR public.sch_exam_board_matches(q_board,p_board))
   AND public.normalize_fbise_grade_sql(p_grade)<>'' 
   AND public.normalize_fbise_grade_sql(p_grade)=public.normalize_fbise_grade_sql(q_grade)
   AND lower(btrim(coalesce(p_subject,'')))<>'' AND lower(btrim(p_subject))=lower(btrim(q_subject))
   AND (public.normalize_stream(p_stream)='general' OR public.normalize_stream(p_stream)=public.normalize_stream(q_stream))
$$;

CREATE OR REPLACE FUNCTION public.sch_exam_student_stream_scope(p_student uuid,p_stream text,p_board text,p_grade text,p_subject text,p_offering uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.class_offerings o
  JOIN public.profiles pr ON pr.id=p_student AND pr.class_id=o.class_id
  JOIN public.classes c ON c.id=o.class_id
  JOIN public.subjects sub ON sub.id=o.subject_id
  LEFT JOIN public.streams st ON st.id=o.stream_id
  LEFT JOIN public.streams pst ON pst.id=pr.stream_id
  WHERE pr.role='student'
    AND (
      EXISTS(SELECT 1 FROM public.enrollments e WHERE e.student_id=p_student AND e.offering_id=o.id)
      OR lower(coalesce(pr.plan_type,'')) IN ('all','all_subjects')
      OR (lower(coalesce(pr.plan_type,''))='custom' AND EXISTS(
        SELECT 1 FROM unnest(coalesce(pr.subjects,'{}'::text[])) item WHERE lower(btrim(item))=lower(btrim(p_subject))))
    )
    AND pr.class_id=o.class_id
    AND (p_offering IS NULL OR p_offering=o.id)
    AND (pr.board_id IS NULL OR public.sch_exam_board_matches(p_board,pr.board_id))
    AND (coalesce(lower(pr.plan_type),'')<>'custom'
      OR EXISTS(SELECT 1 FROM unnest(coalesce(pr.subjects,'{}'::text[])) item WHERE lower(btrim(item))=lower(btrim(p_subject))))
    AND public.sch_exam_board_matches(p_board,c.board_id)
    AND public.normalize_fbise_grade_sql(c.grade)=public.normalize_fbise_grade_sql(p_grade)
    AND lower(btrim(sub.name))=lower(btrim(p_subject))
    AND (public.normalize_stream(p_stream)='general'
       OR public.normalize_stream(pst.name)=public.normalize_stream(p_stream)
       OR public.normalize_stream(pr.stream)=public.normalize_stream(p_stream)
       OR public.normalize_stream(st.name)=public.normalize_stream(p_stream)
       OR p_stream=o.stream_id::text OR p_stream=pr.stream_id::text)
    AND (public.normalize_stream(st.name)='general'
       OR public.normalize_stream(coalesce(nullif(pr.stream,''),pst.name))='general'
       OR public.normalize_stream(st.name)=public.normalize_stream(coalesce(nullif(pr.stream,''),pst.name)))
    AND (public.normalize_stream(p_stream)='general' OR public.normalize_stream(st.name)='general' OR public.normalize_stream(st.name)=public.normalize_stream(p_stream) OR p_stream=o.stream_id::text)
 )
$$;
CREATE OR REPLACE FUNCTION public.sch_exam_submission_time_allowed(p_id text,p_student uuid,p_now timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE p public.tests%ROWTYPE; v_has_import boolean;
BEGIN
 SELECT * INTO p FROM public.tests WHERE id=p_id;
 IF NOT FOUND OR NOT public.sch_exam_ordinary_test(p.file_type)
    OR lower(coalesce(p.status,'')) NOT IN ('','published','live')
    OR p.published_at IS NULL OR p.published_at>p_now
    OR NOT coalesce(p_now<=public.sch_exam_due_at(p.due_date),false)
    OR NOT public.sch_exam_student_stream_scope(p_student,p.stream,p.board,p.grade,p.subject,p.offering_id) THEN RETURN false; END IF;
 -- Imported schedule links or explicit declarations are authoritative over legacy sessions.
 SELECT p.schedule_entry_id IS NOT NULL OR EXISTS(
   SELECT 1 FROM public.test_schedule_entries s WHERE s.test_id=p.id OR s.linked_test_id=p.id)
   OR EXISTS(SELECT 1 FROM public.fbise_schedule_entries s WHERE s.linked_test_id=p.id)
 INTO v_has_import;
 IF v_has_import THEN
  RETURN EXISTS(
   SELECT 1 FROM public.test_schedule_entries s
   WHERE (s.test_id=p.id OR s.linked_test_id=p.id)
    AND (p.schedule_entry_id IS NULL OR p.schedule_entry_id=s.id)
    AND (s.test_id IS NULL OR s.test_id=p.id) AND (s.linked_test_id IS NULL OR s.linked_test_id=p.id)
    AND public.sch_exam_schedule_scope(p.board,p.grade,p.subject,p.stream,coalesce(nullif(s.board_id,''),s.board),s.grade,s.subject,s.stream)
    AND public.sch_exam_student_stream_scope(p_student,s.stream,p.board,p.grade,p.subject,p.offering_id)
    AND (nullif(to_jsonb(s)->>'class_id','') IS NULL OR EXISTS(
      SELECT 1 FROM public.profiles pr WHERE pr.id=p_student AND pr.class_id::text=to_jsonb(s)->>'class_id'))
    AND lower(coalesce(s.status,'')) IN ('published','live')
    AND lower(coalesce(s.setup_status,'')) NOT IN ('completed','overdue','closed','draft')
    AND (lower(coalesce(s.status,''))='live' OR lower(coalesce(s.setup_status,''))='live')
    AND coalesce(s.test_date,s.session_date) IS NOT NULL AND (s.test_date IS NULL OR s.session_date IS NULL OR s.test_date=s.session_date)
    AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL AND s.start_time<s.end_time
    AND (s.starts_at IS NULL OR s.starts_at=((coalesce(s.test_date,s.session_date)+s.start_time) AT TIME ZONE 'Asia/Karachi'))
    AND (s.ends_at IS NULL OR s.ends_at=((coalesce(s.test_date,s.session_date)+s.end_time) AT TIME ZONE 'Asia/Karachi'))
    AND p_now BETWEEN ((coalesce(s.test_date,s.session_date)+s.start_time) AT TIME ZONE 'Asia/Karachi') AND ((coalesce(s.test_date,s.session_date)+s.end_time) AT TIME ZONE 'Asia/Karachi')
  ) OR EXISTS(
   SELECT 1 FROM public.fbise_schedule_entries s
   WHERE s.linked_test_id=p.id AND (p.schedule_entry_id IS NULL OR p.schedule_entry_id=s.id)
    AND public.sch_exam_schedule_scope(p.board,p.grade,p.subject,p.stream,s.board_id,s.grade,s.subject,s.stream)
    AND public.sch_exam_student_stream_scope(p_student,s.stream,p.board,p.grade,p.subject,p.offering_id)
    AND (nullif(to_jsonb(s)->>'class_id','') IS NULL OR EXISTS(
      SELECT 1 FROM public.profiles pr WHERE pr.id=p_student AND pr.class_id::text=to_jsonb(s)->>'class_id'))
    AND lower(coalesce(s.status,'')) IN ('published','live')
    AND lower(coalesce(s.setup_status,'')) NOT IN ('completed','overdue','closed','draft')
    AND (lower(coalesce(s.status,''))='live' OR lower(coalesce(s.setup_status,''))='live')
    AND s.test_date IS NOT NULL AND s.start_time IS NOT NULL AND s.end_time IS NOT NULL AND s.start_time<s.end_time
    AND p_now BETWEEN ((s.test_date+s.start_time) AT TIME ZONE 'Asia/Karachi') AND ((s.test_date+s.end_time) AT TIME ZONE 'Asia/Karachi')
  );
 END IF;
 IF EXISTS(SELECT 1 FROM public.test_sessions s WHERE s.test_id=p.id) THEN
  RETURN EXISTS(SELECT 1 FROM public.test_sessions s
   WHERE s.test_id=p.id
    AND public.sch_exam_schedule_scope(p.board,p.grade,p.subject,p.stream,coalesce(nullif(s.board_id,''),s.board),s.grade,s.subject,s.stream)
    AND public.sch_exam_student_stream_scope(p_student,s.stream,p.board,p.grade,p.subject,p.offering_id)
    AND (nullif(to_jsonb(s)->>'class_id','') IS NULL OR EXISTS(
      SELECT 1 FROM public.profiles pr WHERE pr.id=p_student AND pr.class_id::text=to_jsonb(s)->>'class_id'))
    AND lower(coalesce(s.status,'')) IN ('published','live')
    AND s.starts_at IS NOT NULL AND s.ends_at IS NOT NULL AND s.starts_at<s.ends_at AND p_now BETWEEN s.starts_at AND s.ends_at);
 END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.sch_exam_guard_ordinary_submission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_writerole text; v_changed boolean;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.test_id IS DISTINCT FROM OLD.test_id OR NEW.student_id IS DISTINCT FROM OLD.student_id) THEN
  RAISE EXCEPTION 'Submission identity cannot be changed' USING ERRCODE='42501';
 END IF;
 IF NOT public.sch_exam_ordinary_answer(NEW.file_type) THEN RETURN NEW; END IF;
 SELECT lower(btrim(role)) INTO v_writerole FROM public.profiles WHERE id=NEW.student_id;
 IF TG_OP='INSERT' THEN v_changed:=true;
 ELSE v_changed:=(NEW.file_path,NEW.file_url,NEW.file_type,NEW.file_size_bytes,NEW.submitted_at) IS DISTINCT FROM
                 (OLD.file_path,OLD.file_url,OLD.file_type,OLD.file_size_bytes,OLD.submitted_at); END IF;
 IF v_changed THEN
   -- Serialize with edits to the authoritative paper and any currently linked
   -- schedule/session rows. Close-before-upload is rejected at actual DB time.
   PERFORM 1 FROM public.tests WHERE id=NEW.test_id FOR SHARE;
   PERFORM 1 FROM public.test_schedule_entries WHERE test_id=NEW.test_id OR linked_test_id=NEW.test_id FOR SHARE;
   PERFORM 1 FROM public.fbise_schedule_entries WHERE linked_test_id=NEW.test_id FOR SHARE;
   PERFORM 1 FROM public.test_sessions WHERE test_id=NEW.test_id FOR SHARE;
   IF v_writerole IS DISTINCT FROM 'student' OR NEW.status IS DISTINCT FROM 'submitted' OR
      NEW.marks_obtained IS NOT NULL OR NEW.graded_by IS NOT NULL OR NEW.graded_at IS NOT NULL OR NEW.teacher_feedback IS NOT NULL OR
      NEW.file_path IS NULL OR btrim(NEW.file_path)='' OR NEW.file_url IS NULL OR btrim(NEW.file_url)='' OR
      NEW.file_size_bytes IS NULL OR NEW.file_size_bytes<=0 OR
      NOT public.sch_exam_submission_time_allowed(NEW.test_id,NEW.student_id,clock_timestamp()) THEN
       RAISE EXCEPTION 'Submission unavailable or exam window is closed' USING ERRCODE='22023';
   END IF;
   IF TG_OP='UPDATE' AND OLD.status='graded' THEN
     RAISE EXCEPTION 'A graded answer cannot be replaced' USING ERRCODE='22023';
   END IF;
 END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.sch_exam_due_at(text),public.sch_exam_schedule_scope(text,text,text,text,text,text,text,text),public.sch_exam_student_stream_scope(uuid,text,text,text,text,uuid),public.sch_exam_submission_time_allowed(text,uuid,timestamptz),public.sch_exam_guard_ordinary_submission() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS sch_exam_ordinary_submission_guard ON public.test_submissions;
CREATE TRIGGER sch_exam_ordinary_submission_guard BEFORE INSERT OR UPDATE ON public.test_submissions
FOR EACH ROW EXECUTE FUNCTION public.sch_exam_guard_ordinary_submission();

-- Live metadata confirms zero ordinary student/test duplicate groups.
CREATE UNIQUE INDEX IF NOT EXISTS scholario_ordinary_answer_one_per_student_test
ON public.test_submissions(test_id,student_id) WHERE file_type IN ('pdf','image','doc');

-- Destructive force-delete RPC is only called by the authenticated/role-checked
-- Worker via service role. Anon and ordinary staff must not invoke it directly.
DO $$
BEGIN
 IF to_regprocedure('public.admin_force_delete_test(text)') IS NOT NULL THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.admin_force_delete_test(text) FROM PUBLIC,anon,authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.admin_force_delete_test(text) TO service_role';
 END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
