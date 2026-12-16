-- =============================================================================
-- Migration: Fix class_session_links Schema, Teacher RLS Mapping, & Realtime
-- Strictly additive & idempotent — does NOT drop tables or delete any data.
-- =============================================================================

-- 1. Ensure teachers.user_id column exists for teacher lookup parity
ALTER TABLE public.teachers
  ADD COLUMN IF NOT EXISTS user_id UUID;

-- 2. Ensure class_slots audit / substitute columns exist
ALTER TABLE public.class_slots
  ADD COLUMN IF NOT EXISTS link_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS link_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS link_updated_by_role TEXT,
  ADD COLUMN IF NOT EXISTS substitute_teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS substitute_teacher_name TEXT;

-- 3. Ensure class_session_links table and all columns exist
CREATE TABLE IF NOT EXISTS public.class_session_links (
  id UUID DEFAULT gen_random_uuid(),
  slot_id UUID NOT NULL REFERENCES public.class_slots(id) ON DELETE CASCADE,
  session_date DATE NOT NULL,
  link_url TEXT NOT NULL,
  offering_id UUID REFERENCES public.class_offerings(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  link_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  link_updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
  link_updated_by_role TEXT DEFAULT 'teacher',
  substitute_teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  substitute_teacher_name TEXT,
  batch_group_id TEXT,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
  PRIMARY KEY (slot_id, session_date)
);

ALTER TABLE public.class_session_links
  ADD COLUMN IF NOT EXISTS link_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS link_updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS link_updated_by_role TEXT DEFAULT 'teacher',
  ADD COLUMN IF NOT EXISTS substitute_teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS substitute_teacher_name TEXT,
  ADD COLUMN IF NOT EXISTS batch_group_id TEXT;

CREATE INDEX IF NOT EXISTS idx_class_session_links_slot_date
  ON public.class_session_links (slot_id, session_date);

CREATE INDEX IF NOT EXISTS idx_class_session_links_session_date
  ON public.class_session_links (session_date);

-- 4. Update public.my_teacher_offering_ids() to match all valid teacher assignment paths:
--    - direct class_offerings.teacher_id = auth.uid()
--    - teachers.user_id = auth.uid()
--    - teachers.email matching roster or auth.users email
--    - roster.class_ids assigned to active teacher
CREATE OR REPLACE FUNCTION public.my_teacher_offering_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(DISTINCT offering_id), '{}'::uuid[])
  FROM (
    SELECT co.id AS offering_id
    FROM public.class_offerings co
    WHERE co.teacher_id = auth.uid()
       OR co.teacher_id IN (
         SELECT t.id
         FROM public.teachers t
         WHERE t.user_id = auth.uid()
       )
       OR co.teacher_id IN (
         SELECT t.id
         FROM public.teachers t
         JOIN public.roster r ON lower(t.email) = lower(r.email)
         WHERE r.profile_id = auth.uid()
           AND NOT COALESCE(r.suspended, false)
       )
       OR co.teacher_id IN (
         SELECT t.id
         FROM public.teachers t
         JOIN auth.users u ON lower(t.email) = lower(u.email)
         WHERE u.id = auth.uid()
       )
    UNION
    SELECT unnest(r.class_ids) AS offering_id
    FROM public.roster r
    WHERE r.role::text = 'teacher'
      AND NOT COALESCE(r.suspended, false)
      AND r.class_ids IS NOT NULL
      AND (
        r.profile_id = auth.uid()
        OR EXISTS (
          SELECT 1
          FROM auth.users u
          WHERE u.id = auth.uid()
            AND lower(u.email) = lower(r.email)
        )
      )
  ) matched
  WHERE offering_id IS NOT NULL;
$$;

-- 5. Enforce RLS policies on class_session_links (no anon access; authenticated read; admin/assigned-teacher write)
ALTER TABLE public.class_session_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anon read on class_session_links" ON public.class_session_links;

DROP POLICY IF EXISTS "Allow authenticated read on class_session_links" ON public.class_session_links;
CREATE POLICY "Allow authenticated read on class_session_links"
  ON public.class_session_links FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Allow authenticated insert on class_session_links" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: admin or teacher insert" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher insert"
  ON public.class_session_links FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin() OR
    offering_id = ANY(public.my_teacher_offering_ids()) OR
    slot_id IN (SELECT id FROM public.class_slots WHERE offering_id = ANY(public.my_teacher_offering_ids())) OR
    created_by = auth.uid()
  );

DROP POLICY IF EXISTS "Allow authenticated update on class_session_links" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: admin or teacher update" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher update"
  ON public.class_session_links FOR UPDATE
  TO authenticated
  USING (
    public.is_admin() OR
    offering_id = ANY(public.my_teacher_offering_ids()) OR
    slot_id IN (SELECT id FROM public.class_slots WHERE offering_id = ANY(public.my_teacher_offering_ids())) OR
    created_by = auth.uid()
  )
  WITH CHECK (
    public.is_admin() OR
    offering_id = ANY(public.my_teacher_offering_ids()) OR
    slot_id IN (SELECT id FROM public.class_slots WHERE offering_id = ANY(public.my_teacher_offering_ids())) OR
    created_by = auth.uid()
  );

DROP POLICY IF EXISTS "Allow authenticated delete on class_session_links" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: admin or teacher delete" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher delete"
  ON public.class_session_links FOR DELETE
  TO authenticated
  USING (
    public.is_admin() OR
    offering_id = ANY(public.my_teacher_offering_ids()) OR
    slot_id IN (SELECT id FROM public.class_slots WHERE offering_id = ANY(public.my_teacher_offering_ids())) OR
    created_by = auth.uid()
  );

-- 6. Ensure class_slots RLS lets teachers update own slots and students read class-scoped slots
ALTER TABLE public.class_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "slots: read" ON public.class_slots;
CREATE POLICY "slots: read"
  ON public.class_slots FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR offering_id = ANY(public.my_enrolled_offering_ids())
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.class_offerings co ON co.id = class_slots.offering_id
      WHERE p.id = auth.uid()
        AND p.role = 'student'
        AND p.class_id IS NOT NULL
        AND p.class_id = COALESCE(class_slots.class_id, co.class_id)
    )
  );

DROP POLICY IF EXISTS "slots: teacher update own" ON public.class_slots;
CREATE POLICY "slots: teacher update own"
  ON public.class_slots FOR UPDATE
  TO authenticated
  USING (offering_id = ANY(public.my_teacher_offering_ids()))
  WITH CHECK (offering_id = ANY(public.my_teacher_offering_ids()));

-- 7. Ensure Realtime publication tracks class_session_links and class_slots reliably
ALTER TABLE public.class_session_links REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'class_session_links'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.class_session_links;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'class_slots'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.class_slots;
    END IF;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
