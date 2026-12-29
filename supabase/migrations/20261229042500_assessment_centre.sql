-- Assessment Centre: use the existing secured schedule and paper identity for
-- all registered school/Cambridge academic offerings, not just FBISE.
-- This migration changes behavior only; no student data is removed by deployment.
BEGIN;
create or replace function public.fbise_validate_entry(e public.test_schedule_entries) returns void language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.boards b where b.id=e.board_id and b.id<>'ielts') or nullif(public.normalize_fbise_grade_sql(e.grade),'') is null
 or e.test_date is null or e.test_date is distinct from e.session_date or nullif(btrim(e.subject),'') is null
 or e.start_time is null or e.end_time is null or e.end_time<=e.start_time
 or (e.total_marks is not null and (e.total_marks<=0 or e.total_marks<>trunc(e.total_marks) or e.total_marks>10000))
 or (e.duration_minutes is not null and (e.duration_minutes<=0 or e.duration_minutes>extract(epoch from (e.end_time-e.start_time))/60))
 or (e.status<>'draft' and (e.total_marks is null or e.teacher_id is null or e.teacher_user_id is null))
 or e.status is null or e.status not in ('draft','published','live','closed')
 or e.setup_status is null or e.setup_status not in ('pending_setup','ready','live','completed','overdue')
 or e.phase is null or lower(regexp_replace(btrim(e.phase),'[[:space:]_-]+','_','g')) not in ('round_1','round_2','half_book','flp','sunday_test','custom')
 then raise exception 'Invalid schedule date, time, marks, scope or status' using errcode='22023'; end if;
 -- Verify the academic scope against actual registered offerings. The
 -- administrator can assign an active examiner without changing class staffing.
 if not exists(select 1 from public.class_offerings o
  join public.classes c on c.id=o.class_id join public.subjects s on s.id=o.subject_id
  left join public.streams st on st.id=o.stream_id
  where c.board_id=e.board_id and public.normalize_fbise_grade_sql(c.grade)=public.normalize_fbise_grade_sql(e.grade)
  and public.fbise_subject_key(s.name)=public.fbise_subject_key(e.subject)
  and public.normalize_stream(st.name)=public.normalize_stream(e.stream))
 then raise exception 'Choose a registered board, class, subject and stream offering' using errcode='22023';end if;
 if e.status<>'draft' and not exists(select 1 from public.teachers t
  join public.profiles p on p.id=t.user_id and p.role='teacher'
  where t.id=e.teacher_id and t.user_id=e.teacher_user_id and t.is_active and t.directory_archived_at is null)
 then raise exception 'A verified active examiner is required before scheduling' using errcode='22023';end if;
 if e.teacher_id is not null and not exists(select 1 from public.teachers t where t.id=e.teacher_id and coalesce(t.is_active,true) and t.directory_archived_at is null and (e.teacher_user_id is null or t.user_id=e.teacher_user_id))
 and not exists(select 1 from public.profiles p where p.id=e.teacher_id and p.role='teacher' and (e.teacher_user_id is null or e.teacher_user_id=p.id))
 then raise exception 'Teacher assignment is unverified' using errcode='22023';end if;
 if e.teacher_user_id is not null and not exists(select 1 from public.profiles p where p.id=e.teacher_user_id and p.role='teacher') then raise exception 'Teacher account is unverified' using errcode='22023';end if;
 if e.test_url is not null and e.test_url !~ '^https://[^[:space:]]+$' or e.material_url is not null and e.material_url !~ '^https://[^[:space:]]+$'
 then raise exception 'Invalid HTTPS URL' using errcode='22023';end if;
end $$;

create or replace function public.fbise_save_entry(p_id uuid,p_expected_updated_at timestamptz,p_patch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.test_schedule_entries; prior public.test_schedule_entries; r public.test_schedule_entries; mode text; actor uuid:=auth.uid(); admin boolean:=public.fbise_admin(); p public.tests; new_id text; canonical_teacher uuid; settings public.test_schedule_settings;
begin
 if actor is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if jsonb_typeof(p_patch)<>'object' then raise exception 'Invalid patch'; end if;
 if p_id is null then
  if not admin then raise exception 'Admin required' using errcode='42501';end if;
  lock table public.test_schedule_entries in share row exclusive mode;
  e:=jsonb_populate_record(null::public.test_schedule_entries,p_patch);
  e.id:=gen_random_uuid();e.board_id:=nullif(btrim(e.board_id),'');
  select b.name into e.board from public.boards b where b.id=e.board_id;
  e.session_date:=e.test_date;
  e.session_name:=coalesce(nullif(btrim(e.session_name),''),'General');e.phase_label:=coalesce(nullif(e.phase_label,''),'Scheduled Test');
  e.status:=coalesce(e.status,'draft');e.setup_status:='pending_setup';
  if e.batch_id is null and (e.test_date+e.start_time) at time zone 'Asia/Karachi'<=clock_timestamp() then raise exception 'New assessments must have a future start time' using errcode='22023';end if;
  if e.status not in ('draft','published') then raise exception 'New entries must be draft or published';end if;
  perform public.fbise_validate_entry(e);
  if exists(select 1 from public.test_schedule_entries x where public.fbise_key(x)=public.fbise_key(e)) then raise exception 'Duplicate schedule entry' using errcode='23505';end if;
  if e.batch_id is not null and not exists(select 1 from public.test_schedule_imports b where b.id=e.batch_id) then raise exception 'Invalid batch'; end if;
  insert into public.test_schedule_entries(id,batch_id,import_batch_id,board,board_id,session_name,session_date,test_date,grade,stream,phase,phase_label,subject,start_time,end_time,duration_minutes,total_marks,syllabus,instructions,teacher_id,teacher_user_id,teacher_name,setup_status,status,source_row_number,created_by,updated_by,source)
  values(e.id,e.batch_id,e.batch_id,e.board,e.board_id,e.session_name,e.session_date,e.test_date,e.grade,e.stream,e.phase,e.phase_label,e.subject,e.start_time,e.end_time,e.duration_minutes,e.total_marks,e.syllabus,e.instructions,e.teacher_id,e.teacher_user_id,e.teacher_name,'pending_setup',e.status,e.source_row_number,actor,actor,case when e.batch_id is not null then 'fbise_safe_import' else 'manual' end)
  returning * into e;
  return to_jsonb(e);
 end if;
 select * into prior from public.test_schedule_entries where id=p_id for update;
 if not found or p_expected_updated_at is null or prior.updated_at is distinct from p_expected_updated_at then raise exception 'Schedule changed. Refresh before saving.' using errcode='40001';end if;
 if not admin and (not public.fbise_teacher_assigned(prior) or not public.fbise_teacher_setup_open(prior)) then raise exception 'Teacher setup window or assignment denied' using errcode='42501';end if;
 mode:=p_patch->>'source_mode';
 if mode is null then
  if not admin then raise exception 'Teacher can only prepare a test source' using errcode='42501';end if;
  if exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('board_id','session_name','grade','stream','phase','phase_label','subject','test_date','start_time','end_time','duration_minutes','total_marks','syllabus','instructions','teacher_id','teacher_user_id','teacher_name','status','material_url','result_summary')) then raise exception 'Unsupported schedule fields';end if;
  e:=jsonb_populate_record(prior,p_patch);e.session_date:=e.test_date;
  select b.name into e.board from public.boards b where b.id=e.board_id;
  if prior.status in ('live','closed') or prior.setup_status in ('live','completed') then
   if (e.board_id,e.grade,e.stream,e.subject,e.test_date,e.start_time,e.end_time,e.total_marks,e.teacher_id,e.teacher_user_id,e.phase,e.session_name) is distinct from (prior.board_id,prior.grade,prior.stream,prior.subject,prior.test_date,prior.start_time,prior.end_time,prior.total_marks,prior.teacher_id,prior.teacher_user_id,prior.phase,prior.session_name) then raise exception 'Live or completed exam details cannot be changed';end if;
   if e.status not in (prior.status,'closed') then raise exception 'Cannot reopen an existing exam here';end if;
  end if;
  if e.status='live' and prior.status<>'live' then raise exception 'Publish from the verified test setup';end if;
  if prior.linked_test_id is not null or prior.test_id is not null or prior.paper_file_path is not null or prior.test_url is not null then
   if (e.board_id,e.grade,e.stream,e.subject,e.test_date,e.start_time,e.end_time,e.total_marks,e.teacher_id,e.teacher_user_id) is distinct from (prior.board_id,prior.grade,prior.stream,prior.subject,prior.test_date,prior.start_time,prior.end_time,prior.total_marks,prior.teacher_id,prior.teacher_user_id) then raise exception 'Prepared exam details are locked. Review the attached paper first.';end if;
  end if;
  perform public.fbise_validate_entry(e);
  update public.test_schedule_entries set board=e.board,board_id=e.board_id,session_name=e.session_name,grade=e.grade,stream=e.stream,phase=e.phase,phase_label=e.phase_label,subject=e.subject,test_date=e.test_date,session_date=e.session_date,start_time=e.start_time,end_time=e.end_time,duration_minutes=e.duration_minutes,total_marks=e.total_marks,syllabus=e.syllabus,instructions=e.instructions,teacher_id=e.teacher_id,teacher_user_id=e.teacher_user_id,teacher_name=e.teacher_name,status=e.status,material_url=e.material_url,result_summary=e.result_summary,setup_status=case when e.status='closed' then 'completed' else prior.setup_status end where id=p_id returning * into r;
  return to_jsonb(r);
 end if;
 if mode not in ('pdf','existing','link') or exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('source_mode','linked_test_id','test_url','paper_file_path','paper_file_url','material_url','instructions','setup_status','status')) then raise exception 'Unsupported test source';end if;
 if prior.status not in ('published','draft') or prior.setup_status in ('live','completed') then raise exception 'Live or completed papers cannot be replaced';end if;
 e:=jsonb_populate_record(prior,p_patch);
 e.status:=case when e.setup_status='live' then 'live' else 'published' end;
 if e.setup_status not in ('ready','live') then raise exception 'Invalid setup state';end if;
 perform public.fbise_validate_entry(e);
 if e.setup_status='live' then
  if not admin or prior.setup_status<>'ready' or statement_timestamp()<(e.test_date+e.start_time) at time zone 'Asia/Karachi' or statement_timestamp()>(e.test_date+e.end_time) at time zone 'Asia/Karachi' then raise exception 'Admin may publish a ready paper only during its exam window';end if;
  if (e.paper_file_path,e.linked_test_id,e.test_url) is distinct from (prior.paper_file_path,prior.linked_test_id,prior.test_url) and not (mode='pdf' and e.paper_file_path=prior.paper_file_path) then raise exception 'Prepare source before publishing';end if;
 elsif statement_timestamp()>=(e.test_date+e.start_time) at time zone 'Asia/Karachi' then raise exception 'Preparation window has closed';end if;
 if e.total_marks is null then raise exception 'Set exam marks before preparing paper';end if;
 new_id:='schedule-'||e.id::text;
 if mode='pdf' then
  if e.paper_file_path is null or split_part(e.paper_file_path,'/',1)<>e.id::text or not exists(select 1 from storage.objects o where o.bucket_id='test-papers' and o.name=e.paper_file_path) then raise exception 'PDF upload is not verified';end if;
  if prior.linked_test_id is not null and prior.linked_test_id<>new_id or prior.test_id is not null and prior.test_id<>new_id then raise exception 'Cannot replace existing linked assessment with a PDF';end if;
  select * into p from public.tests where id=new_id for update;
  if found and p.schedule_entry_id is distinct from e.id then raise exception 'Conflicting assessment ID';end if;
  if exists(select 1 from public.test_submissions s where s.test_id=new_id) then raise exception 'Paper already has answer submissions';end if;
  select t.id into canonical_teacher from public.teachers t where t.id=e.teacher_id or (e.teacher_id is null and e.teacher_user_id is not null and t.user_id=e.teacher_user_id) order by t.id limit 1;
  insert into public.tests(id,title,subject,grade,stream,board,board_id,teacher_id,subject_teacher_id,teacher_name,uploaded_by,file_url,file_path,file_type,total_marks,due_date,published_at,status,duration_minutes,schedule_entry_id,instructions)
  values(new_id,e.subject||' — '||e.test_date,e.subject,e.grade,coalesce(e.stream,'all'),e.board,e.board_id,canonical_teacher,canonical_teacher,e.teacher_name,actor,'/api/tests/view/'||new_id,'test-papers/'||e.paper_file_path,'pdf',e.total_marks,((e.test_date+e.end_time) at time zone 'Asia/Karachi')::text,clock_timestamp(),'published',e.duration_minutes,e.id,e.instructions)
  on conflict(id) do update set file_path=excluded.file_path,file_url=excluded.file_url,instructions=excluded.instructions
  where public.tests.schedule_entry_id=excluded.schedule_entry_id;
  e.linked_test_id:=new_id;e.test_id:=new_id;e.test_url:=null;e.paper_file_url:=null;
 elsif mode='existing' then
  select * into p from public.tests where id=e.linked_test_id for update;
  if not found or public.fbise_board_key(coalesce(p.board_id,p.board))<>public.fbise_board_key(e.board_id) or public.normalize_fbise_grade_sql(p.grade)<>public.normalize_fbise_grade_sql(e.grade)
     or public.fbise_subject_key(p.subject)<>public.fbise_subject_key(e.subject)
     or public.normalize_stream(p.stream) not in ('general',public.normalize_stream(e.stream))
     or (p.schedule_entry_id is not null and p.schedule_entry_id<>e.id)
     or p.file_type not in ('pdf','image','doc','short_question_proctored','long_question_proctored') or (p.file_type in ('pdf','image','doc') and p.file_path is null) or p.due_date is null or coalesce(p.status,'published')<>'published' or p.published_at is null
     or (p.schedule_entry_id is null and exists(select 1 from public.test_submissions s where s.test_id=p.id))
     or exists(select 1 from public.test_schedule_entries x where x.id<>e.id and (x.linked_test_id=p.id or x.test_id=p.id))
    then raise exception 'Paper does not match this exact schedule';end if;
  if not admin and not (p.teacher_id in (select public.ts_my_teacher_ids()) or p.subject_teacher_id in (select public.ts_my_teacher_ids()) or p.uploaded_by=actor or p.offering_id in(select o.id from public.class_offerings o where o.teacher_id in(select public.ts_my_teacher_ids()))) then raise exception 'Teacher cannot link another teacher paper';end if;
  if prior.linked_test_id is not null and prior.linked_test_id<>p.id or prior.test_id is not null and prior.test_id<>p.id then raise exception 'Cannot change linked assessment identity';end if;
  if (case when p.due_date ~ '^\d{4}-\d{2}-\d{2}$' then (p.due_date||'T23:59:59.999+05:00')::timestamptz when p.due_date ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$' then p.due_date::timestamp at time zone 'Asia/Karachi' else p.due_date::timestamptz end) < ((e.test_date+e.end_time) at time zone 'Asia/Karachi') then raise exception 'Linked paper deadline is earlier than the scheduled closing time';end if;
  update public.tests set schedule_entry_id=e.id where id=p.id and (schedule_entry_id is null or schedule_entry_id=e.id);
  e.test_id:=p.id;e.test_url:=null;e.paper_file_path:=null;e.paper_file_url:=null;
 elsif mode='link' then
  if e.test_url is null or e.test_url !~ '^https://[^[:space:]]+$' or prior.linked_test_id is not null or prior.test_id is not null then raise exception 'Invalid external link or existing linked assessment';end if;
  e.linked_test_id:=null;e.test_id:=null;e.paper_file_path:=null;e.paper_file_url:=null;
 end if;
 update public.test_schedule_entries set linked_test_id=e.linked_test_id,test_id=e.test_id,test_url=e.test_url,paper_file_path=e.paper_file_path,paper_file_url=null,material_url=e.material_url,instructions=e.instructions,setup_status=e.setup_status,status=e.status where id=p_id returning * into r;
 return to_jsonb(r);
end $$;

-- Internal validator remains unavailable to client roles; checked RPC only.
revoke all on function public.fbise_validate_entry(public.test_schedule_entries) from public,anon,authenticated;
revoke all on function public.fbise_save_entry(uuid,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.fbise_save_entry(uuid,timestamptz,jsonb) to authenticated;
COMMIT;
