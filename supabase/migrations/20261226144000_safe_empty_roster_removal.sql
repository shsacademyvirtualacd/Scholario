-- Only unused, unlinked roster placeholders can be permanently removed in this
-- workflow. Linked staff/students must be suspended or handled through a
-- separate reviewed retention process. No authentication or history is deleted.
begin;
create or replace function public.remove_empty_roster_entry(
 p_roster_id text,p_expected_role text,p_expected_profile_id uuid,
 p_expected_email text,p_confirmed_name text
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare r public.roster%rowtype; removed public.roster%rowtype; addr text;
begin
 if auth.uid() is null or public.is_admin() is distinct from true then
   raise exception 'Administrator access required' using errcode='42501';
 end if;
 if nullif(btrim(p_roster_id),'') is null or p_expected_role is null
    or p_expected_email is null or nullif(btrim(p_confirmed_name),'') is null then
   raise exception 'Explicit roster identity and confirmed name required';
 end if;
 select * into strict r from public.roster where id=p_roster_id for update;
 if r.role not in ('student','teacher') or r.role is distinct from p_expected_role
    or r.profile_id is distinct from p_expected_profile_id
    or r.email is distinct from p_expected_email
    or lower(btrim(r.full_name)) is distinct from lower(btrim(p_confirmed_name)) then
   raise exception 'Roster identity changed or is protected. Refresh before continuing.';
 end if;
 if r.profile_id is not null or coalesce(cardinality(r.class_ids),0)>0
    or r.fee_suspended is true or r.awaiting_termination is true then
   raise exception 'This account is linked or has access/history state. Suspend instead; permanent removal needs a reviewed retention process.';
 end if;
 addr:=nullif(lower(btrim(r.email)),'');
 -- Never identify a deletion target by email: use emails only to detect and
 -- reject possibly linked or ambiguous records, never to modify another row.
 if exists(select 1 from auth.users u where u.id::text=r.id or (addr is not null and lower(btrim(u.email))=addr))
    or exists(select 1 from public.profiles p where p.id::text=r.id)
    or exists(select 1 from public.teachers t where t.id::text=r.id or t.user_id::text=r.id or (addr is not null and lower(btrim(t.email))=addr))
    or exists(select 1 from public.roster other where other.id<>r.id and (other.profile_id::text=r.id or (addr is not null and lower(btrim(other.email))=addr)))
    or exists(select 1 from public.prepared_teacher_accounts p where p.roster_id=r.id or (addr is not null and p.email_normalized=addr)) then
   raise exception 'This entry may be linked to another account or prepared teacher. Review or suspend instead.';
 end if;
 -- A future schema change must not turn this into cascading cleanup.
 if exists(select 1 from pg_constraint c where c.contype='f' and c.confrelid='public.roster'::regclass and c.confdeltype in ('c','n','d'))
    or exists(select 1 from pg_trigger t where t.tgrelid='public.roster'::regclass and not t.tgisinternal and (t.tgtype::int & 8)=8) then
   raise exception 'Roster deletion dependencies changed; administrator review required.';
 end if;
 delete from public.roster where id=r.id and profile_id is null and role=r.role returning * into strict removed;
 return jsonb_build_object('removed',true,'roster_id',removed.id,'role',removed.role);
end $$;
revoke all on function public.remove_empty_roster_entry(text,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.remove_empty_roster_entry(text,text,uuid,text,text) to authenticated;
-- The legacy RPC cannot safely distinguish identity, confirmation or dependent
-- history. Retire it instead of silently rewriting its destructive behavior.
create or replace function public.delete_from_roster(p_roster_id text)
returns void language plpgsql security invoker set search_path=pg_catalog,public
as $$
begin
 raise exception 'Legacy account deletion is disabled. Refresh Scholario and use the verified roster action.';
end $$;
revoke all on function public.delete_from_roster(text) from public,anon,authenticated;
commit;
