-- Scholario FBISE: preserve rows; authenticated writes through checked RPCs.
-- No historical content or schedule is rewritten by this migration.
create or replace function public.fbise_admin() returns boolean language sql stable security definer set search_path='' as $$
select auth.uid() is not null and coalesce(public.my_profile_role() in ('admin','super_admin'),false)
$$;

create or replace function public.fbise_board_key(v text) returns text language sql stable security definer set search_path='' as $$
select case when lower(regexp_replace(coalesce((select b.name from public.boards b where b.id=v limit 1),v,''),'[^a-zA-Z0-9]','','g')) in ('fbise','federal','federalboard','federalboardofintermediateandsecondaryeducation') then 'fbise'
else lower(regexp_replace(coalesce((select b.name from public.boards b where b.id=v limit 1),v,''),'[^a-zA-Z0-9]','','g')) end
$$;
create or replace function public.fbise_subject_key(v text) returns text language sql immutable set search_path='' as $$
select lower(regexp_replace(btrim(coalesce(v,'')),'[^a-zA-Z0-9]','','g'))
$$;
create or replace function public.fbise_teacher_scope(e public.test_schedule_entries) returns boolean language sql stable security definer set search_path='' as $$
select coalesce(auth.uid() is not null and public.my_profile_role()='teacher' and not exists(select 1 from public.teachers t where t.user_id=auth.uid() and (not coalesce(t.is_active,true) or t.directory_archived_at is not null) and not exists(select 1 from public.teachers a where a.user_id=auth.uid() and coalesce(a.is_active,true) and a.directory_archived_at is null)) and (
  (e.teacher_user_id=auth.uid() and (e.teacher_id is null or e.teacher_id=auth.uid() or exists(select 1 from public.teachers t where t.id=e.teacher_id and t.user_id=auth.uid() and coalesce(t.is_active,true) and t.directory_archived_at is null)) or (e.teacher_user_id is null and (e.teacher_id=auth.uid() or e.teacher_id in (select t.id from public.teachers t where (t.user_id=auth.uid() or t.id=auth.uid()) and coalesce(t.is_active,true) and t.directory_archived_at is null))))
  or (e.teacher_user_id is null and e.teacher_id is null and exists(
    select 1 from public.class_offerings o
    join public.classes c on c.id=o.class_id
    join public.subjects s on s.id=o.subject_id
    left join public.streams st on st.id=o.stream_id
    where o.teacher_id in (select public.ts_my_teacher_ids())
      and public.fbise_board_key(c.board_id)=public.fbise_board_key(coalesce(e.board_id,e.board))
      and public.normalize_fbise_grade_sql(c.grade)=public.normalize_fbise_grade_sql(e.grade)
      and public.fbise_subject_key(s.name)=public.fbise_subject_key(e.subject)
      and (public.normalize_stream(e.stream)='general' or public.normalize_stream(st.name)=public.normalize_stream(e.stream))
  ))),false)
$$;
create or replace function public.fbise_student_scope(e public.test_schedule_entries) returns boolean language sql stable security definer set search_path='' as $$
select coalesce(auth.uid() is not null and public.my_profile_role()='student'
 and public.sch_student_section_allowed('tests')
 and exists(select 1 from public.profiles p join public.classes c on c.id=p.class_id
   where p.id=auth.uid() and public.fbise_board_key(coalesce(c.board_id,p.board_id))=public.fbise_board_key(coalesce(e.board_id,e.board))
   and public.normalize_fbise_grade_sql(c.grade)=public.normalize_fbise_grade_sql(e.grade))
 and (public.normalize_stream(e.stream)='general' or public.normalize_stream(e.stream)=public.my_student_stream())
 and exists(select 1 from public.profiles p join public.class_offerings o on o.class_id=p.class_id join public.subjects s on s.id=o.subject_id
   left join public.streams st on st.id=o.stream_id
   where p.id=auth.uid() and public.fbise_subject_key(s.name)=public.fbise_subject_key(e.subject)
   and (public.normalize_stream(e.stream)='general' or public.normalize_stream(st.name) in ('general',public.normalize_stream(e.stream)))
   and ((lower(coalesce(p.plan_type,'')) in ('all','all_subjects'))
     or (lower(coalesce(p.plan_type,''))='custom' and exists(select 1 from unnest(coalesce(p.subjects,'{}'::text[])) ps where public.fbise_subject_key(ps)=public.fbise_subject_key(e.subject)))
     or ((lower(coalesce(p.plan_type,'')) not in ('all','all_subjects','custom')) and exists(select 1 from public.enrollments en where en.student_id=p.id and en.offering_id=o.id))))
,false)
$$;
create or replace function public.fbise_is_open(e public.test_schedule_entries) returns boolean language sql stable set search_path='' as $$
select coalesce(e.status in ('published','live') and e.setup_status not in ('completed','overdue','closed','draft')
and (e.status='live' or e.setup_status='live') and e.test_date=e.session_date
and e.start_time is not null and e.end_time>e.start_time
and e.starts_at=(e.test_date+e.start_time) at time zone 'Asia/Karachi'
and e.ends_at=(e.test_date+e.end_time) at time zone 'Asia/Karachi'
and statement_timestamp()>=e.starts_at and statement_timestamp()<=e.ends_at,false)
$$;
create or replace function public.fbise_teacher_assigned(e public.test_schedule_entries) returns boolean language sql stable security definer set search_path='' as $$
select coalesce(auth.uid() is not null and public.my_profile_role()='teacher' and not exists(select 1 from public.teachers t where t.user_id=auth.uid() and (not coalesce(t.is_active,true) or t.directory_archived_at is not null) and not exists(select 1 from public.teachers a where a.user_id=auth.uid() and coalesce(a.is_active,true) and a.directory_archived_at is null)) and
 (e.teacher_user_id=auth.uid() and (e.teacher_id is null or e.teacher_id=auth.uid() or exists(select 1 from public.teachers t where t.id=e.teacher_id and t.user_id=auth.uid() and coalesce(t.is_active,true) and t.directory_archived_at is null)) or (e.teacher_user_id is null and (e.teacher_id=auth.uid() or e.teacher_id in (select t.id from public.teachers t where (t.user_id=auth.uid() or t.id=auth.uid()) and coalesce(t.is_active,true) and t.directory_archived_at is null)))),false)
$$;
create or replace function public.fbise_teacher_setup_open(e public.test_schedule_entries) returns boolean language sql stable security definer set search_path='' as $$
select coalesce(e.status='published' and e.setup_status in ('pending_setup','ready')
 and e.test_date=e.session_date and e.start_time is not null and e.end_time>e.start_time
 and statement_timestamp()<(e.test_date+e.start_time) at time zone 'Asia/Karachi'
 and exists(select 1 from public.test_schedule_settings s where s.id=1
   and (statement_timestamp() at time zone 'Asia/Karachi')::date>=e.test_date-s.window_days_before
   and (s.allow_sunday_override or extract(dow from statement_timestamp() at time zone 'Asia/Karachi')<>0)),false)
$$;

-- Public user clients cannot alter schedule records directly; trusted RPCs use
-- explicit allowlists and actor checks. Existing historical rows are unchanged.
revoke all on public.test_schedule_entries, public.test_schedule_imports, public.test_schedule_settings from public,anon;
revoke insert, update, delete, truncate on public.test_schedule_entries, public.test_schedule_imports, public.test_schedule_settings from public,authenticated;
revoke all on public.fbise_schedule_entries from public,anon,authenticated;
do $$ declare p record; begin
 for p in select policyname from pg_policies where schemaname='public' and tablename='test_schedule_entries' loop
  execute format('drop policy %I on public.test_schedule_entries',p.policyname);
 end loop;
end $$;
create policy fbise_admin_scope_read on public.test_schedule_entries for select to authenticated using (public.fbise_admin());
create policy fbise_teacher_scope_read on public.test_schedule_entries for select to authenticated using (status in ('published','live','closed') and public.fbise_teacher_scope(test_schedule_entries));

-- Keep public schedule details visible without exposing external links, PDF paths
-- or paper ids ahead of the exact manually published window.
create or replace function public.fbise_student_schedule() returns jsonb language sql stable security definer set search_path='' as $$
select coalesce(jsonb_agg(
 jsonb_build_object('id',e.id,'board_id',e.board_id,'session_name',e.session_name,
 'grade',e.grade,'stream',e.stream,'phase',e.phase,'phase_label',e.phase_label,
 'subject',e.subject,'test_date',e.test_date,'session_date',e.session_date,'starts_at',e.starts_at,'ends_at',e.ends_at,
 'start_time',e.start_time,'end_time',e.end_time,'duration_minutes',e.duration_minutes,'total_marks',e.total_marks,
 'syllabus',e.syllabus,'status',e.status,'setup_status',e.setup_status,'teacher_name',e.teacher_name,
 'result_summary',case when e.status='closed' or statement_timestamp()>e.ends_at then e.result_summary end) || case when public.fbise_is_open(e) then jsonb_build_object(
 'test_url',e.test_url,'linked_test_id',coalesce(e.linked_test_id,e.test_id),'instructions',e.instructions,
 'paper_file_path',null,'material_url',e.material_url) else 
 jsonb_build_object('test_url',null,'linked_test_id',null,'instructions',null,'paper_file_path',null,'material_url',null) end
 order by e.test_date,e.start_time,e.id),'[]'::jsonb)
from public.test_schedule_entries e
where e.status in ('published','live','closed') and public.fbise_student_scope(e)
$$;

-- Scope storage by the schedule entry UUID. No overwriting existing object
-- bytes, and only newly uploaded unreferenced objects can be removed.
create or replace function public.fbise_storage_scope(p_name text,p_write boolean) returns boolean language sql stable security definer set search_path='' as $$
select coalesce(exists(select 1 from public.test_schedule_entries e
 where split_part(p_name,'/',1)=e.id::text
 and (public.fbise_admin() or (public.fbise_teacher_assigned(e) and (not p_write or public.fbise_teacher_setup_open(e))))),false)
$$;
create or replace function public.fbise_storage_unreferenced(p_name text) returns boolean language sql stable security definer set search_path='' as $$
select not exists(select 1 from public.test_schedule_entries e where e.paper_file_path in (p_name,'test-papers/'||p_name))
and not exists(select 1 from public.tests t where t.file_path in (p_name,'test-papers/'||p_name))
$$;
drop policy if exists "test_papers: teacher admin insert" on storage.objects;
drop policy if exists "test_papers: teacher admin update" on storage.objects;
drop policy if exists "test_papers: teacher admin delete" on storage.objects;
drop policy if exists "test_papers: teacher admin select" on storage.objects;
drop policy if exists "test_papers: student select live own scope" on storage.objects;
drop policy if exists fbise_paper_scope_read on storage.objects;
drop policy if exists fbise_paper_scope_insert on storage.objects;
drop policy if exists fbise_paper_scope_delete on storage.objects;
create or replace function public.can_student_read_test_paper(p_object_name text) returns boolean language sql stable security definer set search_path='' as $$
select false -- students obtain bytes only through the authenticated Worker
$$;
create policy fbise_paper_scope_read on storage.objects for select to authenticated using(
 bucket_id='test-papers' and (public.fbise_admin() or public.fbise_storage_scope(name,false) ));
create policy fbise_paper_scope_insert on storage.objects for insert to authenticated with check(
 bucket_id='test-papers' and public.fbise_storage_scope(name,true));
create policy fbise_paper_scope_delete on storage.objects for delete to authenticated using(
 bucket_id='test-papers' and public.fbise_storage_scope(name,false) and public.fbise_storage_unreferenced(name)
 and (public.fbise_admin() or owner_id::text=auth.uid()::text));

-- Restrictive policies protect this bucket even if unrelated permissive
-- storage policies are later introduced. Other buckets stay unchanged.
drop policy if exists fbise_paper_restrict_anon on storage.objects;
drop policy if exists fbise_paper_restrict_select on storage.objects;
drop policy if exists fbise_paper_restrict_insert on storage.objects;
drop policy if exists fbise_paper_restrict_update on storage.objects;
drop policy if exists fbise_paper_restrict_delete on storage.objects;
create policy fbise_paper_restrict_anon on storage.objects as restrictive for all to anon using(bucket_id<>'test-papers') with check(bucket_id<>'test-papers');
create policy fbise_paper_restrict_select on storage.objects as restrictive for select to authenticated using(bucket_id<>'test-papers' or public.fbise_admin() or public.fbise_storage_scope(name,false));
create policy fbise_paper_restrict_insert on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'test-papers' or public.fbise_storage_scope(name,true));
create policy fbise_paper_restrict_update on storage.objects as restrictive for update to authenticated using(bucket_id<>'test-papers') with check(bucket_id<>'test-papers');
create policy fbise_paper_restrict_delete on storage.objects as restrictive for delete to authenticated using(bucket_id<>'test-papers' or (public.fbise_storage_scope(name,false) and public.fbise_storage_unreferenced(name) and (public.fbise_admin() or owner_id::text=auth.uid()::text)));

-- Replace old date/status normalization that invented constraint-invalid states.
create or replace function public.sync_test_schedule_dates() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' and new.test_date is distinct from old.test_date and new.session_date is not distinct from old.session_date then new.session_date:=new.test_date;
 elsif tg_op='UPDATE' and new.session_date is distinct from old.session_date and new.test_date is not distinct from old.test_date then new.test_date:=new.session_date;
 end if;
 new.test_date:=coalesce(new.test_date,new.session_date);
 new.session_date:=coalesce(new.session_date,new.test_date);
 if new.test_date is distinct from new.session_date then raise exception 'Schedule dates disagree'; end if;
 return new;
end $$;
-- All client writes now go through guarded RPCs. Keep trigger compatible with
-- trusted admin/service operations, allow only the already-authorized RPC write.
create or replace function public.ts_tse_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if auth.uid() is null or public.fbise_admin() then return new; end if;
 if not public.fbise_teacher_assigned(old) or not public.fbise_teacher_setup_open(old)
    or new.status is distinct from old.status
    or new.setup_status <> 'ready'
    or (new.session_name,new.grade,new.stream,new.board,new.session_date,new.phase,new.slot,new.subject,new.total_marks,new.syllabus,new.teacher_id,new.class_id,new.start_time,new.end_time,new.duration_minutes,new.result_status,new.source,new.import_batch_id,new.batch_id,new.board_id,new.test_date,new.teacher_user_id)
       is distinct from (old.session_name,old.grade,old.stream,old.board,old.session_date,old.phase,old.slot,old.subject,old.total_marks,old.syllabus,old.teacher_id,old.class_id,old.start_time,old.end_time,old.duration_minutes,old.result_status,old.source,old.import_batch_id,old.batch_id,old.board_id,old.test_date,old.teacher_user_id)
 then raise exception 'Teacher cannot change schedule or publish it' using errcode='42501'; end if;
 return new;
end $$;
create or replace function public.ts_tse_before_write() returns trigger language plpgsql security definer set search_path='' as $$
begin
 new.grade:=coalesce(public.ts_norm_grade(new.grade),new.grade);
 new.phase:=coalesce(public.ts_norm_phase(new.phase),new.phase);
 new.day_name:=to_char(new.session_date,'FMDay');
 new.add_test_opens_at:=(new.session_date-new.add_test_opens_days)::timestamp at time zone 'Asia/Karachi';
 new.add_test_due_at:=((new.session_date-new.add_test_due_days)::timestamp+interval '23 hours 59 minutes') at time zone 'Asia/Karachi';
 new.starts_at:=(new.session_date+new.start_time) at time zone 'Asia/Karachi';
 new.ends_at:=(new.session_date+new.end_time) at time zone 'Asia/Karachi';
 new.is_published:=new.status in ('published','live','closed');
 if new.is_published then new.published_at:=coalesce(new.published_at,clock_timestamp()); else new.published_at:=null; end if;
 new.updated_at:=clock_timestamp();
 if auth.uid() is not null then new.updated_by:=auth.uid(); end if;
 return new;
end $$;

create or replace function public.fbise_validate_entry(e public.test_schedule_entries) returns void language plpgsql set search_path='' as $$
begin
 if public.fbise_board_key(e.board_id)<>'fbise' or public.normalize_fbise_grade_sql(e.grade) not in ('9','10','11','12')
 or e.test_date is null or e.test_date is distinct from e.session_date or nullif(btrim(e.subject),'') is null
 or e.start_time is null or e.end_time is null or e.end_time<=e.start_time
 or (e.total_marks is not null and (e.total_marks<=0 or e.total_marks<>trunc(e.total_marks) or e.total_marks>10000))
 or (e.duration_minutes is not null and e.duration_minutes<=0)
 or e.status is null or e.status not in ('draft','published','live','closed')
 or e.setup_status is null or e.setup_status not in ('pending_setup','ready','live','completed','overdue')
 or e.phase is null or e.phase not in ('round_1','round_2','half_book','flp','sunday_test','custom')
 then raise exception 'Invalid schedule date, time, marks, scope or status' using errcode='22023'; end if;
 if e.teacher_id is not null and not exists(select 1 from public.teachers t where t.id=e.teacher_id and coalesce(t.is_active,true) and t.directory_archived_at is null and (e.teacher_user_id is null or t.user_id=e.teacher_user_id))
 and not exists(select 1 from public.profiles p where p.id=e.teacher_id and p.role='teacher' and (e.teacher_user_id is null or e.teacher_user_id=p.id))
 then raise exception 'Teacher assignment is unverified' using errcode='22023';end if;
 if e.teacher_user_id is not null and not exists(select 1 from public.profiles p where p.id=e.teacher_user_id and p.role='teacher') then raise exception 'Teacher account is unverified' using errcode='22023';end if;
 if e.test_url is not null and e.test_url !~ '^https://[^[:space:]]+$' or e.material_url is not null and e.material_url !~ '^https://[^[:space:]]+$'
 then raise exception 'Invalid HTTPS URL' using errcode='22023';end if;
end $$;
create or replace function public.fbise_key(e public.test_schedule_entries) returns text language sql stable set search_path='' as $$
select concat_ws('|',public.fbise_board_key(e.board_id),public.normalize_fbise_grade_sql(e.grade),public.normalize_stream(e.stream),public.fbise_subject_key(e.subject),e.test_date::text,lower(btrim(e.phase)),lower(btrim(e.session_name)))
$$;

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
  e.id:=gen_random_uuid();e.board_id:='fbise';e.board:='FBISE';e.session_date:=e.test_date;
  e.session_name:=coalesce(nullif(btrim(e.session_name),''),'General');e.phase_label:=coalesce(nullif(e.phase_label,''),'Scheduled Test');
  e.status:=coalesce(e.status,'draft');e.setup_status:='pending_setup';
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
  e:=jsonb_populate_record(prior,p_patch);e.session_date:=e.test_date;e.board:='FBISE';e.board_id:='fbise';
  if prior.status in ('live','closed') or prior.setup_status in ('live','completed') then
   if (e.grade,e.stream,e.subject,e.test_date,e.start_time,e.end_time,e.total_marks,e.teacher_id,e.teacher_user_id,e.phase,e.session_name) is distinct from (prior.grade,prior.stream,prior.subject,prior.test_date,prior.start_time,prior.end_time,prior.total_marks,prior.teacher_id,prior.teacher_user_id,prior.phase,prior.session_name) then raise exception 'Live or completed exam details cannot be changed';end if;
   if e.status not in (prior.status,'closed') then raise exception 'Cannot reopen an existing exam here';end if;
  end if;
  if e.status='live' and prior.status<>'live' then raise exception 'Publish from the verified test setup';end if;
  if prior.linked_test_id is not null or prior.test_id is not null or prior.paper_file_path is not null or prior.test_url is not null then
   if (e.grade,e.stream,e.subject,e.test_date,e.start_time,e.end_time,e.total_marks,e.teacher_id,e.teacher_user_id) is distinct from (prior.grade,prior.stream,prior.subject,prior.test_date,prior.start_time,prior.end_time,prior.total_marks,prior.teacher_id,prior.teacher_user_id) then raise exception 'Prepared exam details are locked. Review the attached paper first.';end if;
  end if;
  perform public.fbise_validate_entry(e);
  update public.test_schedule_entries set session_name=e.session_name,grade=e.grade,stream=e.stream,phase=e.phase,phase_label=e.phase_label,subject=e.subject,test_date=e.test_date,session_date=e.session_date,start_time=e.start_time,end_time=e.end_time,duration_minutes=e.duration_minutes,total_marks=e.total_marks,syllabus=e.syllabus,instructions=e.instructions,teacher_id=e.teacher_id,teacher_user_id=e.teacher_user_id,teacher_name=e.teacher_name,status=e.status,material_url=e.material_url,result_summary=e.result_summary,setup_status=case when e.status='closed' then 'completed' else prior.setup_status end where id=p_id returning * into r;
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
  values(new_id,e.subject||' — '||e.test_date,e.subject,e.grade,coalesce(e.stream,'all'),'FBISE','fbise',canonical_teacher,canonical_teacher,e.teacher_name,actor,'/api/tests/view/'||new_id,'test-papers/'||e.paper_file_path,'pdf',e.total_marks,((e.test_date+e.end_time) at time zone 'Asia/Karachi')::text,clock_timestamp(),'published',e.duration_minutes,e.id,e.instructions)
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

create or replace function public.fbise_import_batch(p_batch jsonb,p_entries jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.test_schedule_imports; e public.test_schedule_entries; row_data jsonb; inserted integer:=0; skipped integer:=0; actor uuid:=auth.uid(); receipt jsonb;
begin
 if not public.fbise_admin() then raise exception 'Admin required' using errcode='42501';end if;
 if jsonb_typeof(p_entries)<>'array' or jsonb_array_length(p_entries) not between 1 and 3000 or nullif(btrim(p_batch->>'file_name'),'') is null or coalesce(p_batch->>'status','') not in ('draft','published') then raise exception 'Invalid import';end if;
 lock table public.test_schedule_entries in share row exclusive mode;
 insert into public.test_schedule_imports(file_name,filename,criteria_file_name,criteria_notes,default_grade,default_stream,total_rows,row_count,imported_rows,inserted_count,duplicate_count,status,uploaded_by,published_at)
 values(p_batch->>'file_name',p_batch->>'file_name',p_batch->>'criteria_file_name',p_batch->>'criteria_notes',p_batch->>'default_grade',p_batch->>'default_stream',jsonb_array_length(p_entries),jsonb_array_length(p_entries),0,0,0,p_batch->>'status',actor,case when p_batch->>'status'='published' then clock_timestamp() end) returning * into b;
 for row_data in select value from jsonb_array_elements(p_entries) loop
  e:=jsonb_populate_record(null::public.test_schedule_entries,row_data);
  e.board_id:='fbise';e.board:='FBISE';e.session_date:=e.test_date;e.session_name:=coalesce(nullif(btrim(e.session_name),''),'General');e.status:=p_batch->>'status';e.setup_status:='pending_setup';
  perform public.fbise_validate_entry(e);
  if exists(select 1 from public.test_schedule_entries x where public.fbise_key(x)=public.fbise_key(e)) then skipped:=skipped+1; continue;end if;
  receipt:=public.fbise_save_entry(null,null,row_data||jsonb_build_object('batch_id',b.id,'status',b.status));
  inserted:=inserted+1;
 end loop;
 update public.test_schedule_imports set imported_rows=inserted,inserted_count=inserted,duplicate_count=skipped,updated_at=clock_timestamp() where id=b.id returning * into b;
 return jsonb_build_object('batch',to_jsonb(b),'inserted_count',inserted,'skipped_duplicates',skipped);
end $$;
create or replace function public.fbise_can_delete_entry(e public.test_schedule_entries) returns boolean language sql stable security definer set search_path='' as $$
select e.status='draft' and e.setup_status='pending_setup' and e.linked_test_id is null and e.test_id is null and e.test_session_id is null and e.paper_file_path is null and e.test_url is null and not exists(select 1 from public.tests t where t.schedule_entry_id=e.id)
$$;
create or replace function public.fbise_delete_entry(p_id uuid,p_expected_updated_at timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.test_schedule_entries;
begin
 if not public.fbise_admin() then raise exception 'Admin required' using errcode='42501';end if;
 select * into e from public.test_schedule_entries where id=p_id for update;
 if not found or p_expected_updated_at is null or e.updated_at is distinct from p_expected_updated_at then raise exception 'Schedule changed. Refresh first.';end if;
 if not public.fbise_can_delete_entry(e) then raise exception 'Only empty draft entries may be deleted';end if;
 delete from public.test_schedule_entries where id=p_id;
 return jsonb_build_object('id',p_id);
end $$;
create or replace function public.fbise_delete_batch(p_id uuid,p_expected_updated_at timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.test_schedule_imports; e public.test_schedule_entries; n integer:=0;
begin
 if not public.fbise_admin() then raise exception 'Admin required' using errcode='42501';end if;
 lock table public.test_schedule_entries in share row exclusive mode;
 select * into b from public.test_schedule_imports where id=p_id for update;
 if not found or p_expected_updated_at is null or b.updated_at is distinct from p_expected_updated_at then raise exception 'Import batch changed. Refresh first.';end if;
 -- Only rows created by this new safe import have both FK columns equal;
 -- never delete legacy linked rows or re-owned entries.
 for e in select * from public.test_schedule_entries where batch_id=p_id or import_batch_id=p_id for update loop
  if e.batch_id is distinct from p_id or e.import_batch_id is distinct from p_id or e.source<>'fbise_safe_import' or not public.fbise_can_delete_entry(e) then raise exception 'Batch contains protected or legacy schedule rows; no records removed';end if;
 end loop;
 delete from public.test_schedule_entries where batch_id=p_id and import_batch_id=p_id;
 get diagnostics n=row_count;
 delete from public.test_schedule_imports where id=p_id;
 return jsonb_build_object('id',p_id,'deleted_rows_count',n);
end $$;
create or replace function public.fbise_put_settings(p_patch jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.test_schedule_settings;
begin
 if not public.fbise_admin() then raise exception 'Admin required' using errcode='42501';end if;
 select * into s from public.test_schedule_settings where id=1 for update;
 if not found then raise exception 'Settings unavailable';end if;
 s:=jsonb_populate_record(s,p_patch);
 if s.window_days_before not between 0 and 60 or s.allow_sunday_override is null or s.session_start_date is null or s.session_start_date::date::text<>s.session_start_date then raise exception 'Invalid settings';end if;
 update public.test_schedule_settings set window_days_before=s.window_days_before,add_test_open_days=s.window_days_before,allow_sunday_override=s.allow_sunday_override,session_start_date=s.session_start_date,updated_at=clock_timestamp() where id=1 returning * into s;
 return to_jsonb(s);
end $$;

-- Explicit function list; leave unrelated historical functions untouched.
revoke all on function public.fbise_admin(),public.fbise_board_key(text),public.fbise_subject_key(text),public.fbise_teacher_scope(public.test_schedule_entries),public.fbise_teacher_assigned(public.test_schedule_entries),public.fbise_student_scope(public.test_schedule_entries),public.fbise_is_open(public.test_schedule_entries),public.fbise_teacher_setup_open(public.test_schedule_entries),public.fbise_storage_scope(text,boolean),public.fbise_storage_unreferenced(text),public.can_student_read_test_paper(text),public.fbise_validate_entry(public.test_schedule_entries),public.fbise_key(public.test_schedule_entries),public.fbise_can_delete_entry(public.test_schedule_entries),public.fbise_student_schedule(),public.fbise_save_entry(uuid,timestamptz,jsonb),public.fbise_import_batch(jsonb,jsonb),public.fbise_delete_entry(uuid,timestamptz),public.fbise_delete_batch(uuid,timestamptz),public.fbise_put_settings(jsonb) from public,anon,authenticated;
grant execute on function public.fbise_admin(),public.fbise_teacher_scope(public.test_schedule_entries),public.fbise_storage_scope(text,boolean),public.fbise_storage_unreferenced(text),public.can_student_read_test_paper(text),public.fbise_student_schedule(),public.fbise_save_entry(uuid,timestamptz,jsonb),public.fbise_import_batch(jsonb,jsonb),public.fbise_delete_entry(uuid,timestamptz),public.fbise_delete_batch(uuid,timestamptz),public.fbise_put_settings(jsonb) to authenticated;
notify pgrst,'reload schema';
