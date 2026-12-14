begin;

do $$
begin
  if exists(select 1 from public.sch_live_papers) or exists(select 1 from public.sch_live_attempts) then
    raise exception 'A grade-only exam is already scheduled or has submissions. Review it before changing the format.';
  end if;
end;
$$;

-- Add the Statistics stream only to existing Matric/Intermediate classes.
-- Do not create fictional classes, assign teachers, or change any enrollment.
insert into public.subjects(name) values ('Statistics') on conflict (name) do nothing;
insert into public.streams(class_id,name)
select c.id,'Statistics' from public.classes c
where c.board_id in ('fbise','punjab','sindh','kpk','balochistan') and c.grade::text in ('9','10','11','12')
on conflict(class_id,name) do nothing;
insert into public.stream_subjects(stream_id,subject_id)
select stream.id,subject.id from public.streams stream
join public.classes c on c.id=stream.class_id
join public.subjects subject on subject.name='Statistics'
where stream.name='Statistics' and c.board_id in ('fbise','punjab','sindh','kpk','balochistan')
and c.grade::text in ('9','10','11','12') on conflict do nothing;

create function public.sch_stream_key(grade text,name text)
returns text language sql immutable set search_path='' as $$
  select case regexp_replace(lower(coalesce(name,'')),'[^a-z0-9]','','g')
    when 'biology' then 'biology'
    when 'sciencebiology' then 'biology'
    when 'medical' then case when grade in ('9','10') then 'biology' else 'pre-medical' end
    when 'computerscience' then case when grade in ('9','10') then 'computer-science' else 'ics' end
    when 'sciencecomputerscience' then 'computer-science'
    when 'generalhumanities' then 'general'
    when 'general' then 'general'
    when 'generalmathematics' then 'general'
    when 'generalscience' then case when grade in ('9','10') then 'general' else 'general-science' end
    when 'premedical' then 'pre-medical'
    when 'preengineering' then 'pre-engineering'
    when 'ics' then 'ics'
    when 'icscomputerscience' then 'ics'
    when 'computerscienceics' then 'ics'
    when 'commerceicom' then 'commerce'
    when 'commerce' then 'commerce'
    when 'icom' then 'commerce'
    when 'humanities' then case when grade in ('9','10') then 'general' else 'humanities' end
    when 'humanitiesarts' then case when grade in ('9','10') then 'general' else 'humanities' end
    when 'arts' then case when grade in ('9','10') then 'general' else 'humanities' end
    when 'statistics' then 'statistics'
    when 'stats' then 'statistics'
    when 'academic' then 'ielts-academic'
    when 'ieltsacademic' then 'ielts-academic'
    when 'generaltraining' then 'ielts-general'
    when 'ieltsgeneraltraining' then 'ielts-general'
    when 'gt' then 'ielts-general'
    else null end;
$$;
revoke all on function public.sch_stream_key(text,text) from public,anon,authenticated;
grant execute on function public.sch_stream_key(text,text) to service_role;

-- Canonical labels remove duplicates where different boards use aliases.
create view public.sch_live_stream_catalog as
with scoped as (
 select case when c.board_id='ielts' then 'IELTS' else c.grade::text end as grade,
   public.sch_stream_key(c.grade::text,s.name) as stream_key
 from public.streams s join public.classes c on c.id=s.class_id
 where c.board_id='ielts' or (c.board_id in ('fbise','punjab','sindh','kpk','balochistan')
   and c.grade::text in ('9','10','11','12'))
)
select distinct grade,stream_key,case stream_key
 when 'biology' then 'Biology'
 when 'computer-science' then 'Computer Science'
 when 'general' then 'General / Humanities'
 when 'pre-medical' then 'Pre-Medical'
 when 'pre-engineering' then 'Pre-Engineering'
 when 'ics' then 'ICS (Computer Science)'
 when 'general-science' then 'General Science'
 when 'commerce' then 'Commerce (I.Com)'
 when 'humanities' then 'Humanities / Arts'
 when 'statistics' then 'Statistics'
 when 'ielts-academic' then 'Academic'
 when 'ielts-general' then 'General Training' end as label
from scoped where stream_key is not null
 and ((grade='IELTS') = (stream_key like 'ielts-%'));
revoke all on public.sch_live_stream_catalog from public,anon,authenticated,service_role;
grant select on public.sch_live_stream_catalog to service_role;

alter table public.sch_live_attempts drop constraint sch_live_attempts_grade_fkey;
alter table public.sch_live_papers drop constraint sch_live_papers_pkey, drop constraint sch_live_papers_grade_check;
alter table public.sch_live_papers add column stream_key text not null,
 add check(grade in ('9','10','11','12','IELTS')), add primary key(grade,stream_key);
-- A draft has no dates; only scheduling reveals the paper to students.
alter table public.sch_live_papers alter column opens drop not null, alter column closes drop not null,
 add check ((opens is null)=(closes is null));
alter table public.sch_live_attempts add column stream_key text not null,
 add foreign key(grade,stream_key) references public.sch_live_papers(grade,stream_key);
create or replace function public.sch_live_exam(operation text, seat_id uuid, question_no int default null, answer_text text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  exam public.sch_live_papers%rowtype;
  attempt public.sch_live_attempts%rowtype;
  effective_grade text;
  effective_stream text;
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
    effective_stream := attempt.stream_key;
  else
    select case when c.board_id='ielts' then 'IELTS' else c.grade::text end,
      public.sch_stream_key(c.grade::text, coalesce(s.name,to_jsonb(p)->>'stream'))
      into effective_grade,effective_stream
      from public.profiles p join public.classes c on c.id=p.class_id
      left join public.streams s on s.id=p.stream_id and s.class_id=c.id
      where p.id=uid and (c.board_id='ielts' or c.board_id in ('fbise','punjab','sindh','kpk','balochistan'));
  end if;
  select * into exam from public.sch_live_papers where grade=effective_grade and stream_key=effective_stream for share;
  if not found or exam.opens is null then
    return jsonb_build_object('state','unpublished','grade',effective_grade,'stream',effective_stream);
  end if;
  stamp := clock_timestamp();

  if attempt.student_id is null then
    if awarded is not null or stamp>=exam.closes or
        stamp+make_interval(secs=>exam.seconds_per_question*cardinality(exam.questions))>exam.closes then
      outcome := 'closed';
    elsif stamp<exam.opens then
      outcome := 'upcoming';
    elsif operation='start' then
      insert into public.sch_live_attempts(student_id,grade,stream_key,seat,started_at,ends_at)
      values(uid,effective_grade,effective_stream,seat_id,stamp,stamp+make_interval(secs=>exam.seconds_per_question*cardinality(exam.questions)))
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

  return jsonb_build_object('state',outcome,'grade',effective_grade,'stream',effective_stream,'title',exam.title,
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

create or replace function public.sch_live_manage(operation text,args jsonb,admin_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  awarded timestamptz;
  g text:=args->>'grade';
  sk text:=args->>'stream';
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
        not exists(select 1 from public.sch_live_stream_catalog where grade=g and stream_key=sk) then raise exception 'Choose an offered grade and stream, and a future opening time.'; end if;
    select array_agg(btrim(q) order by seq) into questions from jsonb_array_elements_text(args->'questions') with ordinality as j(q,seq);
    if questions is null or cardinality(questions) not between 2 and 20 or
        exists(select 1 from unnest(questions) q where q is null or char_length(q) not between 1 and 1500) then
      raise exception 'Set 2 to 20 questions, each up to 1,500 characters.';
    end if;
    insert into public.sch_live_papers(grade,stream_key,title,questions,seconds_per_question,opens,closes)
      values(g,sk,btrim(args->>'title'),questions,(args->>'seconds')::integer,(args->>'opens')::timestamptz,(args->>'closes')::timestamptz)
    on conflict(grade,stream_key) do update set title=excluded.title,questions=excluded.questions,
      seconds_per_question=excluded.seconds_per_question,opens=excluded.opens,closes=excluded.closes
      where public.sch_live_papers.opens is null or public.sch_live_papers.opens>clock_timestamp();
    if not found then raise exception 'A live paper cannot be changed after it opens.'; end if;
    return jsonb_build_object('ok',true);
  elsif operation='score' then
    if jsonb_typeof(args->'score') is distinct from 'number' or (args->>'score') !~ '^(100|[1-9]?[0-9])$' then
      raise exception 'Enter a whole score from 0 to 100.';
    end if;
    update public.sch_live_attempts a set score=(args->>'score')::integer,
      finished_at=coalesce(a.finished_at,a.ends_at),reason=coalesce(a.reason,'time')
      from public.sch_live_papers p where a.grade=p.grade and a.stream_key=p.stream_key and p.closes<=clock_timestamp()
        and a.student_id=(args->>'student')::uuid and a.grade=g and a.stream_key=sk;
    if not found then raise exception 'This attempt is not available for grading.'; end if;
    return jsonb_build_object('ok',true);
  elsif operation='award' then
    if exists(select 1 from public.sch_live_papers where opens is null) then
      raise exception 'Schedule every participating stream first. Some papers are still private drafts.';
    end if;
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

notify pgrst,'reload schema';
commit;
