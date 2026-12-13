begin;
create table public.session_papers (
 id uuid primary key default gen_random_uuid(),
 course uuid not null references public.class_offerings(id),
 author uuid not null default auth.uid(),
 title text not null check(length(trim(title)) between 1 and 150),
 opens timestamptz not null, closes timestamptz not null check(closes > opens and isfinite(closes)),
 body text not null check(length(trim(body)) between 1 and 50000),
 pdf text check(length(pdf)<=4200000 and pdf like 'data:application/pdf;base64,JVBER%'),
 unique(course,opens)
);
create table public.session_answers (
 paper uuid references public.session_papers(id),
 student uuid default auth.uid(),
 answer text not null check(length(trim(answer)) between 1 and 50000),
 pdf text check(length(pdf)<=4200000 and pdf like 'data:application/pdf;base64,JVBER%'),
 saved timestamptz not null default clock_timestamp(),
 final boolean not null,
 feedback text check(length(feedback)<=2000),
 primary key(paper,student)
);
alter table public.session_papers enable row level security;
alter table public.session_answers enable row level security;
revoke all on public.session_papers,public.session_answers from public,anon,authenticated;

-- No client table access. Recheck the current assignment on every operation.
create function public.session_center(action text, args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid := auth.uid();
 actor text;
 courses uuid[];
 labels jsonb;
 target public.session_papers%rowtype;
 staff boolean;
begin
 select p.role::text into actor from public.profiles p
 join auth.users u on u.id=p.id
 left join public.roster r on r.role::text=p.role::text and lower(r.email)=lower(u.email)
 and (r.profile_id is null or r.profile_id=p.id)
 where p.id=uid and (p.role::text='admin' or r.email is not null) and not coalesce(r.suspended,false)
 and (p.role::text <> 'student' or not coalesce(r.fee_suspended,false));
 if actor is null then raise exception 'No active session access'; end if;
 staff := actor in ('teacher','admin');
 select coalesce(array_agg(o.id),'{}'),coalesce(jsonb_object_agg(o.id,
 concat_ws(' · ',c.grade,s.name,st.name,t.full_name)), '{}')
 into courses,labels
 from public.class_offerings o join public.classes c on c.id=o.class_id
 join public.subjects s on s.id=o.subject_id
 left join public.streams st on st.id=nullif(to_jsonb(o)->>'stream_id','')::uuid
 left join public.teachers t on t.id=o.teacher_id
 where c.board_id='fbise' and c.grade in ('9','10','11') and (
 actor='admin' or (actor='teacher' and coalesce(t.is_active,true) and
 (o.teacher_id=uid or lower(t.email)=(select lower(email) from auth.users where id=uid)))
 or (actor='student' and exists(select 1 from public.enrollments e where e.student_id=uid and e.offering_id=o.id)));
 if action='list' then
 return jsonb_build_object('staff',staff,'courses',labels,'now',clock_timestamp(),'papers',
 coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'course',p.course,'title',p.title,
 'opens',p.opens,'closes',p.closes,'saved',a.saved,'final',a.final,'feedback',a.feedback)
 order by p.opens) from public.session_papers p left join public.session_answers a
 on a.paper=p.id and a.student=uid where p.course=any(courses)), '[]'));
 elsif action='publish' and staff and (args->>'course')::uuid=any(courses) then
 if (args->>'opens')::timestamptz <= clock_timestamp() then raise exception 'Choose a future opening time'; end if;
 insert into public.session_papers(course,title,opens,closes,body,pdf)
 values((args->>'course')::uuid,args->>'title',(args->>'opens')::timestamptz,
 (args->>'closes')::timestamptz,args->>'body',args->>'pdf');
 return 'true';
 end if;
 select * into target from public.session_papers where id=(args->>'id')::uuid and course=any(courses);
 if not found then raise exception 'Paper unavailable'; end if;
 if action='cancel' and staff then
 delete from public.session_papers where id=target.id and opens>clock_timestamp();
 if found then return 'true'; end if;
 elsif action='read' and (staff or clock_timestamp()>=target.opens and clock_timestamp()<target.closes) then
 return jsonb_build_object('body',target.body,'pdf',target.pdf,'answers',
 coalesce((select jsonb_agg(jsonb_build_object('student',a.student,'name',p.full_name,
 'answer',a.answer,'saved',a.saved,'feedback',a.feedback,'attached',a.pdf is not null))
 from public.session_answers a left join public.profiles p on p.id=a.student
 where a.paper=target.id and (case when staff then a.final or clock_timestamp()>=target.closes else a.student=uid end)), '[]'));
 elsif action='download' and staff then
 return (select to_jsonb(pdf) from public.session_answers where paper=target.id and student=(args->>'student')::uuid and (final or clock_timestamp()>=target.closes));
 elsif action='review' and staff then
 update public.session_answers set feedback=args->>'feedback' where paper=target.id and student=(args->>'student')::uuid and (final or clock_timestamp()>=target.closes);
 if found then return 'true'; end if;
 elsif action in ('save','submit') and actor='student' and clock_timestamp()>=target.opens and clock_timestamp()<target.closes then
 insert into public.session_answers as a(paper,answer,pdf,final)
 values(target.id,args->>'answer',args->>'pdf',action='submit')
 on conflict(paper,student) do update set answer=excluded.answer,pdf=coalesce(excluded.pdf,a.pdf),
 final=excluded.final,saved=clock_timestamp() where not a.final and clock_timestamp()<target.closes;
 if found then return 'true'; end if;
 end if;
 raise exception 'Action unavailable. Check the deadline and submission status.';
end $$;
revoke all on function public.session_center(text,jsonb) from public,anon;
grant execute on function public.session_center(text,jsonb) to authenticated;
commit;
