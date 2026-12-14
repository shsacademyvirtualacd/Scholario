begin;

create table if not exists public.scholario_reviews (
  id uuid primary key default gen_random_uuid(),
  reviewer_role text not null check (reviewer_role in ('student', 'teacher')),
  display_name text not null check (char_length(btrim(display_name)) between 2 and 40),
  rating smallint check (rating between 1 and 5),
  body text not null check (char_length(btrim(body)) between 20 and 1000),
  source text not null check (source in ('self', 'whatsapp')),
  recorded_by uuid not null references auth.users(id) on delete cascade,
  consent_confirmed boolean not null check (consent_confirmed),
  created_at timestamptz not null default now(),
  check (source <> 'whatsapp' or reviewer_role = 'student'),
  check (source <> 'self' or rating is not null)
);

create index if not exists scholario_reviews_feed_idx
  on public.scholario_reviews (created_at desc, id desc);

create index if not exists scholario_reviews_actor_idx
  on public.scholario_reviews (recorded_by);

alter table public.scholario_reviews enable row level security;

-- Only the verified server endpoint accesses the raw table. Public reads receive
-- a narrow DTO; no browser role should see recorder UUIDs or review provenance.
revoke all on table public.scholario_reviews from public, anon, authenticated, service_role;
grant select, insert, delete on table public.scholario_reviews to service_role;

commit;
