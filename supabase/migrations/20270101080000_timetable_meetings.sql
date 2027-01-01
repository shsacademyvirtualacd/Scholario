-- Keep dated links and live meetings tied to the timetable that owns them.
-- Existing enrollment, coverage and Pakistan-time access checks remain in force.
create or replace function public.check_meeting_slot() returns trigger
language plpgsql set search_path = '' as $$
declare
  s public.class_slots%rowtype;
  is_live_table boolean := tg_table_name = 'live_sessions';
begin
  if is_live_table then
    if new.status <> 'live' then return new; end if;
    if tg_op = 'UPDATE' and new.slot_id is null and old.slot_id is not null then
      new.status := 'ended';
      new.ended_at := now();
      new.updated_at := now();
      return new;
    end if;
  end if;
  select * into s from public.class_slots where id = new.slot_id for share;
  if not found or s.is_deleted or s.is_cancelled or new.session_date is null
     or s.day_of_week is distinct from extract(isodow from new.session_date)-1
     or (new.offering_id is not null and new.offering_id is distinct from s.offering_id) then
    raise exception 'Class schedule changed. Refresh and select the current class.';
  end if;
  new.offering_id := s.offering_id;
  if is_live_table then
    if (now() at time zone 'Asia/Karachi') >= new.session_date + s.end_time then
      raise exception 'This class has ended.';
    end if;
    new.session_key := s.id::text || '_' || to_char(new.session_date,'YYYY-MM-DD');
    if s.offering_id is not null then
      select o.subject_id::text, o.class_id::text, coalesce(sub.name,s.custom_title,'Class')
        into new.subject_id, new.grade_id, new.subject_name
        from public.class_offerings o join public.subjects sub on sub.id=o.subject_id
        where o.id=s.offering_id;
      if not found then raise exception 'Class details unavailable. Refresh the schedule.'; end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists verify_dated_meeting on public.class_session_links;
create trigger verify_dated_meeting before insert or update on public.class_session_links
for each row execute function public.check_meeting_slot();
drop trigger if exists verify_live_meeting on public.live_sessions;
create trigger verify_live_meeting before insert or update on public.live_sessions
for each row execute function public.check_meeting_slot();

-- Keep historical records for staff. Do not reuse them for a replacement subject.
drop policy if exists current_meeting_slot on public.class_session_links;
create policy current_meeting_slot on public.class_session_links as restrictive for select
to authenticated, anon using (
  (select public.my_profile_role()) in ('admin','teacher') or exists (
    select 1 from public.class_slots s where s.id=class_session_links.slot_id
      and s.offering_id=class_session_links.offering_id
      and not coalesce(s.is_deleted,false) and not coalesce(s.is_cancelled,false)
      and s.day_of_week=extract(isodow from class_session_links.session_date)-1
  )
);

create or replace function public.clean_recurring_meeting() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op='UPDATE' and new.offering_id is distinct from old.offering_id
     and new.room_or_link is not distinct from old.room_or_link then
    new.room_or_link := null;
  end if;
  if btrim(new.room_or_link) ~* '^meet[.]google[.]com/' then
    new.room_or_link := 'https://'||btrim(new.room_or_link);
  end if;
  return new;
end $$;
drop trigger if exists clean_recurring_meeting on public.class_slots;
create trigger clean_recurring_meeting before insert or update of offering_id,room_or_link
on public.class_slots for each row execute function public.clean_recurring_meeting();
update public.class_slots set room_or_link='https://'||btrim(room_or_link)
where btrim(room_or_link) ~* '^meet[.]google[.]com/' and not coalesce(is_deleted,false);

-- End detached meetings when the FK clears slot_id, and on reassignment.
create or replace function public.end_replaced_meeting() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.live_sessions set status='ended', ended_at=now(), updated_at=now()
    where slot_id=old.id and status='live';
  return null;
end $$;
revoke all on function public.end_replaced_meeting() from public,anon,authenticated;
drop trigger if exists end_replaced_meeting on public.class_slots;
create trigger end_replaced_meeting after update on public.class_slots
for each row when (new.offering_id is distinct from old.offering_id
  or new.day_of_week is distinct from old.day_of_week or new.is_deleted or new.is_cancelled
  or new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time)
execute function public.end_replaced_meeting();

-- No hard deletion or reattachment of historical meetings to new slots.
create or replace function public.expire_timetable_meetings() returns void
language sql set search_path = '' as $$
  update public.live_sessions l set status='ended', ended_at=now(), updated_at=now()
  where l.status='live' and not exists (
    select 1 from public.class_slots s where s.id=l.slot_id
      and not coalesce(s.is_deleted,false) and not coalesce(s.is_cancelled,false)
      and s.offering_id is not distinct from l.offering_id
      and s.day_of_week=extract(isodow from l.session_date)-1
      and (now() at time zone 'Asia/Karachi') < l.session_date+s.end_time
  );
$$;
revoke all on function public.expire_timetable_meetings() from public,anon,authenticated;
select public.expire_timetable_meetings();
select cron.schedule('expire-timetable-meetings','* * * * *','select public.expire_timetable_meetings()');

