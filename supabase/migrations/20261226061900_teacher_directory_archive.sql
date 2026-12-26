-- Reversible directory-only archive of unlinked legacy teacher entries.
-- No teacher, roster, profile, auth, fee, offering, attendance or result row is deleted.
alter table public.teachers add column if not exists directory_archived_at timestamptz;
create or replace function public.set_teacher_directory_archive(p_teacher_id uuid,p_archive boolean)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public
as $$
declare t public.teachers%rowtype; saved public.teachers%rowtype;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_archive is null then raise exception 'Explicit archive or restore action required'; end if;
 select * into strict t from public.teachers where id=p_teacher_id for update;
 if p_archive then
   -- Legacy records may use teachers.id as the linked auth/profile UUID.
   -- Never infer missing identity from an empty email or delete a linked account.
   if t.user_id is not null or nullif(btrim(t.email),'') is not null
     or exists(select 1 from public.profiles where id=t.id)
     or exists(select 1 from public.roster where profile_id=t.id or id=t.id::text) then
       raise exception 'Linked or provisioned teacher cannot be archived as a ghost entry. Review account suspension instead.';
   end if;
 end if;
 update public.teachers set directory_archived_at=case when p_archive then coalesce(t.directory_archived_at,now()) else null end
 where id=t.id returning * into strict saved;
 if (saved.directory_archived_at is not null) is distinct from p_archive then raise exception 'Directory change not confirmed'; end if;
 return jsonb_build_object('teacher_id',saved.id,'archived_at',saved.directory_archived_at,'saved',true);
end $$;
revoke all on function public.set_teacher_directory_archive(uuid,boolean) from public,anon;
grant execute on function public.set_teacher_directory_archive(uuid,boolean) to authenticated;
