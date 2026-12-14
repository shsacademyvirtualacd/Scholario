begin;

do $$ begin
  if exists(select 1 from public.sch_live_attempts) then
    raise exception 'Existing exam attempts must be reviewed before requiring application approval.';
  end if;
end $$;

create table public.sch_exam_applications (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  class_id uuid not null references public.classes(id),
  grade text not null,
  stream_key text not null,
  motivation text not null check (char_length(btrim(motivation)) between 20 and 600),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  submitted_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  review_note text check (char_length(review_note)<=240),
  foreign key(grade,stream_key) references public.sch_live_papers(grade,stream_key)
);
create index sch_exam_applications_queue on public.sch_exam_applications(status,submitted_at,student_id);
alter table public.sch_exam_applications enable row level security;
revoke all on public.sch_exam_applications from public,anon,authenticated,service_role;
grant select on public.sch_exam_applications to service_role;

create function public.sch_exam_application_scope(uid uuid)
returns table(class_id uuid,grade text,stream_key text)
language sql stable security definer set search_path='' as $$
  select c.id,case when c.board_id='ielts' then 'IELTS' else c.grade::text end,
    public.sch_stream_key(c.grade::text,coalesce(s.name,to_jsonb(p)->>'stream'))
  from public.profiles p join public.classes c on c.id=p.class_id
    left join public.streams s on s.id=p.stream_id and s.class_id=c.id
  where p.id=uid and (c.board_id='ielts' or c.board_id in ('fbise','punjab','sindh','kpk','balochistan'));
$$;
revoke all on function public.sch_exam_application_scope(uuid) from public,anon,authenticated,service_role;

create function public.sch_exam_application(statement text default null, accept_rules boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  scope record;
  application public.sch_exam_applications%rowtype;
  exam public.sch_live_papers%rowtype;
  label text;
  can_apply boolean;
  same_scope boolean;
begin
  if not public.sch_active_student(uid) then
    return jsonb_build_object('status','ineligible','canApply',false);
  end if;
  select * into scope from public.sch_exam_application_scope(uid);
  if scope.class_id is null or scope.stream_key is null then
    return jsonb_build_object('status','unassigned','canApply',false);
  end if;
  select * into exam from public.sch_live_papers e where (e.grade,e.stream_key)=(scope.grade,scope.stream_key);
  select c.label into label from public.sch_live_stream_catalog c where (c.grade,c.stream_key)=(scope.grade,scope.stream_key);
  can_apply := coalesce(exam.opens is not null and clock_timestamp()<exam.closes,false)
    and not exists(select 1 from public.sch_live_state where awarded_at is not null);
  if statement is not null then
    if not can_apply then raise exception 'Applications are not open for this grade and stream.'; end if;
    if not coalesce(accept_rules,false) or char_length(btrim(statement)) not between 20 and 600 then
      raise exception 'Enter 20 to 600 characters and accept the exam rules.';
    end if;
    insert into public.sch_exam_applications as current_application(student_id,class_id,grade,stream_key,motivation)
    values(uid,scope.class_id,scope.grade,scope.stream_key,btrim(statement))
    on conflict(student_id) do update set
      class_id=excluded.class_id,grade=excluded.grade,stream_key=excluded.stream_key,
      motivation=excluded.motivation,status='pending',submitted_at=clock_timestamp(),
      review_note=null,decided_at=null,decided_by=null
    where (current_application.class_id,current_application.grade,current_application.stream_key)
      is distinct from (excluded.class_id,excluded.grade,excluded.stream_key)
      and not exists(select 1 from public.sch_live_attempts where student_id=uid);
  end if;
  select * into application from public.sch_exam_applications where student_id=uid;
  same_scope := application.student_id is not null and
    (application.class_id,application.grade,application.stream_key)=(scope.class_id,scope.grade,scope.stream_key);
  return jsonb_build_object(
    'status',case when same_scope then application.status
      when application.student_id is not null then 'changed' when can_apply then 'not_applied' else 'closed' end,
    'canApply',can_apply and not same_scope and not exists(select 1 from public.sch_live_attempts where student_id=uid),
    'grade',scope.grade,'stream',label,'closes',exam.closes,
    'submittedAt',case when same_scope then application.submitted_at end,
    'note',case when same_scope and application.status='declined' then application.review_note end
  );
end;
$$;
revoke all on function public.sch_exam_application(text,boolean) from public,anon;
grant execute on function public.sch_exam_application(text,boolean) to authenticated;

create function public.sch_exam_application_review(target uuid, decision text, note text, reviewer uuid, expected_time timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  application public.sch_exam_applications%rowtype;
  scope record;
begin
  if not exists(select 1 from public.profiles where id=reviewer and role::text='admin') then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  if decision is null or decision not in ('approved','declined') or char_length(coalesce(note,''))>240 then
    raise exception 'Choose an approval or decline decision.';
  end if;
  select * into application from public.sch_exam_applications where student_id=target for update;
  if not found or expected_time is null or application.submitted_at<>expected_time then
    raise exception 'This application changed. Refresh the list before making a decision.';
  end if;
  if application.status=decision then return jsonb_build_object('ok',true); end if;
  if exists(select 1 from public.sch_live_attempts where student_id=target) then
    raise exception 'This student has started their exam. Their approval can no longer be changed.';
  end if;
  if decision='approved' then
    select * into scope from public.sch_exam_application_scope(target);
    if not public.sch_active_student(target) or
      (application.class_id,application.grade,application.stream_key)
        is distinct from (scope.class_id,scope.grade,scope.stream_key) then
      raise exception 'The student must be active and assigned to the same class and stream as the application.';
    end if;
    if not exists (select 1 from public.sch_live_papers e where
      (e.grade,e.stream_key)=(application.grade,application.stream_key) and e.closes>clock_timestamp()) then
      raise exception 'This examination window is closed.';
    end if;
  end if;
  update public.sch_exam_applications set
    status=decision,decided_at=clock_timestamp(),decided_by=reviewer,
    review_note=case when decision='declined' then nullif(btrim(note),'') end
    where student_id=target;
  return jsonb_build_object('ok',true,'status',decision);
end;
$$;
revoke all on function public.sch_exam_application_review(uuid,text,text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.sch_exam_application_review(uuid,text,text,uuid,timestamptz) to service_role;

-- Check approval in the same database transaction as every exam action.
-- Holding a shared application lock prevents a concurrent revocation/start race.
alter function public.sch_live_exam(text,uuid,int,text) rename to sch_live_exam_approved_core;
revoke all on function public.sch_live_exam_approved_core(text,uuid,int,text) from public,anon,authenticated,service_role;

create function public.sch_live_exam(operation text, seat_id uuid, question_no int default null, answer_text text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  application public.sch_exam_applications%rowtype;
  scope record;
begin
  select * into application from public.sch_exam_applications where student_id=auth.uid() for share;
  if not found or application.status<>'approved' then
    raise exception 'An approved scholarship application is required.' using errcode='42501';
  end if;
  select * into scope from public.sch_exam_application_scope(auth.uid());
  if (application.class_id,application.grade,application.stream_key)
     is distinct from (scope.class_id,scope.grade,scope.stream_key) then
    raise exception 'Your class or stream changed. Submit an updated scholarship application.' using errcode='42501';
  end if;
  return public.sch_live_exam_approved_core(operation,seat_id,question_no,answer_text);
end;
$$;
revoke all on function public.sch_live_exam(text,uuid,int,text) from public,anon;
grant execute on function public.sch_live_exam(text,uuid,int,text) to authenticated;
notify pgrst,'reload schema';
commit;
