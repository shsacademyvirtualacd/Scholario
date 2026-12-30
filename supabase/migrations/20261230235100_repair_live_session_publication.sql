-- A partial index cannot satisfy PostgREST's ON CONFLICT (session_key).
create unique index if not exists live_sessions_session_key_upsert
  on public.live_sessions (session_key);

-- Restrict direct reads of published URLs to staff and eligible live students.
create policy live_session_audience on public.live_sessions
  as restrictive for all to anon, authenticated
  using (
    (select public.my_profile_role()) in ('admin', 'teacher')
    or (
      status = 'live'
      and (select public.sch_student_section_allowed('schedule'))
      and exists (
        select 1 from public.class_slots s
        where s.id = live_sessions.slot_id
          and not coalesce(s.is_deleted, false)
          and not coalesce(s.is_cancelled, false)
          and s.offering_id in (select public.ts_my_offering_ids())
          and s.day_of_week = extract(isodow from live_sessions.session_date) - 1
          and (now() at time zone 'Asia/Karachi') >=
              live_sessions.session_date + s.start_time - interval '10 minutes'
          and (now() at time zone 'Asia/Karachi') <
              live_sessions.session_date + s.end_time
      )
    )
  )
  with check ((select public.my_profile_role()) in ('admin', 'teacher'));

notify pgrst, 'reload schema';
