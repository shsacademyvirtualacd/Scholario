-- Preserve existing finalized attendance and the historical slot-less claims.
-- Separate pending self claims from staff-confirmed attendance.
BEGIN;
ALTER TABLE public.attendance_claims DROP CONSTRAINT IF EXISTS unique_claim_per_session;
CREATE UNIQUE INDEX IF NOT EXISTS sch_attendance_claim_slot_unique
 ON public.attendance_claims(student_id,slot_id,session_date) WHERE slot_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS sch_attendance_claim_legacy_unique
 ON public.attendance_claims(offering_id,student_id,session_date) WHERE slot_id IS NULL;
CREATE INDEX IF NOT EXISTS sch_attendance_claim_pending_session
 ON public.attendance_claims(slot_id,session_date) WHERE status='pending';

-- The authenticated client may read under existing RLS; mutations are only
-- accepted through scoped, identity-derived RPCs (no supplied actor/status).
REVOKE INSERT, UPDATE, DELETE ON public.attendance_claims FROM anon, authenticated, PUBLIC;

CREATE OR REPLACE FUNCTION public.sch_attendance_staff_can_manage(p_slot_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
 SELECT coalesce(EXISTS(
  SELECT 1 FROM public.profiles p
  WHERE p.id=auth.uid() AND
   (p.role='admin' OR (p.role='teacher' AND EXISTS(
    SELECT 1 FROM public.class_slots s
    JOIN public.class_offerings o ON o.id=s.offering_id
    JOIN public.teachers t ON t.user_id=p.id
    WHERE s.id=p_slot_id AND t.is_active IS TRUE AND t.directory_archived_at IS NULL
      AND (CASE WHEN s.substitute_teacher_id IS NOT NULL
            THEN s.substitute_teacher_id IN (t.id,p.id)
            ELSE o.teacher_id IN (t.id,p.id) END)
   )))
 ),false)
$$;
REVOKE ALL ON FUNCTION public.sch_attendance_staff_can_manage(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sch_attendance_staff_can_manage(uuid) TO authenticated;

-- Correctly linked teachers may see exact final/claimed rows for their slots.
-- Existing student read and administrator policies are not removed.
DROP POLICY IF EXISTS sch_attendance_slot_staff_read ON public.attendance;
CREATE POLICY sch_attendance_slot_staff_read ON public.attendance
 FOR SELECT TO authenticated USING (public.sch_attendance_staff_can_manage(slot_id));
DROP POLICY IF EXISTS sch_attendance_claim_slot_staff_read ON public.attendance_claims;
CREATE POLICY sch_attendance_claim_slot_staff_read ON public.attendance_claims
 FOR SELECT TO authenticated USING (slot_id IS NOT NULL AND public.sch_attendance_staff_can_manage(slot_id));

CREATE OR REPLACE FUNCTION public.sch_claim_attendance(p_slot_id uuid, p_session_date date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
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
 IF NOT EXISTS(SELECT 1 FROM public.enrollments e WHERE e.student_id=actor AND e.offering_id=active_slot.offering_id) THEN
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
$$;
REVOKE ALL ON FUNCTION public.sch_claim_attendance(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sch_claim_attendance(uuid,date) TO authenticated;

CREATE OR REPLACE FUNCTION public.sch_record_attendance_batch(p_records jsonb)
RETURNS SETOF public.attendance
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $$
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
   IF NOT EXISTS(SELECT 1 FROM public.enrollments e WHERE e.student_id=item.student_id AND e.offering_id=active_slot.offering_id)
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
$$;
REVOKE ALL ON FUNCTION public.sch_record_attendance_batch(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sch_record_attendance_batch(jsonb) TO authenticated;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime' AND NOT puballtables)
     AND NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='attendance_claims') THEN
   ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_claims;
 END IF;
END $$;
COMMIT;
