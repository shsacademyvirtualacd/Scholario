-- Add only the publication operation for a pre-existing, verified ready paper.
-- No row backfill, new table, policy changes, source edits or opening-time bypass.
create or replace function public.fbise_ready_publication_valid(e public.test_schedule_entries)
returns boolean language sql volatile security definer set search_path='' as $$
select coalesce(e.status='published' and e.setup_status='ready' and e.total_marks is not null
 and e.test_date=e.session_date and e.start_time is not null and e.end_time>e.start_time
 and e.starts_at=(e.test_date+e.start_time) at time zone 'Asia/Karachi'
 and e.ends_at=(e.test_date+e.end_time) at time zone 'Asia/Karachi'
 and clock_timestamp()>=e.starts_at and clock_timestamp()<=e.ends_at
 and (
  (e.test_url ~ '^https://[^[:space:]]+$' and e.test_id is null and e.linked_test_id is null and e.paper_file_path is null)
  or (e.test_url is null and e.linked_test_id is not null and e.linked_test_id=e.test_id
   and exists(select 1 from public.tests p where p.id=e.linked_test_id and p.schedule_entry_id=e.id
    and public.fbise_board_key(coalesce(p.board_id,p.board))=public.fbise_board_key(e.board_id)
    and public.normalize_fbise_grade_sql(p.grade)=public.normalize_fbise_grade_sql(e.grade)
    and public.fbise_subject_key(p.subject)=public.fbise_subject_key(e.subject)
    and public.normalize_stream(p.stream) in ('general',public.normalize_stream(e.stream))
    and p.file_type in ('pdf','image','doc','short_question_proctored','long_question_proctored')
    and (p.file_type not in ('pdf','image','doc') or p.file_path is not null)
    and coalesce(p.status,'published')='published' and p.published_at is not null and p.due_date is not null
    and (case when p.due_date ~ '^\d{4}-\d{2}-\d{2}$' then (p.due_date||'T23:59:59.999+05:00')::timestamptz
         when p.due_date ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$' then p.due_date::timestamp at time zone 'Asia/Karachi'
         else p.due_date::timestamptz end)>=e.ends_at
    and (e.paper_file_path is null or (p.file_type='pdf' and p.file_path='test-papers/'||e.paper_file_path
       and split_part(e.paper_file_path,'/',1)=e.id::text and exists(select 1 from storage.objects o where o.bucket_id='test-papers' and o.name=e.paper_file_path)))))
 ),false)
$$;

-- This RPC accepts no source/marks/scope fields. It changes only the two status
-- columns after locking the ready row and checking the exact optimistic revision.
create or replace function public.fbise_publish_ready_entry(p_id uuid,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior public.test_schedule_entries; saved public.test_schedule_entries;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select * into prior from public.test_schedule_entries where id=p_id for update;
 if not found or (not public.fbise_admin() and not public.fbise_teacher_assigned(prior)) then
  raise exception 'Assigned examiner required' using errcode='42501';end if;
 if p_expected_updated_at is null or prior.updated_at is distinct from p_expected_updated_at then
  raise exception 'Schedule changed. Refresh before publishing.' using errcode='40001';end if;
 perform public.fbise_validate_entry(prior);
 if not public.fbise_ready_publication_valid(prior) then
  raise exception 'Only a verified ready paper may be published during its exact exam window' using errcode='22023';end if;
 update public.test_schedule_entries set status='live',setup_status='live' where id=p_id returning * into saved;
 return to_jsonb(saved);
end $$;

-- Existing direct authenticated writes stay revoked. The trigger permits the
-- assigned teacher's exact two-field transition; every other field is unchanged.
create or replace function public.ts_tse_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if auth.uid() is null or public.fbise_admin() then return new; end if;
 if public.fbise_teacher_assigned(old) and public.fbise_ready_publication_valid(old)
    and new.status='live' and new.setup_status='live'
    and (to_jsonb(new)-array['status','setup_status']) = (to_jsonb(old)-array['status','setup_status'])
 then return new; end if;
 if not public.fbise_teacher_assigned(old) or not public.fbise_teacher_setup_open(old)
    or new.status is distinct from old.status
    or new.setup_status <> 'ready'
    or (new.session_name,new.grade,new.stream,new.board,new.session_date,new.phase,new.slot,new.subject,new.total_marks,new.syllabus,new.teacher_id,new.class_id,new.start_time,new.end_time,new.duration_minutes,new.result_status,new.source,new.import_batch_id,new.batch_id,new.board_id,new.test_date,new.teacher_user_id)
       is distinct from (old.session_name,old.grade,old.stream,old.board,old.session_date,old.phase,old.slot,old.subject,old.total_marks,old.syllabus,old.teacher_id,old.class_id,old.start_time,old.end_time,old.duration_minutes,old.result_status,old.source,old.import_batch_id,old.batch_id,old.board_id,old.test_date,old.teacher_user_id)
 then raise exception 'Teacher cannot change schedule, source or publish outside the exact window' using errcode='42501'; end if;
 return new;
end $$;
revoke all on function public.fbise_ready_publication_valid(public.test_schedule_entries),public.fbise_publish_ready_entry(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.fbise_publish_ready_entry(uuid,timestamptz) to authenticated;
