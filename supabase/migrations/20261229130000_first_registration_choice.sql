-- Student's own first-time registration may replace an administrator's suggested
-- class. A verified server account calls this service-only transaction. No history
-- or fee rows are deleted; later edits remain under the existing admin guard.
BEGIN;
CREATE OR REPLACE FUNCTION public.sch_complete_assigned_first_registration(p_student_id uuid, p_name text, p_board_id text, p_class_id text, p_stream_id text, p_plan_type text, p_subjects text[], p_personal jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 if coalesce(auth.role(),'') <> 'service_role' then raise exception 'Service access required' using errcode='42501'; end if;
 if nullif(btrim(p_name),'') is null or p_plan_type not in ('all','custom') or p_plan_type is null then raise exception 'Invalid student profile change'; end if;
 select * into strict r from public.roster where profile_id=p_student_id and role='student'
   and suspended is not true and fee_suspended is not true and awaiting_termination is not true for update;
 select * into strict pr from public.profiles where id=p_student_id and role='student' for update;
 if pr.onboarding_complete is true then raise exception 'Registration already complete; ask administration to change courses' using errcode='42501'; end if;
 if pr.class_id is null then raise exception 'No prepared class to correct'; end if;
 if not exists(select 1 from auth.users u where u.id=pr.id and lower(u.email)=lower(r.email)) then raise exception 'Student account link could not be verified' using errcode='42501'; end if;
 if coalesce(p_personal->>'phone','') !~ '^\+92 ?3[0-9]{9}$' or p_personal->>'consent' is distinct from 'true' then raise exception 'Valid contact and policy consent required'; end if;
 if not exists(select 1 from auth.users u where u.id=pr.id) then raise exception 'Link the existing sign-in account before changing academic enrollment'; end if;
 select * into strict cl from public.classes where id::text=p_class_id and board_id::text=p_board_id;
 if nullif(p_stream_id,'') is not null then
   select * into strict st from public.streams where id::text=p_stream_id and class_id=cl.id;
 end if;
 select coalesce(array_agg(distinct lower(btrim(x)) order by lower(btrim(x))),array[]::text[]) into chosen
 from unnest(coalesce(p_subjects,array[]::text[])) x where nullif(btrim(x),'') is not null;
 if (p_plan_type='custom' and cardinality(chosen)=0) or (p_plan_type='all' and cardinality(chosen)>0) then raise exception 'Invalid subject selection'; end if;
 -- A first-time class correction does not grant a larger paid package or rewrite fee records.
 perform 1 from public.fee_statuses where student_id=pr.id for update;
 if exists(select 1 from public.fee_statuses f where f.student_id=pr.id and f.status::text='paid')
    and lower(coalesce(pr.plan_type,''))='custom'
    and (p_plan_type<>'custom' or cardinality(chosen)>coalesce(cardinality(pr.subjects),0)) then
   raise exception 'The selected plan exceeds the paid subject package; contact administration' using errcode='P0001';
 end if;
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
 -- Set difference, not delete/reinsert. Re-selecting an old offering reactivates the same UUID.
 update public.enrollments set retired_at=clock_timestamp()
 where student_id=pr.id and retired_at is null and not(offering_id::text=any(desired));
 update public.enrollments set retired_at=null
 where student_id=pr.id and retired_at is not null and offering_id::text=any(desired);
 insert into public.enrollments(student_id,offering_id,total_classes)
 select pr.id,o.id,48 from public.class_offerings o
 where o.id::text=any(desired)
 and not exists(select 1 from public.enrollments e where e.student_id=pr.id and e.offering_id=o.id)
 on conflict do nothing;
 if (select array_agg(distinct e.offering_id::text order by e.offering_id::text) from public.enrollments e where e.student_id=pr.id and e.retired_at is null) is distinct from desired then
   raise exception 'Active enrollment set was not confirmed';
 end if;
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
 stream_id=payload.stream_id,stream=payload.stream,plan_type=payload.plan_type,subjects=payload.subjects,
 examination_board=case when pr.board_id=payload.board_id and pr.class_id=payload.class_id then pr.examination_board else null end,
 phone=p_personal->>'phone',referral_source=nullif(p_personal->>'referral_source',''),referral_source_other=nullif(p_personal->>'referral_source_other',''),
 joining_goals=ARRAY(select jsonb_array_elements_text(coalesce(p_personal->'joining_goals','[]'::jsonb))),
 joining_goals_other=nullif(p_personal->>'joining_goals_other',''),terms_accepted_at=clock_timestamp(),policy_version='2026.1',
 onboarding_complete=true,admin_academic_plan_managed_at=clock_timestamp()
 where id=pr.id and role='student' and onboarding_complete is not true;
 get diagnostics cnt=row_count;
 if cnt<>1 then raise exception 'Profile update not confirmed'; end if;
 update public.roster set full_name=payload.full_name,class_ids=roster_payload.class_ids
 where id=r.id and profile_id=pr.id and role='student';
 get diagnostics cnt=row_count;
 if cnt<>1 then raise exception 'Roster update not confirmed'; end if;
 if (select array_agg(distinct e.offering_id::text order by e.offering_id::text) from public.enrollments e where e.student_id=pr.id and e.retired_at is null) is distinct from desired then raise exception 'Enrollment verification after profile update failed'; end if;
 return jsonb_build_object('profile_id',pr.id,'class_id',cl.id,'offering_ids',desired,'saved',true);
end $function$;
REVOKE ALL ON FUNCTION public.sch_complete_assigned_first_registration(uuid,text,text,text,text,text,text[],jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sch_complete_assigned_first_registration(uuid,text,text,text,text,text,text[],jsonb) TO service_role;
-- A student cannot reopen the one-time override by clearing onboarding_complete.
CREATE OR REPLACE FUNCTION public.sch_guard_completed_assigned_registration() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.role='student' AND OLD.onboarding_complete IS TRUE AND OLD.admin_academic_plan_managed_at IS NOT NULL
    AND NEW.onboarding_complete IS DISTINCT FROM TRUE
    AND NOT (coalesce(public.is_admin(),false) OR coalesce(auth.role(),'')='service_role') THEN
   RAISE EXCEPTION 'Registration already complete; ask administration to update academic details' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sch_guard_completed_assigned_registration() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER sch_guard_completed_assigned_registration BEFORE UPDATE ON public.profiles
 FOR EACH ROW EXECUTE FUNCTION public.sch_guard_completed_assigned_registration();
COMMIT;
