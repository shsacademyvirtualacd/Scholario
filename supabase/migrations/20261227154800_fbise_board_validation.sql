-- Compare both board identifiers and legacy phase labels using consistent canonical mappings. Preserve all existing validation and privileges.
create or replace function public.fbise_validate_entry(e public.test_schedule_entries) returns void language plpgsql set search_path='' as $$
begin
 if public.fbise_board_key(e.board_id) IS DISTINCT FROM public.fbise_board_key('fbise') or public.normalize_fbise_grade_sql(e.grade) not in ('9','10','11','12')
 or e.test_date is null or e.test_date is distinct from e.session_date or nullif(btrim(e.subject),'') is null
 or e.start_time is null or e.end_time is null or e.end_time<=e.start_time
 or (e.total_marks is not null and (e.total_marks<=0 or e.total_marks<>trunc(e.total_marks) or e.total_marks>10000))
 or (e.duration_minutes is not null and e.duration_minutes<=0)
 or e.status is null or e.status not in ('draft','published','live','closed')
 or e.setup_status is null or e.setup_status not in ('pending_setup','ready','live','completed','overdue')
 or e.phase is null or lower(regexp_replace(btrim(e.phase),'[[:space:]_-]+','_','g')) not in ('round_1','round_2','half_book','flp','sunday_test','custom')
 then raise exception 'Invalid schedule date, time, marks, scope or status' using errcode='22023'; end if;
 if e.teacher_id is not null and not exists(select 1 from public.teachers t where t.id=e.teacher_id and coalesce(t.is_active,true) and t.directory_archived_at is null and (e.teacher_user_id is null or t.user_id=e.teacher_user_id))
 and not exists(select 1 from public.profiles p where p.id=e.teacher_id and p.role='teacher' and (e.teacher_user_id is null or e.teacher_user_id=p.id))
 then raise exception 'Teacher assignment is unverified' using errcode='22023';end if;
 if e.teacher_user_id is not null and not exists(select 1 from public.profiles p where p.id=e.teacher_user_id and p.role='teacher') then raise exception 'Teacher account is unverified' using errcode='22023';end if;
 if e.test_url is not null and e.test_url !~ '^https://[^[:space:]]+$' or e.material_url is not null and e.material_url !~ '^https://[^[:space:]]+$'
 then raise exception 'Invalid HTTPS URL' using errcode='22023';end if;
end $$;
