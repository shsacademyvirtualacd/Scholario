begin;
alter table public.tests add column if not exists status text;
alter table public.tests add column if not exists duration_minutes integer;
alter table public.tests add column if not exists pass_marks integer;
alter table public.test_submissions add column if not exists feedback text;
alter table public.test_submissions add column if not exists time_spent_seconds integer;
alter table public.test_submissions add column if not exists auto_extended boolean;
-- A single durable submission per student and written paper. No ordinary rows are indexed.
create unique index if not exists written_one_submission on public.test_submissions(test_id,student_id)
where file_type in ('short_written','long_written');
-- Existing nonwritten rows unaffected. Authenticated Worker routes handle written records.
create policy written_exam_api_only on public.tests as restrictive for all to anon,authenticated
using (file_type is null or file_type not in ('short_question_proctored','long_question_proctored'))
with check (file_type is null or file_type not in ('short_question_proctored','long_question_proctored'));
create policy written_answers_api_only on public.test_submissions as restrictive for all to anon,authenticated
using (file_type is null or file_type not in ('short_written','long_written'))
with check (file_type is null or file_type not in ('short_written','long_written'));
-- Only empty written tests may be removed. Lock parent before checking children so FK insertion serializes.
create function public.delete_empty_written_test(p_test_id text) returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from public.tests where id=p_test_id and file_type in ('short_question_proctored','long_question_proctored') for update;
 if not found then return false; end if;
 if exists(select 1 from public.test_submissions where test_id=p_test_id) or exists(select 1 from public.test_sessions where test_id=p_test_id) or exists(select 1 from public.test_schedule_entries where test_id=p_test_id) then return false; end if;
 delete from public.tests where id=p_test_id;
 return found;
end $$;
revoke all on function public.delete_empty_written_test(text) from public,anon,authenticated;
grant execute on function public.delete_empty_written_test(text) to service_role;
create table if not exists public.exam_purge_audit_logs (
 id uuid primary key default gen_random_uuid(),submission_id text not null,student_id text not null,
 student_name text,test_id text,test_title text,purged_at timestamptz not null default now(),
 photos_purged_count integer not null default 0 check(photos_purged_count>=0),reason text,logged_by text);
alter table public.exam_purge_audit_logs enable row level security;
create policy written_audit_admin_read on public.exam_purge_audit_logs for select to authenticated using(public.is_admin());
grant select on public.exam_purge_audit_logs to authenticated;
commit;
