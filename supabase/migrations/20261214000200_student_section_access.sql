begin;

-- Grants supplement tuition; they do not change fees, enrolments, or booklet orders.
create table public.student_section_grants (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  sections text[] not null default '{}' check (
    array_position(sections, null) is null and
    sections <@ array['tests','notes']::text[] and cardinality(sections) <= 2
  ),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.student_section_grants enable row level security;
revoke all on public.student_section_grants from public, anon, authenticated, service_role;
grant select, insert, update on public.student_section_grants to service_role;

-- One shared December competition, separate from the tuition-discount system.
create table public.sch_scholarship_exam (
  id boolean primary key default true check(id),
  title text not null check(char_length(trim(title)) between 1 and 120),
  paper text not null check(char_length(trim(paper)) between 1 and 20000),
  opens timestamptz not null check(isfinite(opens)),
  closes timestamptz not null check(isfinite(closes) and closes > opens),
  awarded_at timestamptz
);
create table public.sch_scholarship_entries (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  exam_id boolean not null default true references public.sch_scholarship_exam(id),
  answer text not null check(char_length(trim(answer)) between 1 and 20000),
  submitted_at timestamptz not null default clock_timestamp(),
  score integer check(score between 0 and 100),
  winner boolean not null default false
);
alter table public.sch_scholarship_exam enable row level security;
alter table public.sch_scholarship_entries enable row level security;
revoke all on public.sch_scholarship_exam,public.sch_scholarship_entries from public,anon,authenticated,service_role;
grant select on public.sch_scholarship_exam,public.sch_scholarship_entries to service_role;

create function public.sch_active_student(student uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles p join auth.users u on u.id=p.id
      join public.roster r on lower(r.email)=lower(u.email) and r.role::text='student'
       and (r.profile_id is null or r.profile_id=p.id)
    where p.id=student and p.role::text='student'
      and not coalesce(r.suspended,false) and not coalesce(r.fee_suspended,false)
  );
$$;
revoke all on function public.sch_active_student(uuid) from public,anon,authenticated;

create function public.sch_scholarship_student(answer_text text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  exam public.sch_scholarship_exam%rowtype;
  entry public.sch_scholarship_entries%rowtype;
  current_time_at_server timestamptz := clock_timestamp();
begin
  if not public.sch_active_student(uid) then
    raise exception 'An active student account is required.' using errcode='42501';
  end if;
  -- Synchronize closing/finalizing with in-flight submissions.
  select * into exam from public.sch_scholarship_exam where id for share;
  if not found then return jsonb_build_object('state','unpublished'); end if;
  current_time_at_server := clock_timestamp();
  select * into entry from public.sch_scholarship_entries where student_id=uid;
  if answer_text is not null then
    if current_time_at_server < exam.opens or current_time_at_server >= exam.closes or exam.awarded_at is not null then
      raise exception 'The scholarship test is not accepting submissions.';
    end if;
    if length(btrim(answer_text)) not between 1 and 20000 then
      raise exception 'Enter an answer of 1 to 20,000 characters.';
    end if;
    insert into public.sch_scholarship_entries(student_id,answer)
      values(uid,btrim(answer_text)) on conflict(student_id) do nothing;
    select * into entry from public.sch_scholarship_entries where student_id=uid;
  end if;
  return jsonb_build_object(
    'title',exam.title,'opens',exam.opens,'closes',exam.closes,
    'state',case when exam.awarded_at is not null then 'awarded'
      when current_time_at_server < exam.opens then 'upcoming'
      when current_time_at_server >= exam.closes then 'closed' else 'open' end,
    'paper',case when current_time_at_server >= exam.opens and current_time_at_server < exam.closes
      and entry.student_id is null then exam.paper end,
    'submittedAt',entry.submitted_at,
    'score',case when exam.awarded_at is not null then entry.score end,
    'winner',coalesce(exam.awarded_at is not null and entry.winner,false)
  );
end;
$$;
revoke all on function public.sch_scholarship_student(text) from public,anon;
grant execute on function public.sch_scholarship_student(text) to authenticated;

-- Mutations are service-only. The server validates the administrator and audit ID.
create function public.sch_scholarship_manage(operation text, args jsonb, admin_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  exam public.sch_scholarship_exam%rowtype;
  winners uuid[];
begin
  if not exists(select 1 from public.profiles where id=admin_id and role::text='admin') then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  if operation='publish' then
    if (args->>'opens')::timestamptz <= clock_timestamp() then
      raise exception 'Choose a future opening time.';
    end if;
    insert into public.sch_scholarship_exam(id,title,paper,opens,closes)
      values(true,btrim(args->>'title'),btrim(args->>'paper'),(args->>'opens')::timestamptz,(args->>'closes')::timestamptz)
    on conflict(id) do update set title=excluded.title,paper=excluded.paper,opens=excluded.opens,closes=excluded.closes
      where public.sch_scholarship_exam.opens > clock_timestamp() and public.sch_scholarship_exam.awarded_at is null;
    if not found then raise exception 'The paper cannot be changed after it opens.'; end if;
    return jsonb_build_object('ok',true);
  end if;
  select * into exam from public.sch_scholarship_exam where id for update;
  if not found then raise exception 'Publish the scholarship paper first.'; end if;
  if exam.awarded_at is not null then raise exception 'Scholarship results have already been finalized.'; end if;
  if clock_timestamp() < exam.closes then raise exception 'Wait until the scholarship test closes.'; end if;
  if operation='score' then
    if jsonb_typeof(args->'score') is distinct from 'number'
       or (args->>'score') !~ '^(100|[1-9]?[0-9])$' then
      raise exception 'Enter a whole score from 0 to 100.';
    end if;
    update public.sch_scholarship_entries set score=(args->>'score')::integer
      where student_id=(args->>'student')::uuid;
    if not found then raise exception 'Submission not found.'; end if;
    return jsonb_build_object('ok',true);
  elsif operation='award' then
    if exists(select 1 from public.sch_scholarship_entries where score is null) then
      raise exception 'Grade every submission before awarding access.';
    end if;
    select array_agg(student_id) into winners from (
      select student_id from public.sch_scholarship_entries
      where public.sch_active_student(student_id)
      order by score desc,submitted_at asc,student_id asc limit 10
    ) ranked;
    if winners is null then raise exception 'No eligible submissions to award.'; end if;
    update public.sch_scholarship_entries set winner=true where student_id=any(winners);
    insert into public.student_section_grants as g(student_id,sections,updated_by)
      select w,array['tests']::text[],admin_id from unnest(winners) w
    on conflict(student_id) do update set
      sections=case when 'tests'=any(g.sections) then g.sections else array_append(g.sections,'tests') end,
      updated_by=admin_id,updated_at=clock_timestamp();
    update public.sch_scholarship_exam set awarded_at=clock_timestamp() where id;
    return jsonb_build_object('ok',true,'awarded',cardinality(winners));
  end if;
  raise exception 'Unknown action.';
end;
$$;
revoke all on function public.sch_scholarship_manage(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.sch_scholarship_manage(text,jsonb,uuid) to service_role;

create function public.sch_student_section_allowed(section text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((
    select case
      when p.role::text in ('teacher','admin') then true
      when p.role::text <> 'student' then false
      when not exists (
        select 1 from public.roster r join auth.users u on u.id=p.id
        where r.role::text='student' and lower(r.email)=lower(u.email)
          and (r.profile_id is null or r.profile_id=p.id)
          and not coalesce(r.suspended,false) and not coalesce(r.fee_suspended,false)
      ) then false
      when exists (select 1 from public.fee_statuses f where f.student_id=p.id and f.status::text='paid') then true
      when section='tests' and (
        statement_timestamp() < timestamptz '2026-12-20 00:00:00+05' or
        not exists (select 1 from public.sch_scholarship_entries e where e.student_id=p.id and e.winner)
      ) then false
      else exists (
        select 1 from public.student_section_grants g where g.student_id=p.id and section=any(g.sections)
      )
    end from public.profiles p where p.id=auth.uid()
  ),false);
$$;
revoke all on function public.sch_student_section_allowed(text) from public,anon;
grant execute on function public.sch_student_section_allowed(text) to authenticated;

create function public.sch_my_extra_student_sections()
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(s.section), '{}'::text[])
  from public.student_section_grants g cross join lateral unnest(g.sections) as s(section)
  where g.student_id=auth.uid() and public.sch_student_section_allowed(s.section);
$$;
revoke all on function public.sch_my_extra_student_sections() from public,anon;
grant execute on function public.sch_my_extra_student_sections() to authenticated;

-- Tuition approvals are privileged even if a legacy self-insert policy is present.
-- Existing pending proof and unpaid-registration writes stay available.
create policy scholario_fee_student_insert on public.fee_statuses as restrictive for insert to authenticated
  with check (status::text in ('unpaid','pending') or (select public.is_admin()));
create policy scholario_fee_student_update on public.fee_statuses as restrictive for update to authenticated
  with check (status::text in ('unpaid','pending') or (select public.is_admin()));

-- Self-service roster linking must not let students change the facts that decide
-- scholarship eligibility. Preserve owner/admin operations and normal self-linking.
create function public.sch_guard_student_roster_update()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user='authenticated' and not public.is_admin() and old.role::text='student'
     and (new.role is distinct from old.role or new.suspended is distinct from old.suspended
          or new.fee_suspended is distinct from old.fee_suspended or new.email is distinct from old.email
          or (new.profile_id is distinct from old.profile_id and new.profile_id is distinct from auth.uid())) then
    raise exception 'Only administrators can change roster access.' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function public.sch_guard_student_roster_update() from public,anon,authenticated;
create trigger scholario_guard_student_roster_update before update on public.roster
  for each row execute function public.sch_guard_student_roster_update();

-- Restrictive policies preserve existing subject, ownership, and staff rules.
create policy scholario_section_tests on public.tests as restrictive for all to authenticated
  using ((select public.sch_student_section_allowed('tests')))
  with check ((select public.sch_student_section_allowed('tests')));
create policy scholario_section_submissions on public.test_submissions as restrictive for all to authenticated
  using ((select public.sch_student_section_allowed('tests')))
  with check ((select public.sch_student_section_allowed('tests')));
create policy scholario_section_notes on public.notes as restrictive for all to authenticated
  using ((select public.sch_student_section_allowed('notes')))
  with check ((select public.sch_student_section_allowed('notes')));
create policy scholario_section_slots on public.class_slots as restrictive for select to authenticated
  using ((select public.sch_student_section_allowed('schedule')));
create policy scholario_section_live_links on public.class_session_links as restrictive for select to authenticated
  using ((select public.sch_student_section_allowed('schedule')));

-- Keep the existing timed-paper implementation and all its enrollment and
-- deadline checks, but put the same entitlement gate in front of every action.
alter function public.session_center(text,jsonb) rename to sch_session_center_core;
revoke all on function public.sch_session_center_core(text,jsonb) from public,anon,authenticated;
create function public.session_center(action text, args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.sch_student_section_allowed('tests') then
    raise exception 'Testing Center access is not enabled for this account.' using errcode='42501';
  end if;
  return public.sch_session_center_core(action,args);
end;
$$;
revoke all on function public.session_center(text,jsonb) from public,anon;
grant execute on function public.session_center(text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
