-- =============================================================================
-- Scholario: Registration Survey Columns Migration (Safe & Re-runnable)
-- =============================================================================
-- Adds two nullable admission survey fields (+ "Other" free-text fields) to
-- public.profiles:
--   1. referral_source       (text, nullable)   — "How did you hear about us?"
--   2. referral_source_other (text, nullable)   — Custom text when 'other' selected
--   3. joining_goals         (text[], nullable) — "What are you joining Scholario for?"
--   4. joining_goals_other   (text, nullable)   — Custom text when 'other' selected
--
-- Safety guarantees:
--   - Uses ADD COLUMN IF NOT EXISTS (safe to re-run multiple times).
--   - All columns are nullable with NO CHECK constraints, so existing student
--     rows remain NULL and older clients / APK builds continue working.
--   - Existing RLS policies on public.profiles already allow students to
--     insert/update their own profile row (id = auth.uid()) and admins to read
--     all profiles, so no RLS changes are required.
-- =============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS referral_source text,
  ADD COLUMN IF NOT EXISTS referral_source_other text,
  ADD COLUMN IF NOT EXISTS joining_goals text[],
  ADD COLUMN IF NOT EXISTS joining_goals_other text;

-- Index for fast admin filtering & source count aggregation
CREATE INDEX IF NOT EXISTS idx_profiles_referral_source
  ON public.profiles (referral_source);

-- Reload PostgREST schema cache so the API recognizes the new columns immediately
NOTIFY pgrst, 'reload schema';
