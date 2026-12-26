-- Explicit, revocable-in-principle admin teacher preparation marker. No placeholder
-- profile, no account deletion, no changes to prevent_role_escalation or student RLS.
create table if not exists public.prepared_teacher_accounts(
 roster_id text primary key references public.roster(id),
 teacher_id uuid not null unique references public.teachers(id),
 email_normalized text not null unique,
 bound_auth_id uuid unique,
 prepared_phone text,
 prepared_by uuid not null,
 prepared_at timestamptz not null default now()
);
alter table public.prepared_teacher_accounts enable row level security;
revoke all on public.prepared_teacher_accounts from public,anon,authenticated;

-- Narrow staff roster-link guard. Legacy student link function is retained
-- exactly for non-teacher updates; its destructive migration body must not run
-- when linking a verified teacher to the auth identity.
create or replace function public.guard_prepared_teacher_roster_link()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare p public.prepared_teacher_accounts%rowtype;
begin
 if new.profile_id is null then raise exception 'Teacher link removal requires separate administrator review'; end if;
 select * into p from public.prepared_teacher_accounts where roster_id=old.id;
 if p.roster_id is null then raise exception 'Teacher access must be prepared by an administrator'; end if;
 if new.role<>'teacher' or new.suspended is true
    or p.bound_auth_id is distinct from new.profile_id
    or lower(btrim(new.email)) is distinct from p.email_normalized
    or (auth.uid() is distinct from new.profile_id and public.is_admin() is distinct from true)
    or not exists(select 1 from auth.users u where u.id=new.profile_id and u.email_confirmed_at is not null and lower(btrim(u.email))=p.email_normalized)
    or not exists(select 1 from public.profiles pr where pr.id=new.profile_id and pr.role='teacher')
    or not exists(select 1 from public.teachers t where t.id=p.teacher_id and t.user_id=new.profile_id and t.is_active is true)
 then raise exception 'Verified teacher preparation is required'; end if;
 if old.profile_id is not null and old.profile_id is distinct from new.profile_id and exists(select 1 from auth.users u where u.id=old.profile_id) then
   raise exception 'Existing authenticated account cannot be transferred';
 end if;
 return new;
end $$;
revoke all on function public.guard_prepared_teacher_roster_link() from public,anon,authenticated;

-- Exact verified production trigger name and timing; preserve legacy function
-- for every non-teacher profile-link update (no role-guard changes).
drop trigger if exists trg_roster_profile_link on public.roster;
create trigger trg_roster_profile_link before update on public.roster
 for each row when (old.profile_id is distinct from new.profile_id and new.role<>'teacher')
 execute function public.handle_roster_profile_link();
drop trigger if exists trg_prepared_teacher_profile_link on public.roster;
create trigger trg_prepared_teacher_profile_link before update on public.roster
 for each row when (old.profile_id is distinct from new.profile_id and new.role='teacher')
 execute function public.guard_prepared_teacher_roster_link();

create or replace function public.prepare_teacher_account(
 p_email text,p_full_name text,p_offering_ids text[],p_phone text default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare
 addr text:=lower(btrim(p_email));
 nm text:=btrim(p_full_name);
 phone_value text:=nullif(btrim(p_phone),'');
 r public.roster%rowtype;
 t public.teachers%rowtype;
 pr public.profiles%rowtype;
 u auth.users%rowtype;
 marker public.prepared_teacher_accounts%rowtype;
 selected text[];
 actual uuid[];
 roster_count int;
 teacher_count int;
 user_count int;
 verified_user uuid;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 if addr is null or addr !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or nullif(nm,'') is null
 or p_offering_ids is null then raise exception 'Valid email, name and explicit offering selection required'; end if;
 -- Serialize preparation/claim for same normalized email. Row locks and
 -- ambiguity checks below preserve existing rows rather than choosing one.
 perform pg_advisory_xact_lock(hashtextextended('prepared-teacher:'||addr,0));
 select count(*) into user_count from auth.users where lower(btrim(email))=addr;
 if user_count>1 then raise exception 'Ambiguous authenticated email; administrator review required'; end if;
 select * into u from auth.users where lower(btrim(email))=addr for share;
 if u.id is not null and u.email_confirmed_at is not null then verified_user:=u.id; end if;
 select count(*) into roster_count from public.roster where lower(btrim(email))=addr;
 if roster_count>1 then raise exception 'Ambiguous roster email; no profile was changed'; end if;
 select * into r from public.roster where lower(btrim(email))=addr for update;
 if r.id is not null and r.role='admin' then raise exception 'Administrator account cannot be prepared as teacher'; end if;
 if r.id is not null and r.suspended is true then raise exception 'Restore suspended account explicitly before preparing teacher access'; end if;
 if r.id is not null and r.profile_id is not null and r.profile_id is distinct from verified_user
   and exists(select 1 from auth.users au where au.id=r.profile_id) then
   raise exception 'Roster already linked to an authenticated account; verify its confirmed email first';
 end if;
 -- Do not replace prior prepared identity or bind a different actual account.
 if r.id is not null then
   select * into marker from public.prepared_teacher_accounts where roster_id=r.id for update;
   if marker.roster_id is not null and (marker.email_normalized is distinct from addr
       or (marker.bound_auth_id is not null and marker.bound_auth_id is distinct from verified_user)) then
       raise exception 'Existing prepared account identity conflict';
   end if;
 end if;
 -- A distinct teacher table ID is authoritative. Legacy placeholder IDs are
 -- accepted only when they match the roster record and have no conflicting identity.
 select count(*) into teacher_count from public.teachers x where
   lower(btrim(x.email))=addr or (r.profile_id is not null and x.id=r.profile_id)
   or (verified_user is not null and (x.user_id=verified_user or x.id=verified_user))
   or (marker.teacher_id is not null and x.id=marker.teacher_id);
 if teacher_count>1 then raise exception 'Ambiguous teacher rows; no identities merged'; end if;
 select * into t from public.teachers x where
   lower(btrim(x.email))=addr or (r.profile_id is not null and x.id=r.profile_id)
   or (verified_user is not null and (x.user_id=verified_user or x.id=verified_user))
   or (marker.teacher_id is not null and x.id=marker.teacher_id)
 for update;
 if t.id is not null and t.is_active is not true then raise exception 'Restore inactive teacher explicitly before preparing access'; end if;
 if t.id is not null and ((nullif(btrim(t.email),'') is not null and lower(btrim(t.email))<>addr)
   or (t.user_id is not null and t.user_id is distinct from verified_user
       and not(r.profile_id is not null and t.user_id=r.profile_id and not exists(select 1 from auth.users au where au.id=t.user_id)))) then
   raise exception 'Teacher identity conflicts with verified account';
 end if;
 if verified_user is not null then
   select * into pr from public.profiles where id=verified_user for update;
   if pr.id is not null and pr.role not in ('teacher','student') then raise exception 'Account role cannot be changed'; end if;
   if exists(select 1 from public.roster x where x.profile_id=verified_user and (r.id is null or x.id<>r.id)) then
     raise exception 'Authenticated profile already linked to another roster record';
   end if;
 end if;
 select coalesce(array_agg(distinct x order by x),array[]::text[]) into selected from unnest(p_offering_ids) x where nullif(btrim(x),'') is not null;
 perform 1 from public.class_offerings where id::text=any(selected) order by id for update;
 if (select count(*) from public.class_offerings where id::text=any(selected))<>cardinality(selected) then raise exception 'Selected offering unavailable'; end if;
 if exists(select 1 from public.class_offerings where id::text=any(selected) and teacher_id is not null and teacher_id is distinct from t.id) then
   raise exception 'Selected offering belongs to another teacher';
 end if;
 -- All checks precede writes. Admin explicitly promotes only the confirmed
 -- matching auth profile; preserve every existing enrollment/payment/old profile.
 if verified_user is not null then
   if pr.id is null then
     insert into public.profiles(id,role,full_name,onboarding_complete,phone)
     values(verified_user,'teacher',nm,true,phone_value);
   else
     -- No update to grade, enrollment, payments, or auth record.
     update public.profiles set role='teacher',onboarding_complete=true,
       phone=coalesce(phone_value,phone) where id=verified_user;
   end if;
 end if;
 if t.id is null then
   insert into public.teachers(id,full_name,email,user_id,is_active) values(gen_random_uuid(),nm,addr,verified_user,true) returning * into strict t;
 else
   update public.teachers set full_name=nm,email=addr,user_id=verified_user,is_active=true where id=t.id returning * into strict t;
 end if;
 update public.class_offerings set teacher_id=t.id where id::text=any(selected) and teacher_id is null;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into actual from public.class_offerings where teacher_id=t.id;
 if exists(select 1 from unnest(selected) x where not exists(select 1 from unnest(actual) a where a::text=x)) then raise exception 'Teacher assignment not confirmed'; end if;
 -- No new placeholder profile. New staff roster may be unlinked until confirmed.
 -- Existing legacy staff roster ID is retained; the old placeholder remains.
 if r.id is null then
   insert into public.roster(id,email,full_name,role,class_ids,profile_id,suspended)
   values(gen_random_uuid()::text,addr,nm,'teacher',actual,null,false) returning * into strict r;
 else
   update public.roster set full_name=nm,role='teacher',class_ids=actual,suspended=false
   where id=r.id returning * into strict r;
 end if;
 insert into public.prepared_teacher_accounts(roster_id,teacher_id,email_normalized,bound_auth_id,prepared_phone,prepared_by)
 values(r.id,t.id,addr,verified_user,phone_value,auth.uid())
 on conflict(roster_id) do update set bound_auth_id=excluded.bound_auth_id,
   prepared_phone=coalesce(excluded.prepared_phone,public.prepared_teacher_accounts.prepared_phone),
   prepared_by=excluded.prepared_by,prepared_at=now()
 where public.prepared_teacher_accounts.teacher_id=excluded.teacher_id and public.prepared_teacher_accounts.email_normalized=excluded.email_normalized
 returning * into strict marker;
 if verified_user is not null and r.profile_id is distinct from verified_user then
   update public.roster set profile_id=verified_user where id=r.id returning * into strict r;
 end if;
 return jsonb_build_object('saved',true,'roster_id',r.id,'teacher_id',t.id,'profile_id',verified_user,
   'needs_admin_confirmation',u.id is not null and verified_user is null,'phone_persisted',phone_value is not null);
end $$;
revoke all on function public.prepare_teacher_account(text,text,text[],text) from public,anon;
grant execute on function public.prepare_teacher_account(text,text,text[],text) to authenticated;

create or replace function public.claim_prepared_teacher_account()
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare
 uid uuid:=auth.uid();
 addr text;
 email_verified boolean;
 p public.prepared_teacher_accounts%rowtype;
 r public.roster%rowtype;
 t public.teachers%rowtype;
 pr public.profiles%rowtype;
begin
 if uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select lower(btrim(email)),email_confirmed_at is not null into addr,email_verified from auth.users where id=uid;
 if addr is null or email_verified is not true then
   return jsonb_build_object('linked',false,'needs_admin_confirmation',exists(select 1 from public.roster where lower(btrim(email))=addr and role='teacher'));
 end if;
 perform pg_advisory_xact_lock(hashtextextended('prepared-teacher:'||addr,0));
 select * into p from public.prepared_teacher_accounts where email_normalized=addr for update;
 if p.roster_id is null then
   -- Preserve legitimately linked pre-existing teachers without the new marker.
   -- This compatibility path never grants a teacher role or changes roster links.
   if not exists(select 1 from public.roster where lower(btrim(email))=addr and role='teacher') then
     return jsonb_build_object('linked',false,'needs_admin_confirmation',false);
   end if;
   if (select count(*) from auth.users where lower(btrim(email))=addr)<>1
     or (select count(*) from public.roster where lower(btrim(email))=addr)<>1
     or (select count(*) from public.roster where profile_id=uid)<>1 then
     return jsonb_build_object('linked',false,'needs_admin_confirmation',true);
   end if;
   select * into r from public.roster where lower(btrim(email))=addr and role='teacher' and profile_id=uid and suspended is not true for update;
   select * into pr from public.profiles where id=uid and role='teacher' for share;
   if r.id is null or pr.id is null then return jsonb_build_object('linked',false,'needs_admin_confirmation',true); end if;
   if (select count(*) from public.teachers x where x.id=uid or x.user_id=uid or lower(btrim(x.email))=addr)<>1 then
     return jsonb_build_object('linked',false,'needs_admin_confirmation',true);
   end if;
   select * into strict t from public.teachers x where x.id=uid or x.user_id=uid or lower(btrim(x.email))=addr for update;
   if t.is_active is not true or (t.user_id is not null and t.user_id<>uid)
     or (nullif(btrim(t.email),'') is not null and lower(btrim(t.email))<>addr)
     or exists(select 1 from public.prepared_teacher_accounts other where other.teacher_id=t.id or other.bound_auth_id=uid)
     or exists(select 1 from auth.users u where u.id=t.id and u.id<>uid) then
     return jsonb_build_object('linked',false,'needs_admin_confirmation',true);
   end if;
   if t.user_id is null then
     update public.teachers set user_id=uid where id=t.id and user_id is null returning * into strict t;
   end if;
   return jsonb_build_object('linked',true,'teacher_id',t.id,'profile_id',uid,'needs_admin_confirmation',false);
 end if;
 if p.bound_auth_id is not null and p.bound_auth_id<>uid then raise exception 'Prepared account belongs to another identity'; end if;
 select * into strict r from public.roster where id=p.roster_id and role='teacher' and lower(btrim(email))=addr for update;
 if r.suspended is true or (r.profile_id is not null and r.profile_id<>uid and exists(select 1 from auth.users u where u.id=r.profile_id)) then
   raise exception 'Teacher access is suspended or linked to another authenticated account';
 end if;
 if (select count(*) from public.roster where lower(btrim(email))=addr)<>1 or (select count(*) from auth.users where lower(btrim(email))=addr)<>1 then raise exception 'Ambiguous teacher identity'; end if;
 select * into strict t from public.teachers where id=p.teacher_id for update;
 if t.is_active is not true or lower(btrim(t.email)) is distinct from addr or (t.user_id is not null and t.user_id<>uid)
   or exists(select 1 from public.teachers x where x.id<>t.id and (lower(btrim(x.email))=addr or x.user_id=uid))
   or exists(select 1 from public.roster x where x.id<>r.id and x.profile_id=uid) then raise exception 'Teacher record conflict'; end if;
 select * into pr from public.profiles where id=uid for update;
 -- Never bypass prevent_role_escalation: auth signup commonly creates a
 -- student profile. An administrator must re-prepare this verified account.
 if pr.id is not null and pr.role<>'teacher' then
   return jsonb_build_object('linked',false,'needs_admin_confirmation',true);
 end if;
 if pr.id is null then
   insert into public.profiles(id,role,full_name,onboarding_complete,phone)
   values(uid,'teacher',r.full_name,true,p.prepared_phone);
 end if;
 update public.teachers set user_id=uid where id=t.id and (user_id is null or user_id=uid) returning * into strict t;
 update public.prepared_teacher_accounts set bound_auth_id=uid where roster_id=r.id and (bound_auth_id is null or bound_auth_id=uid) returning * into strict p;
 if r.profile_id is distinct from uid then
   update public.roster set profile_id=uid where id=r.id returning * into strict r;
 end if;
 return jsonb_build_object('linked',true,'teacher_id',t.id,'profile_id',uid,'needs_admin_confirmation',false);
end $$;
revoke all on function public.claim_prepared_teacher_account() from public,anon;
grant execute on function public.claim_prepared_teacher_account() to authenticated;

-- Exact old auth trigger's student branch is retained verbatim. Only a verified,
-- explicitly admin-prepared auth email can receive a teacher on first INSERT.
-- Unconfirmed email signups still get the original student profile and require
-- administrative re-preparation after confirmation; no self-role update bypass.
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path to ''
as $function$
declare teacher_name text; teacher_phone text;
begin
 if NEW.email_confirmed_at is not null and nullif(btrim(NEW.email),'') is not null then
   select r.full_name,p.prepared_phone into teacher_name,teacher_phone
   from public.prepared_teacher_accounts p
   join public.roster r on r.id=p.roster_id
   join public.teachers t on t.id=p.teacher_id
   where p.email_normalized=lower(btrim(NEW.email))
   and lower(btrim(r.email))=p.email_normalized and r.role='teacher' and r.suspended is not true
   and lower(btrim(t.email))=p.email_normalized and t.is_active is true
   and (p.bound_auth_id is null or p.bound_auth_id=NEW.id)
   and (t.user_id is null or t.user_id=NEW.id)
   and (r.profile_id is null or r.profile_id=NEW.id or not exists(select 1 from auth.users u where u.id=r.profile_id))
   and (select count(*) from auth.users u where lower(btrim(u.email))=p.email_normalized)=1
   and (select count(*) from public.roster other where lower(btrim(other.email))=p.email_normalized)=1
   and not exists(select 1 from public.roster other where other.id<>r.id and other.profile_id=NEW.id)
   and not exists(select 1 from public.teachers other where other.id<>t.id and (lower(btrim(other.email))=p.email_normalized or other.user_id=NEW.id));
   if teacher_name is not null then
     insert into public.profiles(id,full_name,role,onboarding_complete,phone)
     values(NEW.id,teacher_name,'teacher',true,teacher_phone)
     on conflict(id) do nothing;
     return NEW;
   end if;
 end if;
 -- Original fallback branch (unchanged).
 INSERT INTO public.profiles (id, full_name, role, onboarding_complete) VALUES (NEW.id, COALESCE(NULLIF(btrim(NEW.raw_user_meta_data->>'full_name'), ''), NULLIF(split_part(NEW.email, '@', 1), ''), 'Student'), 'student', false) ON CONFLICT (id) DO NOTHING;
 RETURN NEW;
end;
$function$;
