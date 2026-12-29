-- Repair only already verified, unambiguous legacy teacher links.
-- Never promote a role, transfer an account, change an offering, or bind a pending account.
WITH candidates AS (
  SELECT t.id, u.id AS uid
  FROM public.teachers t
  JOIN public.roster r ON r.profile_id = t.id AND r.role = 'teacher'
  JOIN public.profiles p ON p.id = r.profile_id AND p.role = 'teacher'
  JOIN auth.users u ON u.id = p.id
  WHERE t.user_id IS NULL AND t.is_active IS TRUE AND t.directory_archived_at IS NULL
    AND r.suspended IS NOT TRUE AND r.awaiting_termination IS NOT TRUE
    AND nullif(btrim(u.email), '') IS NOT NULL AND u.email_confirmed_at IS NOT NULL
    AND lower(btrim(t.email)) = lower(btrim(u.email))
    AND lower(btrim(r.email)) = lower(btrim(u.email))
    AND (SELECT count(*) FROM auth.users a WHERE lower(btrim(a.email)) = lower(btrim(u.email))) = 1
    AND (SELECT count(*) FROM public.roster a WHERE lower(btrim(a.email)) = lower(btrim(u.email))) = 1
    AND (SELECT count(*) FROM public.roster a WHERE a.profile_id = u.id) = 1
    AND (SELECT count(*) FROM public.teachers a WHERE a.id = t.id OR a.user_id = u.id OR lower(btrim(a.email)) = lower(btrim(u.email))) = 1
    AND NOT EXISTS (SELECT 1 FROM public.prepared_teacher_accounts a WHERE a.teacher_id = t.id OR a.bound_auth_id = u.id OR a.email_normalized = lower(btrim(u.email)))
)
UPDATE public.teachers t SET user_id = c.uid
FROM candidates c WHERE t.id = c.id AND t.user_id IS NULL;
