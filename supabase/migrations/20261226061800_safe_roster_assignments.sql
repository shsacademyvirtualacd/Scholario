-- Additive, admin-only transactions. Existing table policies are unchanged.
-- Deliberately refuse enrollment removals until historical FK and access semantics
-- are verified and an archival/active-enrollment migration is available.
create or replace function public.save_student_roster_academics(
 p_roster_id text, p_expected_profile_id text, p_name text,
 p_board_id text, p_class_id text, p_stream_id text,
 p_plan_type text, p_subjects text[]
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public
as $$
declare
 r public.roster%rowtype;
 pr public.profiles%rowtype;
 cl public.classes%rowtype;
 st public.streams%rowtype;
 payload public.profiles%rowtype;
 roster_payload public.roster%rowtype;
 desired text[];
 chosen text[];
 matched text[];
 cnt integer;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 if nullif(btrim(p_name),'') is null or p_plan_type not in ('all','custom') or p_plan_type is null then raise exception 'Invalid student profile change'; end if;
 select * into strict r from public.roster where id=p_roster_id and role='student' for update;
 if r.profile_id is null or r.profile_id::text is distinct from p_expected_profile_id then raise exception 'Student roster/profile link changed'; end if;
 select * into strict pr from public.profiles where id=r.profile_id and role='student' for update;
 select * into strict cl from public.classes where id::text=p_class_id and board_id::text=p_board_id;
 if nullif(p_stream_id,'') is not null then
   select * into strict st from public.streams where id::text=p_stream_id and class_id=cl.id;
 end if;
 select coalesce(array_agg(distinct lower(btrim(x)) order by lower(btrim(x))),array[]::text[]) into chosen
 from unnest(coalesce(p_subjects,array[]::text[])) x where nullif(btrim(x),'') is not null;
 if (p_plan_type='custom' and cardinality(chosen)=0) or (p_plan_type='all' and cardinality(chosen)>0) then raise exception 'Invalid subject selection'; end if;
 -- Lock existing enrollments; retain their primary keys, dates and counters.
 perform 1 from public.enrollments where student_id=pr.id for update;
 -- Validate class/stream/subjects on the server. Stream-specific offerings and shared
 -- offerings are allowed only if the subject is mapped into the chosen stream.
 select coalesce(array_agg(distinct o.id::text order by o.id::text),array[]::text[]),
        coalesce(array_agg(distinct lower(btrim(s.name)) order by lower(btrim(s.name))),array[]::text[])
 into desired,matched
 from public.class_offerings o join public.subjects s on s.id=o.subject_id
 where o.class_id=cl.id
 and ((st.id is null and o.stream_id is null) or (st.id is not null and (o.stream_id=st.id or o.stream_id is null)
      and exists(select 1 from public.stream_subjects ss where ss.stream_id=st.id and ss.subject_id=o.subject_id)))
 and (p_plan_type='all' or lower(btrim(s.name))=any(chosen));
 if cardinality(desired)=0 or (p_plan_type='custom' and matched is distinct from chosen) then raise exception 'No complete eligible offering set for the selection'; end if;
 perform 1 from public.class_offerings where id::text=any(desired) order by id for share;
 if exists(select 1 from public.enrollments e where e.student_id=pr.id and not(e.offering_id::text=any(desired))) then
   raise exception 'Enrollment removal is blocked to preserve attendance/results. Existing records were not changed.';
 end if;
 -- No DELETE, no UPDATE to existing enrollments, no fee/auth/role updates.
 -- Existing unique constraint is relied on; validate before application.
 insert into public.enrollments(student_id,offering_id,total_classes)
 select pr.id,o.id,48 from public.class_offerings o
 where o.id::text=any(desired)
 and not exists(select 1 from public.enrollments e where e.student_id=pr.id and e.offering_id=o.id)
 on conflict do nothing;
 if exists(select 1 from unnest(desired) d where not exists(select 1 from public.enrollments e where e.student_id=pr.id and e.offering_id::text=d)) then raise exception 'Enrollment additions not confirmed'; end if;
 -- jsonb_populate_record respects the existing column types (text/uuid/array).
 payload := jsonb_populate_record(null::public.profiles,jsonb_build_object(
 'full_name',btrim(p_name),'board_id',cl.board_id,'class_id',cl.id,'stream_id',st.id,
 'stream',coalesce(st.name,'General'),'plan_type',p_plan_type,
 'subjects',case when p_plan_type='custom' then to_jsonb(matched) else 'null'::jsonb end
 ));
 -- Use canonical display names rather than case-folded values.
 if p_plan_type='custom' then
   payload := jsonb_populate_record(payload,jsonb_build_object('subjects',
       (select jsonb_agg(v.name order by v.name) from (select distinct s.name
        from public.class_offerings o join public.subjects s on s.id=o.subject_id
        where o.id::text=any(desired)) v)));
 end if;
 roster_payload:=jsonb_populate_record(null::public.roster,jsonb_build_object('class_ids',jsonb_build_array(cl.id)));
 update public.profiles set full_name=payload.full_name,board_id=payload.board_id,class_id=payload.class_id,
 stream_id=payload.stream_id,stream=payload.stream,plan_type=payload.plan_type,subjects=payload.subjects
 where id=pr.id and role='student';
 get diagnostics cnt=row_count;
 if cnt<>1 then raise exception 'Profile update not confirmed'; end if;
 update public.roster set full_name=payload.full_name,class_ids=roster_payload.class_ids
 where id=r.id and profile_id=pr.id and role='student';
 get diagnostics cnt=row_count;
 if cnt<>1 then raise exception 'Roster update not confirmed'; end if;
 if exists(select 1 from unnest(desired) d where not exists(select 1 from public.enrollments e where e.student_id=pr.id and e.offering_id::text=d)) then raise exception 'Enrollment verification after profile update failed'; end if;
 return jsonb_build_object('profile_id',pr.id,'offering_ids',desired,'saved',true);
end $$;
revoke all on function public.save_student_roster_academics(text,text,text,text,text,text,text,text[]) from public,anon;
grant execute on function public.save_student_roster_academics(text,text,text,text,text,text,text,text[]) to authenticated;

create or replace function public.save_teacher_roster_assignments(
 p_roster_id text, p_offering_ids text[]
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public
as $$
declare
 r public.roster%rowtype;
 t public.teachers%rowtype;
 rp public.roster%rowtype;
 desired text[];
 actual text[];
 cnt integer;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_offering_ids is null then raise exception 'Explicit offering selection required'; end if;
 select * into strict r from public.roster where id=p_roster_id and role='teacher' for update;
 if r.profile_id is not null then
   select * into strict t from public.teachers where user_id=r.profile_id for update;
 else
   select * into strict t from public.teachers where user_id is null and lower(email)=lower(r.email) for update;
 end if;
 select coalesce(array_agg(distinct x order by x),array[]::text[]) into desired
 from unnest(coalesce(p_offering_ids,array[]::text[])) x where nullif(btrim(x),'') is not null;
 -- Lock selected and currently assigned offering rows in stable order.
 perform 1 from public.class_offerings
 where teacher_id=t.id or id::text=any(desired) order by id for update;
 if (select count(*) from public.class_offerings where id::text=any(desired))<>cardinality(desired) then raise exception 'Selected offering unavailable'; end if;
 if exists(select 1 from public.class_offerings where id::text=any(desired) and teacher_id is not null and teacher_id<>t.id) then
   raise exception 'Selected offering belongs to another teacher';
 end if;
 update public.class_offerings set teacher_id=t.id where id::text=any(desired) and teacher_id is null;
 update public.class_offerings set teacher_id=null where teacher_id=t.id and not(id::text=any(desired));
 select coalesce(array_agg(id::text order by id::text),array[]::text[]) into actual from public.class_offerings where teacher_id=t.id;
 if actual is distinct from desired then raise exception 'Teacher assignment not confirmed'; end if;
 rp:=jsonb_populate_record(null::public.roster,jsonb_build_object('class_ids',to_jsonb(desired)));
 update public.roster set class_ids=rp.class_ids where id=r.id and role='teacher';
 get diagnostics cnt=row_count;
 if cnt<>1 then raise exception 'Roster assignment not confirmed'; end if;
 return jsonb_build_object('saved',true,'teacher_id',t.id,'offering_ids',actual);
end $$;
revoke all on function public.save_teacher_roster_assignments(text,text[]) from public,anon;
grant execute on function public.save_teacher_roster_assignments(text,text[]) to authenticated;
