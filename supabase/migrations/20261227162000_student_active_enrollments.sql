-- CANDIDATE. Apply only after isolated fixture tests, live dependency review and owner approval.
-- Additive columns. No historical rows are changed when this migration is installed.
BEGIN;
SET LOCAL search_path=public,pg_catalog;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.enrollments'::regclass AND contype='u' AND pg_get_constraintdef(oid)='UNIQUE (student_id, offering_id)') THEN RAISE EXCEPTION 'Enrollment uniqueness precondition not met'; END IF;
END $$;
ALTER TABLE public.enrollments ADD COLUMN IF NOT EXISTS retired_at timestamptz;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS admin_academic_plan_managed_at timestamptz;
CREATE INDEX IF NOT EXISTS sch_enrollment_active_student_offering ON public.enrollments(student_id,offering_id) WHERE retired_at IS NULL;
CREATE INDEX IF NOT EXISTS sch_enrollment_active_offering_student ON public.enrollments(offering_id,student_id) WHERE retired_at IS NULL;
-- Old browsers, admin directories, and direct RLS queries see only active membership.
ALTER TABLE public.enrollments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sch_enrollment_active_read ON public.enrollments;
CREATE POLICY sch_enrollment_active_read ON public.enrollments AS RESTRICTIVE FOR SELECT TO public USING (retired_at IS NULL);

-- Stored academic plans are owner-admin controlled. Students retain ordinary profile edits.
CREATE OR REPLACE FUNCTION public.sch_guard_admin_academic_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE privileged boolean:=coalesce(public.is_admin(),false) OR coalesce(auth.role(),'')='service_role';
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.admin_academic_plan_managed_at IS NOT NULL AND NOT privileged THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF NOT privileged AND (OLD.admin_academic_plan_managed_at IS DISTINCT FROM NEW.admin_academic_plan_managed_at OR (OLD.admin_academic_plan_managed_at IS NOT NULL AND ROW(OLD.id,OLD.role,OLD.board_id,OLD.class_id,OLD.stream_id,OLD.stream,OLD.plan_type,OLD.subjects) IS DISTINCT FROM ROW(NEW.id,NEW.role,NEW.board_id,NEW.class_id,NEW.stream_id,NEW.stream,NEW.plan_type,NEW.subjects))) THEN
  RAISE EXCEPTION 'School-assigned academic plan must be preserved' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sch_guard_admin_academic_profile() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS sch_guard_admin_academic_profile ON public.profiles;
CREATE TRIGGER sch_guard_admin_academic_profile BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sch_guard_admin_academic_profile();

-- Prevent stale clients, including prior self-enrollment/deletion RPCs, from changing managed or retired rows.
CREATE OR REPLACE FUNCTION public.sch_guard_enrollment_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE privileged boolean:=coalesce(public.is_admin(),false) OR coalesce(auth.role(),'')='service_role';
 old_managed boolean:=false;new_managed boolean:=false;
BEGIN
 IF NOT privileged THEN
  -- Serialize an old client's membership changes against the admin's profile lock.
  IF TG_OP<>'INSERT' THEN SELECT p.admin_academic_plan_managed_at IS NOT NULL INTO old_managed FROM public.profiles p WHERE p.id=OLD.student_id FOR UPDATE; END IF;
  IF TG_OP<>'DELETE' THEN SELECT p.admin_academic_plan_managed_at IS NOT NULL INTO new_managed FROM public.profiles p WHERE p.id=NEW.student_id FOR UPDATE; END IF;
 END IF;
 IF NOT privileged THEN
  IF old_managed OR new_managed THEN RAISE EXCEPTION 'School-assigned academic plan must be preserved' USING ERRCODE='42501'; END IF;
  IF TG_OP='INSERT' AND NEW.retired_at IS NOT NULL THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
  IF TG_OP='UPDATE' AND OLD.retired_at IS DISTINCT FROM NEW.retired_at THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
  IF TG_OP='DELETE' AND OLD.retired_at IS NOT NULL THEN RAISE EXCEPTION 'Historical enrollment cannot be removed' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
REVOKE ALL ON FUNCTION public.sch_guard_enrollment_lifecycle() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS sch_guard_enrollment_lifecycle ON public.enrollments;
CREATE TRIGGER sch_guard_enrollment_lifecycle BEFORE INSERT OR UPDATE OR DELETE ON public.enrollments FOR EACH ROW EXECUTE FUNCTION public.sch_guard_enrollment_lifecycle();

CREATE OR REPLACE FUNCTION public.sch_guard_managed_roster() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT (coalesce(public.is_admin(),false) OR coalesce(auth.role(),'')='service_role')
 AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=OLD.profile_id AND p.admin_academic_plan_managed_at IS NOT NULL)
 AND ROW(OLD.profile_id,OLD.role,OLD.class_ids) IS DISTINCT FROM ROW(NEW.profile_id,NEW.role,NEW.class_ids) THEN
  RAISE EXCEPTION 'School-assigned academic plan must be preserved' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sch_guard_managed_roster() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS sch_guard_managed_roster ON public.roster;
CREATE TRIGGER sch_guard_managed_roster BEFORE UPDATE ON public.roster FOR EACH ROW EXECUTE FUNCTION public.sch_guard_managed_roster();

-- Separate archive inspection only for verified administrators. No class URLs, student credentials or fee data returned.
CREATE OR REPLACE FUNCTION public.sch_admin_enrollment_history(p_student_id uuid) RETURNS SETOF public.enrollments
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT e.* FROM public.enrollments e WHERE coalesce(public.is_admin(),false) and e.student_id=p_student_id ORDER BY e.enrolled_at,e.id;
$$;
REVOKE ALL ON FUNCTION public.sch_admin_enrollment_history(uuid) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sch_admin_enrollment_history(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_student_roster_academics(p_roster_id text, p_expected_profile_id text, p_name text, p_board_id text, p_class_id text, p_stream_id text, p_plan_type text, p_subjects text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 r public.roster%rowtype;
 pr public.profiles%rowtype;
 cl public.classes%rowtype;
 st public.streams%rowtype;
 payload public.profiles%rowtype;
 roster_payload public.roster%rowtype;
 desired text[];
 chosen text[];
 matched text[];
 cnt integer;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 if nullif(btrim(p_name),'') is null or p_plan_type not in ('all','custom') or p_plan_type is null then raise exception 'Invalid student profile change'; end if;
 select * into strict r from public.roster where id=p_roster_id and role='student' for update;
 if r.profile_id is null or r.profile_id::text is distinct from p_expected_profile_id then raise exception 'Student roster/profile link changed'; end if;
 select * into strict pr from public.profiles where id=r.profile_id and role='student' for update;
 if not exists(select 1 from auth.users u where u.id=pr.id) then raise exception 'Link the existing sign-in account before changing academic enrollment'; end if;
 select * into strict cl from public.classes where id::text=p_class_id and board_id::text=p_board_id;
 if nullif(p_stream_id,'') is not null then
   select * into strict st from public.streams where id::text=p_stream_id and class_id=cl.id;
 end if;
 select coalesce(array_agg(distinct lower(btrim(x)) order by lower(btrim(x))),array[]::text[]) into chosen
 from unnest(coalesce(p_subjects,array[]::text[])) x where nullif(btrim(x),'') is not null;
 if (p_plan_type='custom' and cardinality(chosen)=0) or (p_plan_type='all' and cardinality(chosen)>0) then raise exception 'Invalid subject selection'; end if;
 -- Lock existing enrollments; retain their primary keys, dates and counters.
 perform 1 from public.enrollments where student_id=pr.id for update;
 -- Validate class/stream/subjects on the server. Stream-specific offerings and shared
 -- offerings are allowed only if the subject is mapped into the chosen stream.
 select coalesce(array_agg(distinct o.id::text order by o.id::text),array[]::text[]),
        coalesce(array_agg(distinct lower(btrim(s.name)) order by lower(btrim(s.name))),array[]::text[])
 into desired,matched
 from public.class_offerings o join public.subjects s on s.id=o.subject_id
 where o.class_id=cl.id
 and ((st.id is null and o.stream_id is null) or (st.id is not null and (o.stream_id=st.id or o.stream_id is null)
      and exists(select 1 from public.stream_subjects ss where ss.stream_id=st.id and ss.subject_id=o.subject_id)))
 and (p_plan_type='all' or lower(btrim(s.name))=any(chosen));
 if cardinality(desired)=0 or (p_plan_type='custom' and matched is distinct from chosen) then raise exception 'No complete eligible offering set for the selection'; end if;
 perform 1 from public.class_offerings where id::text=any(desired) order by id for share;
 -- Set difference, not delete/reinsert. Re-selecting an old offering reactivates the same UUID.
 update public.enrollments set retired_at=clock_timestamp()
 where student_id=pr.id and retired_at is null and not(offering_id::text=any(desired));
 update public.enrollments set retired_at=null
 where student_id=pr.id and retired_at is not null and offering_id::text=any(desired);
 insert into public.enrollments(student_id,offering_id,total_classes)
 select pr.id,o.id,48 from public.class_offerings o
 where o.id::text=any(desired)
 and not exists(select 1 from public.enrollments e where e.student_id=pr.id and e.offering_id=o.id)
 on conflict do nothing;
 if (select array_agg(distinct e.offering_id::text order by e.offering_id::text) from public.enrollments e where e.student_id=pr.id and e.retired_at is null) is distinct from desired then
   raise exception 'Active enrollment set was not confirmed';
 end if;
 -- jsonb_populate_record respects the existing column types (text/uuid/array).
 payload := jsonb_populate_record(null::public.profiles,jsonb_build_object(
 'full_name',btrim(p_name),'board_id',cl.board_id,'class_id',cl.id,'stream_id',st.id,
 'stream',coalesce(st.name,'General'),'plan_type',p_plan_type,
 'subjects',case when p_plan_type='custom' then to_jsonb(matched) else 'null'::jsonb end
 ));
 -- Use canonical display names rather than case-folded values.
 if p_plan_type='custom' then
   payload := jsonb_populate_record(payload,jsonb_build_object('subjects',
       (select jsonb_agg(v.name order by v.name) from (select distinct s.name
        from public.class_offerings o join public.subjects s on s.id=o.subject_id
        where o.id::text=any(desired)) v)));
 end if;
 roster_payload:=jsonb_populate_record(null::public.roster,jsonb_build_object('class_ids',jsonb_build_array(cl.id)));
 update public.profiles set full_name=payload.full_name,board_id=payload.board_id,class_id=payload.class_id,
 stream_id=payload.stream_id,stream=payload.stream,plan_type=payload.plan_type,subjects=payload.subjects,admin_academic_plan_managed_at=clock_timestamp()
 where id=pr.id and role='student';
 get diagnostics cnt=row_count;
 if cnt<>1 then raise exception 'Profile update not confirmed'; end if;
 update public.roster set full_name=payload.full_name,class_ids=roster_payload.class_ids
 where id=r.id and profile_id=pr.id and role='student';
 get diagnostics cnt=row_count;
 if cnt<>1 then raise exception 'Roster update not confirmed'; end if;
 if (select array_agg(distinct e.offering_id::text order by e.offering_id::text) from public.enrollments e where e.student_id=pr.id and e.retired_at is null) is distinct from desired then raise exception 'Enrollment verification after profile update failed'; end if;
 return jsonb_build_object('profile_id',pr.id,'offering_ids',desired,'saved',true);
end $function$;

CREATE OR REPLACE FUNCTION public.submit_ielts_writing(p_id uuid, p_prompt_id text, p_prompt_title text, p_prompt_category text, p_prompt_text text, p_student_response text, p_student_stream text, p_time_spent_seconds integer)
 RETURNS ielts_writing_submissions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare uid uuid:=auth.uid(); pr public.profiles%rowtype; out_row public.ielts_writing_submissions%rowtype;
 wc int;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select * into pr from public.profiles where id=uid and role='student';
 if pr.id is null or exists(select 1 from public.roster r where r.profile_id=uid and r.suspended is true)
 then raise exception 'Active student access required' using errcode='42501'; end if;
 if not (lower(coalesce(pr.board_id::text,''))='ielts'
   or exists(select 1 from public.classes c where c.id=pr.class_id and (lower(c.board_id::text)='ielts' or lower(c.grade::text)='ielts'))
   or exists(select 1 from public.enrollments e join public.class_offerings o on o.id=e.offering_id
     join public.classes c on c.id=o.class_id join public.subjects s on s.id=o.subject_id
     where e.retired_at is null and e.student_id=uid and (lower(c.board_id::text)='ielts' or lower(c.grade::text)='ielts' or lower(s.name) like '%ielts%')))
 then raise exception 'IELTS student access required' using errcode='42501'; end if;
 if p_id is null or nullif(btrim(p_prompt_id),'') is null or char_length(p_prompt_id)>200
   or nullif(btrim(p_prompt_title),'') is null or char_length(p_prompt_title)>500
   or nullif(btrim(p_prompt_category),'') is null or char_length(p_prompt_category)>200
   or nullif(btrim(p_prompt_text),'') is null or char_length(p_prompt_text)>20000
   or nullif(btrim(p_student_response),'') is null or char_length(p_student_response)>100000
   or p_student_stream is null or p_student_stream not in ('Academic','General Training')
   or p_time_spent_seconds is null or p_time_spent_seconds<0 or p_time_spent_seconds>604800
 then raise exception 'Invalid writing response or prompt'; end if;
 wc:=cardinality(regexp_split_to_array(btrim(p_student_response),'[[:space:]]+'));
 if wc<10 then raise exception 'At least ten words are required'; end if;
 insert into public.ielts_writing_submissions(id,student_id,student_name,student_email,student_stream,prompt_id,prompt_title,prompt_category,prompt_text,student_response,word_count,time_spent_seconds)
 values(p_id,uid,coalesce(pr.full_name,'IELTS Student'),coalesce((select email from auth.users where id=uid),''),p_student_stream,p_prompt_id,p_prompt_title,p_prompt_category,p_prompt_text,p_student_response,wc,p_time_spent_seconds)
 on conflict (id) do nothing;
 select * into out_row from public.ielts_writing_submissions where id=p_id;
 if out_row.student_id is distinct from uid or out_row.prompt_id is distinct from p_prompt_id
   or out_row.prompt_text is distinct from p_prompt_text or out_row.prompt_title is distinct from p_prompt_title
   or out_row.prompt_category is distinct from p_prompt_category or out_row.student_stream is distinct from p_student_stream
   or out_row.student_response is distinct from p_student_response
 then raise exception 'Submission identifier conflict; no data overwritten' using errcode='23505'; end if;
 return out_row;
end $function$;

CREATE OR REPLACE FUNCTION public.send_class_reminders()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  karachi_now    timestamp;
  karachi_date   date;
  karachi_time   time;
  app_dow        integer;
  slot_row       RECORD;
  subject_label  text;
  time_label     text;
  day_label      text;
  day_names      text[] := ARRAY['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
BEGIN
  -- All comparisons in Asia/Karachi
  karachi_now  := now() AT TIME ZONE 'Asia/Karachi';
  karachi_date := karachi_now::date;
  karachi_time := karachi_now::time;

  -- Convert Postgres DOW (0=Sun) to app convention (0=Mon)
  app_dow := (EXTRACT(DOW FROM karachi_now)::integer + 6) % 7;

  -- Find class_slots where:
  --   1. day_of_week matches today (app convention)
  --   2. start_time is between 9 and 10 minutes from now (Karachi time)
  --   3. slot is not cancelled
  --   4. slot has an offering (needed to find students/teacher)
  --   5. No existing dedup log row for this (slot_id, today)
  FOR slot_row IN
    SELECT
      cs.id         AS slot_id,
      cs.offering_id,
      cs.start_time,
      cs.custom_title,
      co.teacher_id,
      s.name        AS subject_name,
      cs.room_or_link
    FROM class_slots cs
    JOIN class_offerings co ON cs.offering_id = co.id
    LEFT JOIN subjects s ON co.subject_id = s.id
    WHERE cs.day_of_week = app_dow
      AND cs.is_cancelled = false
      AND cs.offering_id IS NOT NULL
      AND cs.start_time - karachi_time BETWEEN interval '9 minutes' AND interval '10 minutes'
      AND NOT EXISTS (
        SELECT 1 FROM class_reminder_log crl
        WHERE crl.slot_id = cs.id AND crl.reminder_date = karachi_date
      )
  LOOP
    subject_label := COALESCE(slot_row.custom_title, slot_row.subject_name, 'Class');
    time_label    := to_char(slot_row.start_time, 'HH12:MI AM');
    day_label     := day_names[app_dow + 1]; -- arrays are 1-indexed

    -- Insert notification for every enrolled student for this offering
    INSERT INTO notifications (recipient_id, type, title, message, severity, is_read)
    SELECT
      e.student_id,
      'class_reminder',
      '🔔 ' || subject_label || ' starts at ' || time_label,
      'Your ' || subject_label || ' class is starting in ~10 minutes at ' || time_label
        || CASE WHEN slot_row.room_or_link IS NOT NULL
             THEN ' (' || slot_row.room_or_link || ')'
             ELSE '' END
        || '. Be ready!',
      'normal',
      false
    FROM enrollments e
    WHERE e.retired_at is null AND e.offering_id = slot_row.offering_id;

    -- Insert notification for the assigned teacher (if exists)
    IF slot_row.teacher_id IS NOT NULL THEN
      INSERT INTO notifications (recipient_id, type, title, message, severity, is_read)
      VALUES (
        slot_row.teacher_id,
        'class_reminder',
        '🔔 ' || subject_label || ' starts at ' || time_label,
        'Your ' || subject_label || ' class is starting in ~10 minutes at ' || time_label
          || CASE WHEN slot_row.room_or_link IS NOT NULL
               THEN ' (' || slot_row.room_or_link || ')'
               ELSE '' END
          || '.',
        'normal',
        false
      );
    END IF;

    -- Log to dedup table so this slot is never re-processed today
    INSERT INTO class_reminder_log (slot_id, reminder_date)
    VALUES (slot_row.slot_id, karachi_date);
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sch_claim_attendance(p_slot_id uuid, p_session_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
 actor uuid:=auth.uid(); active_slot public.class_slots%ROWTYPE;
 local_clock timestamp:=timezone('Asia/Karachi', statement_timestamp());
 final_row public.attendance%ROWTYPE; claim public.attendance_claims%ROWTYPE;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND role='student') THEN
  RAISE EXCEPTION 'Student access required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO active_slot FROM public.class_slots WHERE id=p_slot_id FOR SHARE;
 IF NOT FOUND OR active_slot.is_cancelled IS TRUE OR active_slot.is_deleted IS TRUE OR active_slot.offering_id IS NULL THEN
  RAISE EXCEPTION 'Active scheduled class required';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.enrollments e WHERE e.retired_at is null AND e.student_id=actor AND e.offering_id=active_slot.offering_id) THEN
  RAISE EXCEPTION 'You are not enrolled in this class' USING ERRCODE='42501';
 END IF;
 IF p_session_date IS NULL OR p_session_date<>local_clock::date OR
    active_slot.day_of_week IS DISTINCT FROM (extract(isodow FROM p_session_date)::int-1) THEN
  RAISE EXCEPTION 'Attendance is available on the scheduled class date only';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||'/'||p_slot_id::text||'/'||p_session_date::text,0));
 SELECT * INTO final_row FROM public.attendance WHERE student_id=actor AND slot_id=p_slot_id AND session_date=p_session_date;
 IF FOUND THEN RETURN to_jsonb(final_row); END IF;
 SELECT * INTO claim FROM public.attendance_claims WHERE student_id=actor AND slot_id=p_slot_id AND session_date=p_session_date;
 IF FOUND THEN
   IF claim.status<>'pending' THEN RAISE EXCEPTION 'This claim was already reviewed'; END IF;
 ELSE
   IF active_slot.start_time IS NULL OR active_slot.end_time IS NULL OR
      local_clock::time<active_slot.start_time OR local_clock::time>=active_slot.end_time THEN
      RAISE EXCEPTION 'Attendance can only be claimed during class';
   END IF;
   INSERT INTO public.attendance_claims(offering_id,slot_id,student_id,session_date,status,claimed_at)
     VALUES(active_slot.offering_id,p_slot_id,actor,p_session_date,'pending',statement_timestamp())
     RETURNING * INTO claim;
 END IF;
 RETURN jsonb_build_object('id',claim.id,'student_id',actor,'slot_id',p_slot_id,'session_date',p_session_date,
   'status','pending','marked_at',claim.claimed_at,'marked_by','student');
END;
$function$;

CREATE OR REPLACE FUNCTION public.sch_record_attendance_batch(p_records jsonb)
 RETURNS SETOF attendance
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE actor uuid:=auth.uid(); actor_role text; item record;
 active_slot public.class_slots%ROWTYPE; result_row public.attendance%ROWTYPE; reviewer uuid;
 expected_count int; now_pkt date:=timezone('Asia/Karachi',statement_timestamp())::date;
BEGIN
 SELECT role INTO actor_role FROM public.profiles WHERE id=actor;
 IF actor IS NULL OR actor_role IS NULL OR actor_role NOT IN ('admin','teacher') THEN
  RAISE EXCEPTION 'Teacher or administrator access required' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_records) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Attendance records must be an array'; END IF;
 expected_count:=jsonb_array_length(p_records);
 IF expected_count<1 OR expected_count>500 THEN RAISE EXCEPTION 'Attendance batch size must be 1 to 500'; END IF;
 IF (SELECT count(DISTINCT (r.student_id,r.slot_id,r.session_date)) FROM jsonb_to_recordset(p_records)
     AS r(student_id uuid,slot_id uuid,session_date date,status text))<>expected_count THEN
   RAISE EXCEPTION 'Duplicate attendance records';
 END IF;
 -- Consistent lock ordering prevents overlapping claim/review or batch races.
 FOR item IN SELECT * FROM jsonb_to_recordset(p_records)
     AS r(student_id uuid,slot_id uuid,session_date date,status text)
     ORDER BY student_id,slot_id,session_date LOOP
   IF item.student_id IS NULL OR item.slot_id IS NULL OR item.session_date IS NULL OR
      item.status IS NULL OR item.status NOT IN ('present','late','absent') OR item.session_date>now_pkt THEN
      RAISE EXCEPTION 'Invalid final attendance record';
   END IF;
   IF NOT public.sch_attendance_staff_can_manage(item.slot_id) THEN
      RAISE EXCEPTION 'This teacher is not assigned to the class' USING ERRCODE='42501';
   END IF;
   SELECT * INTO active_slot FROM public.class_slots WHERE id=item.slot_id FOR SHARE;
   IF NOT FOUND OR active_slot.is_cancelled IS TRUE OR active_slot.is_deleted IS TRUE OR
      active_slot.day_of_week IS DISTINCT FROM (extract(isodow FROM item.session_date)::int-1) THEN
      RAISE EXCEPTION 'Attendance requires an active scheduled class';
   END IF;
   IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=item.student_id AND p.role='student') THEN
      RAISE EXCEPTION 'Student record required';
   END IF;
   -- Current enrollment, or an existing historical attendance record that
   -- the permitted staff member needs to correct. No arbitrary new records.
   IF NOT EXISTS(SELECT 1 FROM public.enrollments e WHERE e.retired_at is null AND e.student_id=item.student_id AND e.offering_id=active_slot.offering_id)
      AND NOT EXISTS(SELECT 1 FROM public.attendance a WHERE a.student_id=item.student_id AND a.slot_id=item.slot_id AND a.session_date=item.session_date) THEN
      RAISE EXCEPTION 'Student is not enrolled in this class';
   END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(item.student_id::text||'/'||item.slot_id::text||'/'||item.session_date::text,0));
   reviewer:=NULL;
   IF actor_role='teacher' THEN
     SELECT t.id INTO reviewer FROM public.teachers t JOIN public.class_offerings o ON o.id=active_slot.offering_id
       WHERE t.user_id=actor AND t.is_active IS TRUE AND t.directory_archived_at IS NULL
         AND (CASE WHEN active_slot.substitute_teacher_id IS NOT NULL THEN active_slot.substitute_teacher_id IN(t.id,actor)
                  ELSE o.teacher_id IN(t.id,actor) END) ORDER BY t.id LIMIT 1;
     IF reviewer IS NULL THEN RAISE EXCEPTION 'Active teacher account required' USING ERRCODE='42501'; END IF;
   END IF;
   INSERT INTO public.attendance(student_id,slot_id,session_date,status,marked_at,marked_by)
    VALUES(item.student_id,item.slot_id,item.session_date,item.status,statement_timestamp(),actor_role)
    ON CONFLICT(student_id,slot_id,session_date) DO UPDATE SET
      status=excluded.status,marked_at=excluded.marked_at,marked_by=excluded.marked_by
    RETURNING * INTO result_row;
   UPDATE public.attendance_claims SET status=CASE WHEN item.status='absent' THEN 'rejected' ELSE 'approved' END,
      reviewed_by=reviewer,reviewed_at=statement_timestamp()
    WHERE student_id=item.student_id AND slot_id=item.slot_id AND session_date=item.session_date;
   RETURN NEXT result_row;
 END LOOP;
 RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION public.my_enrolled_offering_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  SELECT ARRAY(SELECT offering_id FROM public.enrollments WHERE student_id = auth.uid() and retired_at is null);
$function$;

CREATE OR REPLACE FUNCTION public.sch_session_center_core(action text, args jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 uid uuid := auth.uid();
 actor text;
 courses uuid[];
 labels jsonb;
 target public.session_papers%rowtype;
 staff boolean;
begin
 select p.role::text into actor from public.profiles p
 join auth.users u on u.id=p.id
 left join public.roster r on r.role::text=p.role::text and lower(r.email)=lower(u.email)
 and (r.profile_id is null or r.profile_id=p.id)
 where p.id=uid and (p.role::text='admin' or r.email is not null) and not coalesce(r.suspended,false)
 and (p.role::text <> 'student' or not coalesce(r.fee_suspended,false));
 if actor is null then raise exception 'No active session access'; end if;
 staff := actor in ('teacher','admin');
 select coalesce(array_agg(o.id),'{}'),coalesce(jsonb_object_agg(o.id,
 concat_ws(' · ',c.grade,s.name,st.name,t.full_name)), '{}')
 into courses,labels
 from public.class_offerings o join public.classes c on c.id=o.class_id
 join public.subjects s on s.id=o.subject_id
 left join public.streams st on st.id=nullif(to_jsonb(o)->>'stream_id','')::uuid
 left join public.teachers t on t.id=o.teacher_id
 where c.board_id='fbise' and c.grade in ('9','10','11') and (
 actor='admin' or (actor='teacher' and coalesce(t.is_active,true) and
 (o.teacher_id=uid or lower(t.email)=(select lower(email) from auth.users where id=uid)))
 or (actor='student' and exists(select 1 from public.enrollments e where e.retired_at is null and e.student_id=uid and e.offering_id=o.id)));
 if action='list' then
 return jsonb_build_object('staff',staff,'courses',labels,'now',clock_timestamp(),'papers',
 coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'course',p.course,'title',p.title,
 'opens',p.opens,'closes',p.closes,'saved',a.saved,'final',a.final,'feedback',a.feedback)
 order by p.opens) from public.session_papers p left join public.session_answers a
 on a.paper=p.id and a.student=uid where p.course=any(courses) OR (actor='student' AND a.student=uid AND (a.final OR clock_timestamp()>=p.closes))), '[]'));
 elsif action='publish' and staff and (args->>'course')::uuid=any(courses) then
 if (args->>'opens')::timestamptz <= clock_timestamp() then raise exception 'Choose a future opening time'; end if;
 insert into public.session_papers(course,title,opens,closes,body,pdf)
 values((args->>'course')::uuid,args->>'title',(args->>'opens')::timestamptz,
 (args->>'closes')::timestamptz,args->>'body',args->>'pdf');
 return 'true';
 end if;
 select * into target from public.session_papers where id=(args->>'id')::uuid and course=any(courses);
 if not found then raise exception 'Paper unavailable'; end if;
 if action='cancel' and staff then
 delete from public.session_papers where id=target.id and opens>clock_timestamp();
 if found then return 'true'; end if;
 elsif action='read' and (staff or clock_timestamp()>=target.opens and clock_timestamp()<target.closes) then
 return jsonb_build_object('body',target.body,'pdf',target.pdf,'answers',
 coalesce((select jsonb_agg(jsonb_build_object('student',a.student,'name',p.full_name,
 'answer',a.answer,'saved',a.saved,'feedback',a.feedback,'attached',a.pdf is not null))
 from public.session_answers a left join public.profiles p on p.id=a.student
 where a.paper=target.id and (case when staff then a.final or clock_timestamp()>=target.closes else a.student=uid end)), '[]'));
 elsif action='download' and staff then
 return (select to_jsonb(pdf) from public.session_answers where paper=target.id and student=(args->>'student')::uuid and (final or clock_timestamp()>=target.closes));
 elsif action='review' and staff then
 update public.session_answers set feedback=args->>'feedback' where paper=target.id and student=(args->>'student')::uuid and (final or clock_timestamp()>=target.closes);
 if found then return 'true'; end if;
 elsif action in ('save','submit') and actor='student' and clock_timestamp()>=target.opens and clock_timestamp()<target.closes then
 insert into public.session_answers as a(paper,answer,pdf,final)
 values(target.id,args->>'answer',args->>'pdf',action='submit')
 on conflict(paper,student) do update set answer=excluded.answer,pdf=coalesce(excluded.pdf,a.pdf),
 final=excluded.final,saved=clock_timestamp() where not a.final and clock_timestamp()<target.closes;
 if found then return 'true'; end if;
 end if;
 raise exception 'Action unavailable. Check the deadline and submission status.';
end $function$;

CREATE OR REPLACE FUNCTION public.sch_exam_student_stream_scope(p_student uuid, p_stream text, p_board text, p_grade text, p_subject text, p_offering uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS(
  SELECT 1 FROM public.class_offerings o
  JOIN public.profiles pr ON pr.id=p_student AND pr.class_id=o.class_id
  JOIN public.classes c ON c.id=o.class_id
  JOIN public.subjects sub ON sub.id=o.subject_id
  LEFT JOIN public.streams st ON st.id=o.stream_id
  LEFT JOIN public.streams pst ON pst.id=pr.stream_id
  WHERE pr.role='student'
    AND (pr.admin_academic_plan_managed_at IS NULL OR EXISTS(SELECT 1 FROM public.enrollments current_en WHERE current_en.student_id=p_student AND current_en.offering_id=o.id AND current_en.retired_at is null))
    AND (
      EXISTS(SELECT 1 FROM public.enrollments e WHERE e.retired_at is null AND e.student_id=p_student AND e.offering_id=o.id)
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
$function$;

CREATE OR REPLACE FUNCTION public.fbise_student_scope(e test_schedule_entries)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
select coalesce(auth.uid() is not null and public.my_profile_role()='student'
 and public.sch_student_section_allowed('tests')
 and exists(select 1 from public.profiles p join public.classes c on c.id=p.class_id
   where p.id=auth.uid() and public.fbise_board_key(coalesce(c.board_id,p.board_id))=public.fbise_board_key(coalesce(e.board_id,e.board))
   and public.normalize_fbise_grade_sql(c.grade)=public.normalize_fbise_grade_sql(e.grade))
 and (public.normalize_stream(e.stream)='general' or public.normalize_stream(e.stream)=public.my_student_stream())
 and exists(select 1 from public.profiles p join public.class_offerings o on o.class_id=p.class_id join public.subjects s on s.id=o.subject_id
   left join public.streams st on st.id=o.stream_id
   where p.id=auth.uid() and public.fbise_subject_key(s.name)=public.fbise_subject_key(e.subject)
   and (p.admin_academic_plan_managed_at is null or exists(select 1 from public.enrollments current_en where current_en.student_id=p.id and current_en.offering_id=o.id and current_en.retired_at is null))
   and (public.normalize_stream(e.stream)='general' or public.normalize_stream(st.name) in ('general',public.normalize_stream(e.stream)))
   and ((lower(coalesce(p.plan_type,'')) in ('all','all_subjects'))
     or (lower(coalesce(p.plan_type,''))='custom' and exists(select 1 from unnest(coalesce(p.subjects,'{}'::text[])) ps where public.fbise_subject_key(ps)=public.fbise_subject_key(e.subject)))
     or ((lower(coalesce(p.plan_type,'')) not in ('all','all_subjects','custom')) and exists(select 1 from public.enrollments en where en.retired_at is null and en.student_id=p.id and en.offering_id=o.id))))
,false)
$function$;

CREATE OR REPLACE FUNCTION public.ts_my_offering_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select e.offering_id from public.enrollments e where e.student_id=auth.uid() and e.retired_at is null
  union
  select co.id from public.class_offerings co
    join public.profiles p on p.class_id=co.class_id
    join public.subjects s on s.id=co.subject_id
   where p.id=auth.uid() and p.role='student' and p.admin_academic_plan_managed_at is null
     and not exists(select 1 from public.enrollments e where e.student_id=p.id)
     and (co.stream_id is null or co.stream_id=p.stream_id)
     and (lower(coalesce(p.plan_type,''))<>'custom' or exists(select 1 from unnest(coalesce(p.subjects,'{}'::text[])) chosen where lower(btrim(chosen))=lower(btrim(s.name))))
$function$;

CREATE OR REPLACE FUNCTION public.my_student_stream()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- Explicit admin selection, including General, is final.
  IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=v_uid AND p.admin_academic_plan_managed_at IS NOT NULL) THEN RETURN coalesce(v_stream,'general'); END IF;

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
$function$;

CREATE OR REPLACE FUNCTION public.complete_student_onboarding(p_student_id uuid, p_board_id text, p_class_id uuid, p_stream_id uuid DEFAULT NULL::uuid, p_full_name text DEFAULT 'Student'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_offering_ids uuid[];
  v_subject_ids uuid[];
  v_stream_name text;
  v_offering_id uuid;
BEGIN
  -- ══════════════════════════════════════════════════════════════════════
  -- GUARD 1: Impersonation check — caller must be the student themselves
  -- ══════════════════════════════════════════════════════════════════════
  IF auth.uid() IS NULL OR p_student_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Unauthorized: student ID does not match authenticated user.';
  END IF;
  if exists(select 1 from public.profiles p where p.id=p_student_id and p.admin_academic_plan_managed_at is not null) then raise exception 'School-assigned academic plan must be preserved'; end if;

  -- ══════════════════════════════════════════════════════════════════════
  -- 1. Resolve stream → subject IDs → offering IDs
  -- ══════════════════════════════════════════════════════════════════════
  IF p_stream_id IS NOT NULL THEN
    -- Get all subject IDs mapped to this stream
    v_subject_ids := ARRAY(
      SELECT subject_id FROM public.stream_subjects WHERE stream_id = p_stream_id
    );

    -- Find class offerings matching the class + those subjects
    v_offering_ids := ARRAY(
      SELECT id FROM public.class_offerings
      WHERE class_id = p_class_id AND subject_id = ANY(v_subject_ids)
    );
  ELSE
    v_offering_ids := ARRAY[]::uuid[];
  END IF;

  -- ══════════════════════════════════════════════════════════════════════
  -- 2. Resolve stream display name
  -- ══════════════════════════════════════════════════════════════════════
  IF p_stream_id IS NOT NULL THEN
    SELECT name INTO v_stream_name FROM public.streams WHERE id = p_stream_id;
  END IF;
  v_stream_name := COALESCE(v_stream_name, 'General');

  -- ══════════════════════════════════════════════════════════════════════
  -- 3. Upsert student profile
  --    GUARD 2: Preserves existing avatar_url and phone (set by OAuth)
  -- ══════════════════════════════════════════════════════════════════════
  INSERT INTO public.profiles (id, role, full_name, board_id, class_id, stream_id, stream, onboarding_complete)
  VALUES (
    p_student_id,
    'student',
    COALESCE(p_full_name, 'Student'),
    p_board_id,
    p_class_id,
    p_stream_id,
    v_stream_name,
    TRUE
  )
  ON CONFLICT (id) DO UPDATE
  SET
    board_id = EXCLUDED.board_id,
    class_id = EXCLUDED.class_id,
    stream_id = EXCLUDED.stream_id,
    stream = EXCLUDED.stream,
    full_name = COALESCE(NULLIF(EXCLUDED.full_name, 'Student'), profiles.full_name, EXCLUDED.full_name),
    onboarding_complete = TRUE;
  -- NOTE: avatar_url and phone are intentionally NOT touched here.
  -- They are set during Google OAuth login and must be preserved.

  -- ══════════════════════════════════════════════════════════════════════
  -- 4. Clear existing enrollments (clean slate for re-onboarding)
  -- ══════════════════════════════════════════════════════════════════════
  DELETE FROM public.enrollments WHERE student_id = p_student_id;

  -- ══════════════════════════════════════════════════════════════════════
  -- 5. Create new enrollments for every matched offering
  -- ══════════════════════════════════════════════════════════════════════
  IF array_length(v_offering_ids, 1) IS NOT NULL AND array_length(v_offering_ids, 1) > 0 THEN
    FOREACH v_offering_id IN ARRAY v_offering_ids
    LOOP
      INSERT INTO public.enrollments (student_id, offering_id, total_classes)
      VALUES (p_student_id, v_offering_id, 48);
    END LOOP;
  END IF;

  -- ══════════════════════════════════════════════════════════════════════
  -- 6. Ensure fee_statuses row exists (does NOT overwrite 'paid' status)
  -- ══════════════════════════════════════════════════════════════════════
  INSERT INTO public.fee_statuses (student_id, status)
  VALUES (p_student_id, 'unpaid')
  ON CONFLICT (student_id) DO NOTHING;

END;
$function$;

CREATE OR REPLACE FUNCTION public.update_roster_entry(p_roster_id text, p_class_ids jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_role text;
  v_email text;
  v_teacher_id uuid;
  v_class_id uuid;
  v_profile_id uuid;
  v_class_ids uuid[];
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied: Admin role required.';
  END IF;

  -- Get roster details
  SELECT role, email, profile_id INTO v_role, v_email, v_profile_id
  FROM public.roster
  WHERE id = p_roster_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Roster entry not found.';
  END IF;
  IF v_role='student' AND v_profile_id IS NOT NULL THEN RAISE EXCEPTION 'Use the verified academic plan editor for linked students'; END IF;

  -- Convert jsonb array to uuid[]
  v_class_ids := ARRAY(SELECT jsonb_array_elements_text(p_class_ids)::uuid);

  -- Update class_ids in roster
  UPDATE public.roster
  SET class_ids = v_class_ids
  WHERE id = p_roster_id;

  -- Apply live updates to current mappings
  IF v_role = 'student' THEN
    -- If already logged in (has profile), update/recreate their enrollments
    IF v_profile_id IS NOT NULL THEN
      -- Delete old enrollments
      DELETE FROM public.enrollments
      WHERE student_id = v_profile_id;

      -- Create new enrollments
      FOREACH v_class_id IN ARRAY v_class_ids
      LOOP
        INSERT INTO public.enrollments (student_id, offering_id, total_classes)
        VALUES (v_profile_id, v_class_id, 48);
      END LOOP;
    END IF;
  ELSIF v_role = 'teacher' THEN
    SELECT id INTO v_teacher_id
    FROM public.teachers
    WHERE email = v_email
    LIMIT 1;

    IF v_teacher_id IS NOT NULL THEN
      UPDATE public.class_offerings
      SET teacher_id = NULL
      WHERE teacher_id = v_teacher_id;

      FOREACH v_class_id IN ARRAY v_class_ids
      LOOP
        UPDATE public.class_offerings
        SET teacher_id = v_teacher_id
        WHERE id = v_class_id;
      END LOOP;
    END IF;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.scholario_assign_manual_student(p_student_id uuid, p_name text, p_offering_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_email text;
  v_plan jsonb;
  v_class uuid;
  v_subjects text[];
  v_count integer;
  v_classes integer;
  v_roster public.roster%ROWTYPE;
BEGIN
  IF EXISTS(SELECT 1 FROM public.profiles WHERE id=p_student_id AND admin_academic_plan_managed_at IS NOT NULL) THEN RAISE EXCEPTION 'School-assigned academic plan must be preserved'; END IF;
  SELECT lower(email), raw_app_meta_data->'scholario_manual_student_plan' INTO v_email, v_plan FROM auth.users WHERE id = p_student_id
    AND raw_app_meta_data->>'scholario_must_change_password' = 'true';
  IF v_email IS NULL OR v_plan IS NULL OR v_plan->'offeringIds' IS DISTINCT FROM to_jsonb(p_offering_ids) OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 2 AND 100
     OR COALESCE(array_length(p_offering_ids, 1), 0) NOT BETWEEN 1 AND 24 THEN
    RAISE EXCEPTION 'Invalid manual admission';
  END IF;

  SELECT count(*), count(DISTINCT o.class_id), min(o.class_id::text)::uuid,
         array_agg(DISTINCT s.name ORDER BY s.name)
    INTO v_count, v_classes, v_class, v_subjects
  FROM public.class_offerings o
  JOIN public.classes c ON c.id = o.class_id
  JOIN public.subjects s ON s.id = o.subject_id
  WHERE o.id = ANY(p_offering_ids);

  IF v_count <> array_length(p_offering_ids, 1) OR v_classes <> 1 OR v_class::text IS DISTINCT FROM v_plan->>'classId' OR v_subjects IS NULL THEN
    RAISE EXCEPTION 'Choose valid courses from one class';
  END IF;

  SELECT * INTO v_roster FROM public.roster WHERE email = v_email FOR UPDATE;
  IF FOUND THEN
    IF v_roster.role <> 'student' OR COALESCE(v_roster.suspended, false)
       OR COALESCE(v_roster.fee_suspended, false)
       OR (v_roster.profile_id IS NOT NULL AND v_roster.profile_id <> p_student_id) THEN
      RAISE EXCEPTION 'Roster entry is already linked or restricted';
    END IF;
  END IF;

  INSERT INTO public.profiles(id, role, full_name, class_id, subjects, plan_type, onboarding_complete)
  VALUES (p_student_id, 'student', btrim(p_name), v_class, (jsonb_populate_record(NULL::public.profiles, jsonb_build_object('subjects', v_subjects))).subjects, 'custom', false)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, class_id = EXCLUDED.class_id,
    subjects = EXCLUDED.subjects, plan_type = 'custom'
  WHERE profiles.role = 'student';
  IF NOT FOUND THEN RAISE EXCEPTION 'Account has another role'; END IF;

  IF v_roster.id IS NULL THEN
    INSERT INTO public.roster(id, email, full_name, role, class_ids, profile_id)
    VALUES(public.generate_unique_student_id(), v_email, btrim(p_name), 'student', ARRAY[v_class], p_student_id);
  ELSE
    UPDATE public.roster SET profile_id = p_student_id, class_ids = ARRAY[v_class]
    WHERE id = v_roster.id;
  END IF;
  INSERT INTO public.enrollments(student_id, offering_id, total_classes, enrolled_at)
    SELECT p_student_id, o.id, 0, now() FROM public.class_offerings o
    WHERE o.id = ANY(p_offering_ids)
      AND NOT EXISTS (SELECT 1 FROM public.enrollments e WHERE e.student_id = p_student_id AND e.offering_id = o.id);
  -- Never mark a student as paid; preserve any existing status.
  INSERT INTO public.fee_statuses(student_id, status) VALUES (p_student_id, 'unpaid')
    ON CONFLICT (student_id) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_class_link_or_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_teacher_name text := 'Teacher';
  v_batch_name   text := COALESCE(NEW.batch, 'All Students');
  v_subject_name text := COALESCE(NEW.subject, 'Live Class');
  v_class_url    text := COALESCE(NEW.class_link, '/student/schedule');
  v_student_rec  RECORD;
  v_admin_rec    RECORD;
BEGIN
  IF (
    (COALESCE(OLD.class_link, '') = '' AND COALESCE(NEW.class_link, '') <> '')
    OR
    (COALESCE(OLD.status, '') <> 'live' AND NEW.status = 'live')
  ) THEN

    IF NEW.teacher_id IS NOT NULL THEN
      SELECT full_name INTO v_teacher_name
      FROM public.profiles
      WHERE id = NEW.teacher_id;
      IF v_teacher_name IS NULL OR v_teacher_name = '' THEN
        v_teacher_name := 'Your Instructor';
      END IF;
    END IF;

    -- a) Notify Enrolled Students
    FOR v_student_rec IN
      SELECT p.id AS student_id
      FROM public.profiles p
      WHERE p.role = 'student'
        AND ((p.admin_academic_plan_managed_at is null and lower(coalesce(p.plan_type,''))<>'custom') OR EXISTS(SELECT 1 FROM public.enrollments en JOIN public.class_offerings off ON off.id=en.offering_id JOIN public.subjects sub ON sub.id=off.subject_id LEFT JOIN public.teachers t ON t.id=off.teacher_id WHERE en.retired_at is null and en.student_id=p.id AND lower(btrim(sub.name))=lower(btrim(v_subject_name)) AND (off.teacher_id=NEW.teacher_id OR t.user_id=NEW.teacher_id)))
        AND (
          v_batch_name = 'All Students'
          OR p.grade = v_batch_name
          OR p.class_id::text = v_batch_name
          OR (p.stream IS NOT NULL AND p.stream = v_batch_name)
          OR EXISTS (
            SELECT 1 FROM public.enrollments e
            JOIN public.class_offerings co ON e.offering_id = co.id
            JOIN public.subjects s ON co.subject_id = s.id
            WHERE e.retired_at is null AND e.student_id = p.id AND s.name ILIKE ('%' || v_subject_name || '%')
          )
        )
    LOOP
      INSERT INTO public.notifications (
        user_id,
        recipient_id,
        title,
        body,
        message,
        type,
        url,
        is_read
      ) VALUES (
        v_student_rec.student_id,
        v_student_rec.student_id,
        v_subject_name || ' Class Started',
        'Your ' || v_subject_name || ' class with ' || v_teacher_name || ' has started. Tap to join.',
        'Your ' || v_subject_name || ' class with ' || v_teacher_name || ' has started. Tap to join.',
        'class_started',
        v_class_url,
        false
      );
    END LOOP;

    -- b) Notify All Admins
    FOR v_admin_rec IN
      SELECT id AS admin_id FROM public.profiles WHERE role = 'admin'
    LOOP
      INSERT INTO public.notifications (
        user_id,
        recipient_id,
        title,
        body,
        message,
        type,
        url,
        is_read
      ) VALUES (
        v_admin_rec.admin_id,
        v_admin_rec.admin_id,
        'Live Class: ' || v_subject_name,
        v_teacher_name || ' has started ' || v_subject_name || ' class for ' || v_batch_name || '.',
        v_teacher_name || ' has started ' || v_subject_name || ' class for ' || v_batch_name || '.',
        'admin_live_alert',
        '/admin/schedule',
        false
      );
    END LOOP;

  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_teacher_link_added_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_teacher_name text := 'Instructor';
  v_subject_name text := 'Class';
  v_batch_name   text := 'All Students';
  v_class_id     uuid;
  v_class_link   text;
  v_student_rec  RECORD;
  v_admin_rec    RECORD;
  v_en_msg       text;
  v_ur_msg       text;
  v_combined_msg text;
  v_today_date   date;
BEGIN
  -- Check if class_link was added (empty to non-empty)
  IF (COALESCE(OLD.class_link, '') = '' AND COALESCE(NEW.class_link, '') <> '') THEN
    v_class_id   := NEW.id;
    v_class_link := NEW.class_link;
    v_today_date := (now() AT TIME ZONE 'Asia/Karachi')::date;
    v_subject_name := COALESCE(NEW.subject, 'Class');
    v_batch_name   := COALESCE(NEW.batch, 'All Students');

    -- Resolve teacher name
    IF NEW.teacher_id IS NOT NULL THEN
      SELECT COALESCE(full_name, 'Teacher') INTO v_teacher_name
      FROM public.profiles
      WHERE id = NEW.teacher_id;
    END IF;

    -- Formulate exact required message templates
    v_en_msg := v_teacher_name || ' added the link for ' || v_subject_name || ' class, join now';
    v_ur_msg := 'سر ' || v_teacher_name || ' نے ' || v_subject_name || ' کلاس کا لنک شامل کر دیا ہے، ابھی جوائن کریں';
    v_combined_msg := v_en_msg || chr(10) || v_ur_msg;

    -- 1) Instantly notify Admins
    FOR v_admin_rec IN
      SELECT id FROM public.profiles WHERE role = 'admin'
    LOOP
      INSERT INTO public.notifications (
        id,
        user_id,
        recipient_id,
        class_id,
        notify_date,
        type,
        title,
        body,
        message,
        url,
        is_read
      ) VALUES (
        gen_random_uuid(),
        v_admin_rec.id,
        v_admin_rec.id,
        v_class_id,
        v_today_date,
        'link_added',
        v_subject_name || ' Link Added',
        v_teacher_name || ' added the link for ' || v_subject_name || ' (' || v_batch_name || ').',
        v_teacher_name || ' added the link for ' || v_subject_name || ' (' || v_batch_name || ').',
        '/admin/schedule',
        false
      );
    END LOOP;

    -- 2) Instantly notify Enrolled Students of that class
    FOR v_student_rec IN
      SELECT id FROM public.profiles
      WHERE role = 'student'
        AND ((profiles.admin_academic_plan_managed_at is null and lower(coalesce(profiles.plan_type,''))<>'custom') OR EXISTS(SELECT 1 FROM public.enrollments en JOIN public.class_offerings off ON off.id=en.offering_id JOIN public.subjects sub ON sub.id=off.subject_id LEFT JOIN public.teachers t ON t.id=off.teacher_id WHERE en.retired_at is null and en.student_id=profiles.id AND lower(btrim(sub.name))=lower(btrim(v_subject_name)) AND (off.teacher_id=NEW.teacher_id OR t.user_id=NEW.teacher_id)))
        AND (
          v_batch_name = 'All Students'
          OR grade = v_batch_name
          OR class_id::text = v_batch_name
          OR EXISTS (
            SELECT 1 FROM public.enrollments e
            JOIN public.class_offerings co ON e.offering_id = co.id
            JOIN public.subjects s ON co.subject_id = s.id
            WHERE e.retired_at is null AND e.student_id = profiles.id AND s.name ILIKE ('%' || v_subject_name || '%')
          )
        )
    LOOP
      INSERT INTO public.notifications (
        id,
        user_id,
        recipient_id,
        class_id,
        notify_date,
        type,
        title,
        body,
        message,
        url,
        is_read
      ) VALUES (
        gen_random_uuid(),
        v_student_rec.id,
        v_student_rec.id,
        v_class_id,
        v_today_date,
        'link_added',
        v_subject_name || ' Link Added | کلاس لنک',
        v_combined_msg,
        v_combined_msg,
        v_class_link,
        false
      );
    END LOOP;

  END IF;

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_student_roster_academics(text,text,text,text,text,text,text,text[]) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_student_roster_academics(text,text,text,text,text,text,text,text[]) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
