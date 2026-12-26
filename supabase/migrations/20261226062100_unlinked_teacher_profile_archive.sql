-- Reversible directory presentation only. No user, auth or historical rows
-- are changed. No FK to profiles: this metadata never blocks account operations.
create table if not exists public.unlinked_teacher_profile_archives(
 profile_id uuid primary key,
 archived_at timestamptz,
 changed_by uuid not null,
 changed_at timestamptz not null default now()
);
alter table public.unlinked_teacher_profile_archives enable row level security;
revoke all on public.unlinked_teacher_profile_archives from public,anon,authenticated;

create or replace function public.set_unlinked_teacher_profile_archive(p_profile_id uuid,p_archive boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
declare pr public.profiles%rowtype; marker public.unlinked_teacher_profile_archives%rowtype; addr text;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_profile_id is null or p_archive is null then raise exception 'Explicit profile and archive action required'; end if;
 -- Lock only selected profile, not its auth record or any historical data.
 select * into strict pr from public.profiles where id=p_profile_id and role='teacher' for share;
 if p_archive then
   select nullif(lower(btrim(email)),'') into addr from auth.users where id=pr.id;
   if exists(select 1 from public.roster r where r.profile_id=pr.id or r.id=pr.id::text or (addr is not null and lower(btrim(r.email))=addr))
      or exists(select 1 from public.teachers t where t.id=pr.id or t.user_id=pr.id or (addr is not null and lower(btrim(t.email))=addr)) then
     raise exception 'This profile has a linked or provisioned staff identity. Review the linked account instead.';
   end if;
 end if;
 insert into public.unlinked_teacher_profile_archives(profile_id,archived_at,changed_by)
 values(pr.id,case when p_archive then now() else null end,auth.uid())
 on conflict(profile_id) do update set
 archived_at=case when p_archive then coalesce(public.unlinked_teacher_profile_archives.archived_at,excluded.archived_at) else null end,
 changed_by=excluded.changed_by,changed_at=now()
 returning * into strict marker;
 return jsonb_build_object('saved',true,'profile_id',marker.profile_id,'archived_at',marker.archived_at);
end $$;
revoke all on function public.set_unlinked_teacher_profile_archive(uuid,boolean) from public,anon;
grant execute on function public.set_unlinked_teacher_profile_archive(uuid,boolean) to authenticated;

create or replace function public.list_unlinked_teacher_profile_archives()
returns table(profile_id uuid,archived_at timestamptz)
language plpgsql security definer set search_path=pg_catalog,public,auth
as $$
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 -- Markers are relevant only while the profile remains a genuinely unlinked
 -- teacher. If an account is provisioned later, its real roster remains visible.
 return query select a.profile_id,a.archived_at
 from public.unlinked_teacher_profile_archives a
 join public.profiles pr on pr.id=a.profile_id and pr.role='teacher'
 left join auth.users u on u.id=pr.id
 where a.archived_at is not null
 and not exists(select 1 from public.roster r where r.profile_id=pr.id or r.id=pr.id::text or (nullif(btrim(u.email),'') is not null and lower(btrim(r.email))=lower(btrim(u.email))))
 and not exists(select 1 from public.teachers t where t.id=pr.id or t.user_id=pr.id or (nullif(btrim(u.email),'') is not null and lower(btrim(t.email))=lower(btrim(u.email))));
end $$;
revoke all on function public.list_unlinked_teacher_profile_archives() from public,anon;
grant execute on function public.list_unlinked_teacher_profile_archives() to authenticated;
