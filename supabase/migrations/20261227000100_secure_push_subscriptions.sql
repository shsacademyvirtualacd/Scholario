-- Keep every saved notification registration. Restrict the accidentally PUBLIC
-- service rule to the actual service role and retain authenticated own-device access.
BEGIN;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER POLICY "push_subscriptions: service_role full"
  ON public.push_subscriptions TO service_role;
ALTER POLICY "push_subscriptions: own select"
  ON public.push_subscriptions TO authenticated;
ALTER POLICY "push_subscriptions: own insert"
  ON public.push_subscriptions TO authenticated;
ALTER POLICY "push_subscriptions: own update"
  ON public.push_subscriptions TO authenticated;
ALTER POLICY "push_subscriptions: own delete"
  ON public.push_subscriptions TO authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions FROM PUBLIC, anon;
DROP POLICY IF EXISTS "push_subscriptions: authenticated owner guard" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions: authenticated owner guard"
  ON public.push_subscriptions AS RESTRICTIVE FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
COMMIT;
