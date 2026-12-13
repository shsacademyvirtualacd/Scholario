begin;
alter table public.class_slots
  add column if not exists link_updated_by uuid references public.profiles(id) on delete set null,
  add column if not exists link_updated_at timestamptz,
  add column if not exists link_updated_by_role text,
  add column if not exists substitute_teacher_id uuid references public.teachers(id) on delete set null,
  add column if not exists substitute_teacher_name text;
alter table public.class_session_links
  add column if not exists link_updated_by uuid references public.profiles(id) on delete set null,
  add column if not exists link_updated_at timestamptz,
  add column if not exists link_updated_by_role text,
  add column if not exists substitute_teacher_id uuid references public.teachers(id) on delete set null,
  add column if not exists substitute_teacher_name text,
  add column if not exists updated_at timestamptz default now();
create unique index if not exists coverage_slot_date on public.class_session_links(slot_id,session_date);

-- A substitute may join the assigned meeting without receiving course or test privileges.
create or replace function public.my_class_coverage()
returns table(session_date date, subject text, grade text, starts text, ends text, meeting text)
language sql stable security definer set search_path='' as $$
  select dates.d, coalesce(nullif(s.custom_title,''),sub.name,'Class')::text,
    c.grade::text, s.start_time::text, s.end_time::text,
    case when l.slot_id is null then s.room_or_link else l.link_url end::text
  from public.class_slots s
  cross join lateral (select (now() at time zone 'Asia/Karachi')::date + n as d
    from generate_series(0,6) n) dates
  left join public.class_offerings o on o.id=s.offering_id
  left join public.subjects sub on sub.id=o.subject_id
  left join public.classes c on c.id=coalesce(s.class_id,o.class_id)
  left join public.class_session_links l on l.slot_id=s.id and l.session_date=dates.d
    and (l.offering_id is null or l.offering_id=s.offering_id)
  join public.teachers t on t.id=case when l.slot_id is null then s.substitute_teacher_id else l.substitute_teacher_id end
  join auth.users u on u.id=auth.uid() and (t.id=u.id or lower(t.email)=lower(u.email))
  join public.profiles p on p.id=u.id and p.role='teacher'
  where coalesce(t.is_active,true) and not coalesce(s.is_cancelled,false)
    and extract(isodow from dates.d)-1=s.day_of_week
    and dates.d+s.end_time::time > (now() at time zone 'Asia/Karachi')
    and not exists(select 1 from public.roster r where r.profile_id=u.id and r.suspended)
  order by dates.d,s.start_time;
$$;
revoke all on function public.my_class_coverage() from public,anon;
grant execute on function public.my_class_coverage() to authenticated;

-- Keep existing teacher write policies, but prevent overwrites of admin coverage.
create or replace function public.guard_class_coverage() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT' and (old.link_updated_by_role='admin' or old.substitute_teacher_id is not null) then
    raise exception 'This meeting is managed by an administrator.';
  end if;
  if tg_op='DELETE' then return old; end if;
  if new.link_updated_by_role='admin' or new.substitute_teacher_id is not null or new.substitute_teacher_name is not null then
    raise exception 'Only administrators can assign coverage.';
  end if;
  if tg_table_name='class_session_links' then
    if not exists(select 1 from public.class_slots s where s.id=new.slot_id
      and s.offering_id=any(public.my_teacher_offering_ids())
      and (new.offering_id is null or new.offering_id=s.offering_id)
      and s.substitute_teacher_id is null) then
      raise exception 'This session is outside your teaching assignment.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_coverage on public.class_session_links;
create trigger guard_coverage before insert or update or delete on public.class_session_links
for each row execute function public.guard_class_coverage();
drop trigger if exists guard_coverage on public.class_slots;
create trigger guard_coverage before update of substitute_teacher_id,substitute_teacher_name,link_updated_by_role,room_or_link on public.class_slots
for each row execute function public.guard_class_coverage();
drop policy if exists "Allow anon read on class_session_links" on public.class_session_links;
revoke all on public.class_session_links from anon;
drop policy if exists "coverage_admin" on public.class_session_links;
create policy "coverage_admin" on public.class_session_links for all to authenticated
using (public.is_admin()) with check (public.is_admin());
drop policy if exists "coverage_admin" on public.class_slots;
create policy "coverage_admin" on public.class_slots for all to authenticated
using (public.is_admin()) with check (public.is_admin());
commit;
