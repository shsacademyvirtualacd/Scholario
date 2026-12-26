-- Durable, owner-scoped IELTS writing. No modifications to existing account or exam tables.
create table if not exists public.ielts_writing_submissions (
  id uuid primary key,
  student_id uuid not null references public.profiles(id),
  student_name text not null,
  student_email text not null default '',
  student_grade text not null default 'IELTS',
  student_stream text not null check (student_stream in ('Academic','General Training')),
  prompt_id text not null,
  prompt_title text not null,
  prompt_category text not null,
  prompt_text text not null,
  student_response text not null,
  word_count int not null check(word_count > 0),
  time_spent_seconds int not null check(time_spent_seconds >= 0),
  status text not null default 'submitted' check(status in ('submitted','graded')),
  submitted_at timestamptz not null default now(),
  graded_at timestamptz,
  teacher_id uuid references public.profiles(id),
  teacher_name text,
  overall_band numeric,
  task_achievement_band numeric,
  coherence_cohesion_band numeric,
  lexical_resource_band numeric,
  grammatical_accuracy_band numeric,
  teacher_feedback text,
  check (char_length(student_response) between 1 and 100000)
);
create index if not exists ielts_writing_student_date_idx on public.ielts_writing_submissions(student_id,submitted_at desc);
alter table public.ielts_writing_submissions enable row level security;
revoke all on public.ielts_writing_submissions from public,anon,authenticated;
grant select on public.ielts_writing_submissions to authenticated;

-- Require the authenticated profile to be an administrator or a real active,
-- linked teacher assigned at least one IELTS offering. No email/name fallback.
create or replace function public.can_grade_ielts_writing()
returns boolean language sql stable security definer set search_path=pg_catalog,public,auth
as $$
  select auth.uid() is not null and (
    public.is_admin() is true or exists (
      select 1 from public.profiles p
      join public.teachers t on t.user_id=p.id or (t.user_id is null and t.id=p.id)
      join public.class_offerings o on o.teacher_id=t.id
      join public.classes c on c.id=o.class_id
      join public.subjects s on s.id=o.subject_id
      where p.id=auth.uid() and p.role='teacher' and t.is_active is true
        and t.directory_archived_at is null
        and (lower(c.board_id::text)='ielts' or lower(c.grade::text)='ielts' or lower(s.name) like '%ielts%')
        and not exists(select 1 from public.roster r where r.profile_id=p.id and r.suspended is true)
    )
  )
$$;
revoke all on function public.can_grade_ielts_writing() from public,anon;
grant execute on function public.can_grade_ielts_writing() to authenticated;

drop policy if exists ielts_writing_read on public.ielts_writing_submissions;
create policy ielts_writing_read on public.ielts_writing_submissions for select to authenticated
using (student_id=auth.uid() or public.can_grade_ielts_writing());

-- The server derives student identity, submission timestamp and word count.
-- IDs are client generated UUIDs so an ambiguous network failure can be retried
-- without creating a duplicate or overwriting a different answer.
create or replace function public.submit_ielts_writing(
 p_id uuid,p_prompt_id text,p_prompt_title text,p_prompt_category text,
 p_prompt_text text,p_student_response text,p_student_stream text,p_time_spent_seconds int
) returns public.ielts_writing_submissions
language plpgsql security definer set search_path=pg_catalog,public,auth as $$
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
     where e.student_id=uid and (lower(c.board_id::text)='ielts' or lower(c.grade::text)='ielts' or lower(s.name) like '%ielts%')))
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
end $$;
revoke all on function public.submit_ielts_writing(uuid,text,text,text,text,text,text,int) from public,anon;
grant execute on function public.submit_ielts_writing(uuid,text,text,text,text,text,text,int) to authenticated;

create or replace function public.grade_ielts_writing(
 p_id uuid,p_task numeric,p_coherence numeric,p_lexical numeric,p_grammar numeric,p_feedback text
) returns public.ielts_writing_submissions
language plpgsql security definer set search_path=pg_catalog,public,auth as $$
declare uid uuid:=auth.uid(); out_row public.ielts_writing_submissions%rowtype; band numeric; n text;
begin
 if public.can_grade_ielts_writing() is distinct from true then raise exception 'Assigned IELTS teacher or administrator required' using errcode='42501'; end if;
 if exists(select 1 from unnest(array[p_task,p_coherence,p_lexical,p_grammar]) as a(x)
   where x is null or x<1 or x>9 or x*2<>trunc(x*2))
 then raise exception 'Each rubric band must be from 1 to 9 in half-band increments'; end if;
 if p_feedback is null or char_length(p_feedback)>20000 then raise exception 'Invalid feedback'; end if;
 band:=round((p_task+p_coherence+p_lexical+p_grammar)/2)/2;
 select full_name into n from public.profiles where id=uid;
 update public.ielts_writing_submissions set status='graded',graded_at=now(),teacher_id=uid,teacher_name=coalesce(n,'Assigned evaluator'),
 overall_band=band,task_achievement_band=p_task,coherence_cohesion_band=p_coherence,lexical_resource_band=p_lexical,
 grammatical_accuracy_band=p_grammar,teacher_feedback=p_feedback where id=p_id returning * into out_row;
 if out_row.id is null then raise exception 'Submission not found'; end if;
 return out_row;
end $$;
revoke all on function public.grade_ielts_writing(uuid,numeric,numeric,numeric,numeric,text) from public,anon;
grant execute on function public.grade_ielts_writing(uuid,numeric,numeric,numeric,numeric,text) to authenticated;
