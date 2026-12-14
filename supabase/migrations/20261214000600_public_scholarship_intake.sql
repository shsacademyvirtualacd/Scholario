begin;

create view public.sch_intake_tracks with (security_invoker=true) as
select distinct on (c.id,p.stream_key) c.id as class_id,s.id as stream_id,c.board_id as board,p.grade,p.stream_key,k.label,p.closes
from public.classes c join public.streams s on s.class_id=c.id
join public.sch_live_papers p on p.grade=(case when c.board_id='ielts' then 'IELTS' else c.grade::text end)
  and p.stream_key=public.sch_stream_key(c.grade::text,s.name)
join public.sch_live_stream_catalog k on (k.grade,k.stream_key)=(p.grade,p.stream_key)
where c.board_id in ('fbise','punjab','sindh','kpk','balochistan','ielts')
  and p.opens is not null and p.closes>now()
  and not exists(select 1 from public.sch_live_state where awarded_at is not null)
order by c.id,p.stream_key,s.id;
revoke all on public.sch_intake_tracks from public,anon,authenticated;
grant select on public.sch_intake_tracks to service_role;

create table public.sch_public_applications (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email=lower(btrim(email)) and length(email)<=254),
  full_name text not null check (length(btrim(full_name)) between 2 and 100),
  class_id uuid not null references public.classes(id),
  grade text not null,
  stream_key text not null,
  motivation text not null check (length(btrim(motivation)) between 20 and 600),
  created_at timestamptz not null default clock_timestamp(),
  verified_at timestamptz,
  status text not null default 'unverified' check (status in ('unverified','pending','approved','declined')),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  student_id uuid references public.profiles(id) on delete set null,
  foreign key (grade,stream_key) references public.sch_live_papers(grade,stream_key)
);
create index sch_public_queue on public.sch_public_applications(status,verified_at,id);
alter table public.sch_public_applications enable row level security;
revoke all on public.sch_public_applications from public,anon,authenticated,service_role;
grant select on public.sch_public_applications to service_role;

create table public.sch_intake_throttle (
  bucket text not null,
  hour_start timestamptz not null,
  hits int not null,
  primary key(bucket,hour_start)
);
alter table public.sch_intake_throttle enable row level security;
revoke all on public.sch_intake_throttle from public,anon,authenticated,service_role;
create function public.sch_intake_limit(bucket_key text, max_hits int) returns boolean
language plpgsql security definer set search_path='' as $$
declare n int; h timestamptz:=date_trunc('hour',now(),'UTC');
begin
  delete from public.sch_intake_throttle where hour_start < h-interval '2 hours';
  insert into public.sch_intake_throttle as t values(bucket_key,h,1)
  on conflict(bucket,hour_start) do update set hits=t.hits+1 where t.hits < max_hits
  returning hits into n;
  return n is not null;
end $$;

create function public.sch_intake_submit(address text, name text, chosen_class uuid, chosen_stream text, reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare chosen record; result uuid;
begin
  select * into chosen from public.sch_intake_tracks where class_id=chosen_class and stream_key=chosen_stream;
  if not found then raise exception 'This exam is no longer accepting applications.'; end if;
  -- Never replace a student, change an existing account, or leak account existence.
  if exists(select 1 from auth.users where lower(email)=address) or
     exists(select 1 from public.roster where lower(email)=address) then return null; end if;
  insert into public.sch_public_applications as a(email,full_name,class_id,grade,stream_key,motivation)
    values(address,name,chosen.class_id,chosen.grade,chosen.stream_key,reason)
    on conflict(email) do update set full_name=excluded.full_name, class_id=excluded.class_id,
      grade=excluded.grade,stream_key=excluded.stream_key,motivation=excluded.motivation,
      created_at=clock_timestamp(),id=gen_random_uuid()
    where a.status='unverified' and a.created_at<clock_timestamp()-interval '24 hours'
    returning id into result;
  if result is null then
    select id into result from public.sch_public_applications where email=address and status='unverified'
      and (full_name,class_id,stream_key,motivation)=(name,chosen_class,chosen_stream,reason);
  end if;
  return result;
end $$;

create function public.sch_intake_verify(application_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  update public.sch_public_applications a set status='pending',verified_at=clock_timestamp()
  where a.id=application_id and a.status='unverified'
    and a.created_at>clock_timestamp()-interval '24 hours'
    and exists(select 1 from public.sch_intake_tracks t where (t.class_id,t.stream_key)=(a.class_id,a.stream_key))
  returning a.id into result;
  if result is null then
    select id into result from public.sch_public_applications
      where id=application_id and status='pending' and verified_at>clock_timestamp()-interval '24 hours';
  end if;
  return result;
end $$;

create function public.sch_intake_account(application_id uuid)
returns uuid language sql stable security definer set search_path='' as $$
  select u.id from auth.users u join public.sch_public_applications a on lower(u.email)=a.email
  where a.id=application_id and u.raw_app_meta_data->>'scholarship_intake'=a.id::text
$$;

create function public.sch_intake_review(application_id uuid, reviewer uuid, decision text)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.sch_public_applications%rowtype; t record; uid uuid;
begin
  if not exists(select 1 from public.profiles where id=reviewer and role::text='admin') then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  select * into a from public.sch_public_applications where id=application_id for update;
  if not found or a.verified_at is null or decision not in ('approved','declined') then
    raise exception 'Choose a verified application and a decision.';
  end if;
  if a.status=decision then return a.student_id; end if;
  if a.status<>'pending' then raise exception 'This application already has a decision.'; end if;
  if decision='approved' then
    select * into t from public.sch_intake_tracks where (class_id,grade,stream_key)=(a.class_id,a.grade,a.stream_key);
    if not found then raise exception 'This exam is no longer accepting applications.'; end if;
    uid:=public.sch_intake_account(a.id);
    if uid is null or exists(select 1 from public.roster where lower(email)=a.email) then
      raise exception 'The applicant must use the existing student account or contact the academy.';
    end if;
    insert into public.profiles(id,role,full_name,class_id,stream_id,plan_type,onboarding_complete)
      values(uid,'student',a.full_name,t.class_id,t.stream_id,'custom',true)
      on conflict(id) do update set full_name=excluded.full_name,class_id=excluded.class_id,
        stream_id=excluded.stream_id,plan_type='custom',onboarding_complete=true
      where profiles.role::text='student';
    if not found then raise exception 'Account is not a student.'; end if;
    insert into public.roster(id,email,full_name,role,class_ids,profile_id)
      values(public.generate_unique_student_id(),a.email,a.full_name,'student',array[a.class_id],uid);
    insert into public.fee_statuses(student_id,status) values(uid,'unpaid') on conflict(student_id) do nothing;
    insert into public.sch_exam_applications(student_id,class_id,grade,stream_key,motivation,status,submitted_at,decided_at,decided_by)
      values(uid,a.class_id,a.grade,a.stream_key,a.motivation,'approved',a.verified_at,clock_timestamp(),reviewer);
  end if;
  update public.sch_public_applications set status=decision, student_id=uid,
    decided_by=reviewer,decided_at=clock_timestamp() where id=a.id;
  return uid;
end $$;
revoke all on function public.sch_intake_limit(text,int),public.sch_intake_submit(text,text,uuid,text,text),
 public.sch_intake_verify(uuid),public.sch_intake_account(uuid),public.sch_intake_review(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.sch_intake_limit(text,int),public.sch_intake_submit(text,text,uuid,text,text),
 public.sch_intake_verify(uuid),public.sch_intake_account(uuid),public.sch_intake_review(uuid,uuid,text) to service_role;
notify pgrst,'reload schema';
commit;
