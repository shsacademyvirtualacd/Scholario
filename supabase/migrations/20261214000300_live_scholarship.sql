begin;

-- Leave the original records untouched. Do not switch exam formats while an
-- earlier scholarship is scheduled, accepting work, or already awarded.
do $$
begin
  if exists (select 1 from public.sch_scholarship_exam) then
    raise exception 'The previous scholarship format already has a scheduled paper.';
  end if;
end;
$$;

create table public.sch_live_papers (
  grade text primary key check (grade in ('9','10','11','12')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  questions text[] not null check (cardinality(questions) between 2 and 20),
  seconds_per_question integer not null check (seconds_per_question between 30 and 900),
  opens timestamptz not null check (isfinite(opens)),
  closes timestamptz not null check (isfinite(closes) and closes>opens),
  check (closes >= opens + make_interval(secs=>seconds_per_question*cardinality(questions)))
);

create table public.sch_live_attempts (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  grade text not null references public.sch_live_papers(grade),
  seat uuid not null,
  started_at timestamptz not null,
  ends_at timestamptz not null,
  finished_at timestamptz,
  reason text check (reason in ('time','student','left_exam','second_session')),
  answers jsonb not null default '{}',
  score integer check (score between 0 and 100),
  winner boolean not null default false
);
create table public.sch_live_state (id boolean primary key check(id), awarded_at timestamptz);
insert into public.sch_live_state values(true,null);
alter table public.sch_live_papers enable row level security;
alter table public.sch_live_attempts enable row level security;
alter table public.sch_live_state enable row level security;
revoke all on public.sch_live_papers,public.sch_live_attempts,public.sch_live_state from public,anon,authenticated,service_role;
grant select on public.sch_live_papers,public.sch_live_attempts,public.sch_live_state to service_role;

create function public.sch_live_exam(operation text, seat_id uuid, question_no int default null, answer_text text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  exam public.sch_live_papers%rowtype;
  attempt public.sch_live_attempts%rowtype;
  effective_grade text;
  stamp timestamptz;
  step integer;
  due timestamptz;
  awarded timestamptz;
  outcome text;
begin
  if not public.sch_active_student(uid) then
    raise exception 'An active student account is required.' using errcode='42501';
  end if;
  if seat_id is null or operation is null or operation not in ('status','start','save','finish','leave') then
    raise exception 'Invalid exam action.';
  end if;

  -- Serialize requests for a student, including concurrent first opens.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,568317));
  select awarded_at into awarded from public.sch_live_state where id;
  select * into attempt from public.sch_live_attempts where student_id=uid for update;
  if found then
    effective_grade := attempt.grade;
  else
    select c.grade::text into effective_grade from public.profiles p
      join public.classes c on c.id=p.class_id where p.id=uid;
  end if;
  select * into exam from public.sch_live_papers where grade=effective_grade for share;
  if not found then return jsonb_build_object('state','unpublished','grade',effective_grade); end if;
  stamp := clock_timestamp();

  if attempt.student_id is null then
    if awarded is not null or stamp>=exam.closes or
        stamp+make_interval(secs=>exam.seconds_per_question*cardinality(exam.questions))>exam.closes then
      outcome := 'closed';
    elsif stamp<exam.opens then
      outcome := 'upcoming';
    elsif operation='start' then
      insert into public.sch_live_attempts(student_id,grade,seat,started_at,ends_at)
      values(uid,effective_grade,seat_id,stamp,stamp+make_interval(secs=>exam.seconds_per_question*cardinality(exam.questions)))
      returning * into attempt;
    else
      outcome := 'ready';
    end if;
  end if;

  if attempt.student_id is not null and attempt.finished_at is null then
    if stamp>=attempt.ends_at then
      update public.sch_live_attempts set finished_at=ends_at,reason='time'
        where student_id=uid returning * into attempt;
    elsif operation in ('start','status') and attempt.seat<>seat_id then
      update public.sch_live_attempts set finished_at=stamp,reason='second_session'
        where student_id=uid returning * into attempt;
    elsif attempt.seat<>seat_id then
      raise exception 'This exam is open in a different session.' using errcode='42501';
    else
      step := 1+floor(extract(epoch from stamp-attempt.started_at)/exam.seconds_per_question)::int;
      due := attempt.started_at + make_interval(secs=>step*exam.seconds_per_question);
      if operation in ('save','finish','leave') and question_no=step and answer_text is not null then
        if char_length(answer_text)>2500 then raise exception 'This answer is too long.'; end if;
        update public.sch_live_attempts set answers=jsonb_set(answers,array[step::text],to_jsonb(answer_text),true)
          where student_id=uid returning * into attempt;
      end if;
      if operation in ('finish','leave') then
        update public.sch_live_attempts set finished_at=stamp,reason=case when operation='leave' then 'left_exam' else 'student' end
          where student_id=uid returning * into attempt;
      end if;
    end if;
  end if;
  if attempt.finished_at is not null then outcome:='submitted';
  elsif attempt.student_id is not null then outcome:='running'; end if;

  return jsonb_build_object('state',outcome,'grade',effective_grade,'title',exam.title,
    'opens',exam.opens,'closes',exam.closes,'now',stamp,
    'total',cardinality(exam.questions),'seconds',exam.seconds_per_question,
    'questionNo',case when outcome='running' then step end,
    'question',case when outcome='running' then exam.questions[step] end,
    'answer',case when outcome='running' then attempt.answers->>step::text end,
    'deadline',case when outcome='running' then due end,
    'submittedAt',attempt.finished_at,'reason',attempt.reason,
    'score',case when awarded is not null then attempt.score end,'winner',coalesce(attempt.winner,false));
end;
$$;
revoke all on function public.sch_live_exam(text,uuid,int,text) from public,anon;
grant execute on function public.sch_live_exam(text,uuid,int,text) to authenticated;

create function public.sch_live_manage(operation text,args jsonb,admin_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  awarded timestamptz;
  g text:=args->>'grade';
  questions text[];
  winners uuid[];
begin
  if not exists(select 1 from public.profiles where id=admin_id and role::text='admin') then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  select awarded_at into awarded from public.sch_live_state where id for update;
  if awarded is not null then raise exception 'Scholarship results have been finalized.'; end if;
  if operation='publish' then
    if jsonb_typeof(args->'questions') is distinct from 'array' or
        (args->>'opens')::timestamptz<=clock_timestamp() or
        g is null or g not in ('9','10','11','12') then raise exception 'Choose a grade and a future opening time.'; end if;
    select array_agg(btrim(q) order by seq) into questions from jsonb_array_elements_text(args->'questions') with ordinality as j(q,seq);
    if questions is null or cardinality(questions) not between 2 and 20 or
        exists(select 1 from unnest(questions) q where q is null or char_length(q) not between 1 and 1500) then
      raise exception 'Set 2 to 20 questions, each up to 1,500 characters.';
    end if;
    insert into public.sch_live_papers(grade,title,questions,seconds_per_question,opens,closes)
      values(g,btrim(args->>'title'),questions,(args->>'seconds')::integer,(args->>'opens')::timestamptz,(args->>'closes')::timestamptz)
    on conflict(grade) do update set title=excluded.title,questions=excluded.questions,
      seconds_per_question=excluded.seconds_per_question,opens=excluded.opens,closes=excluded.closes
      where public.sch_live_papers.opens>clock_timestamp();
    if not found then raise exception 'A live paper cannot be changed after it opens.'; end if;
    return jsonb_build_object('ok',true);
  elsif operation='score' then
    if jsonb_typeof(args->'score') is distinct from 'number' or (args->>'score') !~ '^(100|[1-9]?[0-9])$' then
      raise exception 'Enter a whole score from 0 to 100.';
    end if;
    update public.sch_live_attempts a set score=(args->>'score')::integer,
      finished_at=coalesce(a.finished_at,a.ends_at),reason=coalesce(a.reason,'time')
      from public.sch_live_papers p where a.grade=p.grade and p.closes<=clock_timestamp()
        and a.student_id=(args->>'student')::uuid and a.grade=g;
    if not found then raise exception 'This attempt is not available for grading.'; end if;
    return jsonb_build_object('ok',true);
  elsif operation='award' then
    if exists(select 1 from public.sch_live_papers where closes>clock_timestamp()) then
      raise exception 'Wait until all scheduled class papers have closed.';
    end if;
    if exists(select 1 from public.sch_live_attempts where score is null) then
      raise exception 'Grade all class papers before awarding access.';
    end if;

    -- Rank on comparable scores out of 100; compare completion duration, not
    -- wall-clock submission time since different grades may sit at different times.
    select array_agg(student_id) into winners from (
      select student_id from public.sch_live_attempts
      where public.sch_active_student(student_id)
      order by score desc,(coalesce(finished_at,ends_at)-started_at),student_id limit 10
    ) shortlist;
    if winners is null then raise exception 'No eligible submissions to award.'; end if;
    update public.sch_live_attempts set winner=true where student_id=any(winners);
    insert into public.student_section_grants as existing(student_id,sections,updated_by)
      select w,array['tests']::text[],admin_id from unnest(winners) w
    on conflict(student_id) do update set
      sections=case when 'tests'=any(existing.sections) then existing.sections else array_append(existing.sections,'tests') end,
      updated_by=admin_id,updated_at=clock_timestamp();
    update public.sch_live_state set awarded_at=clock_timestamp() where id;
    return jsonb_build_object('ok',true,'awarded',cardinality(winners));
  end if;
  raise exception 'Unknown action.';
end;
$$;
revoke all on function public.sch_live_manage(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.sch_live_manage(text,jsonb,uuid) to service_role;

-- Keep the production access gate but recognize winners from the live format.
do $$
declare def text := pg_get_functiondef('public.sch_student_section_allowed(text)'::regprocedure);
begin
  if position('public.sch_scholarship_entries' in def)=0 then
    raise exception 'Unexpected student access rule; review before changing it.';
  end if;
  execute replace(def,'public.sch_scholarship_entries','public.sch_live_attempts');
end;
$$;

-- Only the live format should be schedulable after this migration.
revoke execute on function public.sch_scholarship_manage(text,jsonb,uuid) from service_role;
revoke execute on function public.sch_scholarship_student(text) from authenticated;
notify pgrst,'reload schema';
commit;
