-- =============================================================================
-- Migration: Fix Schedule (class_slots) Admin RLS, Teacher Link Visibility,
--            and Create Role-Scoped Test Sessions System (test_sessions)
-- Strictly additive & idempotent — preserves ALL existing production data.
-- Run this SQL once in Supabase Dashboard -> SQL Editor.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Helper: public.my_teacher_ids()
--    Maps authenticated user to matching public.teachers.id values via
--    user_id, roster email, or auth.users email.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_teacher_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(DISTINCT t.id), '{}'::uuid[])
  FROM public.teachers t
  WHERE t.user_id = auth.uid()
     OR EXISTS (
       SELECT 1
       FROM public.roster r
       WHERE r.profile_id = auth.uid()
         AND NOT COALESCE(r.suspended, false)
         AND lower(r.email) = lower(t.email)
     )
     OR EXISTS (
       SELECT 1
       FROM auth.users u
       WHERE u.id = auth.uid()
         AND lower(u.email) = lower(t.email)
     );
$$;

-- -----------------------------------------------------------------------------
-- 2. Ensure class_slots columns & explicit Admin/Teacher/Student RLS policies
--    Fixes silent RLS denial on admin create/edit/delete of schedule slots.
-- -----------------------------------------------------------------------------
ALTER TABLE public.class_slots
  ADD COLUMN IF NOT EXISTS link_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS link_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS link_updated_by_role TEXT,
  ADD COLUMN IF NOT EXISTS substitute_teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS substitute_teacher_name TEXT;

ALTER TABLE public.class_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "slots: read" ON public.class_slots;
CREATE POLICY "slots: read"
  ON public.class_slots FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR offering_id = ANY(public.my_enrolled_offering_ids())
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR substitute_teacher_id = ANY(public.my_teacher_ids())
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

DROP POLICY IF EXISTS "slots: admin insert" ON public.class_slots;
CREATE POLICY "slots: admin insert"
  ON public.class_slots FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "slots: admin update" ON public.class_slots;
CREATE POLICY "slots: admin update"
  ON public.class_slots FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "slots: admin delete" ON public.class_slots;
CREATE POLICY "slots: admin delete"
  ON public.class_slots FOR DELETE
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "slots: teacher update own" ON public.class_slots;
CREATE POLICY "slots: teacher update own"
  ON public.class_slots FOR UPDATE
  TO authenticated
  USING (
    offering_id = ANY(public.my_teacher_offering_ids())
    OR substitute_teacher_id = ANY(public.my_teacher_ids())
  )
  WITH CHECK (
    offering_id = ANY(public.my_teacher_offering_ids())
    OR substitute_teacher_id = ANY(public.my_teacher_ids())
  );

-- -----------------------------------------------------------------------------
-- 3. Ensure class_session_links RLS covers assigned & substitute teachers
-- -----------------------------------------------------------------------------
ALTER TABLE public.class_session_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow anon read on class_session_links" ON public.class_session_links;

DROP POLICY IF EXISTS "Allow authenticated read on class_session_links" ON public.class_session_links;
CREATE POLICY "Allow authenticated read on class_session_links"
  ON public.class_session_links FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "session_links: admin or teacher insert" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher insert"
  ON public.class_session_links FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT id FROM public.class_slots
      WHERE offering_id = ANY(public.my_teacher_offering_ids())
         OR substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
  );

DROP POLICY IF EXISTS "session_links: admin or teacher update" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher update"
  ON public.class_session_links FOR UPDATE
  TO authenticated
  USING (
    public.is_admin()
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT id FROM public.class_slots
      WHERE offering_id = ANY(public.my_teacher_offering_ids())
         OR substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
  )
  WITH CHECK (
    public.is_admin()
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT id FROM public.class_slots
      WHERE offering_id = ANY(public.my_teacher_offering_ids())
         OR substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
  );

DROP POLICY IF EXISTS "session_links: admin or teacher delete" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher delete"
  ON public.class_session_links FOR DELETE
  TO authenticated
  USING (
    public.is_admin()
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT id FROM public.class_slots
      WHERE offering_id = ANY(public.my_teacher_offering_ids())
         OR substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- 4. Create public.test_sessions table for the rebuilt Test Center Test Sessions
--    Strict role-based RLS:
--    - Admin: full SELECT/INSERT/UPDATE/DELETE
--    - Teacher: SELECT/UPDATE only sessions assigned to them
--    - Student: SELECT only published sessions matching own class (and optional stream)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.test_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  board_id TEXT NOT NULL DEFAULT 'fbise',
  class_id UUID REFERENCES public.classes(id) ON DELETE SET NULL,
  grade TEXT NOT NULL,
  stream_id UUID REFERENCES public.streams(id) ON DELETE SET NULL,
  stream TEXT,
  subject TEXT NOT NULL,
  session_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  teacher_id UUID,
  teacher_name TEXT,
  test_id UUID,
  test_link TEXT,
  material_link TEXT,
  instructions TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_test_sessions_date
  ON public.test_sessions (session_date, start_time);

CREATE INDEX IF NOT EXISTS idx_test_sessions_class_status
  ON public.test_sessions (class_id, status);

CREATE INDEX IF NOT EXISTS idx_test_sessions_board_grade_status
  ON public.test_sessions (board_id, grade, status);

CREATE INDEX IF NOT EXISTS idx_test_sessions_teacher
  ON public.test_sessions (teacher_id);

-- Helper to normalize grade strings ("Grade 9", "9th", "9" -> "9")
CREATE OR REPLACE FUNCTION public.normalize_grade_key(raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(
    regexp_replace(lower(trim(COALESCE(raw, ''))), '^grade\s+', ''),
    '(st|nd|rd|th)$',
    ''
  );
$$;

-- Helper to check if current teacher is assigned to a test session
CREATE OR REPLACE FUNCTION public.is_teacher_for_test_session(
  p_teacher_id UUID,
  p_class_id UUID,
  p_subject TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (
    p_teacher_id IS NOT NULL
    AND (
      p_teacher_id = auth.uid()
      OR p_teacher_id = ANY(public.my_teacher_ids())
    )
  )
  OR (
    p_class_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.class_offerings co
      LEFT JOIN public.subjects s ON s.id = co.subject_id
      WHERE co.id = ANY(public.my_teacher_offering_ids())
        AND co.class_id = p_class_id
        AND (
          COALESCE(trim(p_subject), '') = ''
          OR lower(trim(COALESCE(s.name, ''))) = lower(trim(p_subject))
        )
    )
  );
$$;

ALTER TABLE public.test_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_sessions: admin select" ON public.test_sessions;
CREATE POLICY "test_sessions: admin select"
  ON public.test_sessions FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "test_sessions: admin insert" ON public.test_sessions;
CREATE POLICY "test_sessions: admin insert"
  ON public.test_sessions FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "test_sessions: admin update" ON public.test_sessions;
CREATE POLICY "test_sessions: admin update"
  ON public.test_sessions FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "test_sessions: admin delete" ON public.test_sessions;
CREATE POLICY "test_sessions: admin delete"
  ON public.test_sessions FOR DELETE
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "test_sessions: teacher select assigned" ON public.test_sessions;
CREATE POLICY "test_sessions: teacher select assigned"
  ON public.test_sessions FOR SELECT
  TO authenticated
  USING (public.is_teacher_for_test_session(teacher_id, class_id, subject));

DROP POLICY IF EXISTS "test_sessions: teacher update assigned" ON public.test_sessions;
CREATE POLICY "test_sessions: teacher update assigned"
  ON public.test_sessions FOR UPDATE
  TO authenticated
  USING (public.is_teacher_for_test_session(teacher_id, class_id, subject))
  WITH CHECK (public.is_teacher_for_test_session(teacher_id, class_id, subject));

DROP POLICY IF EXISTS "test_sessions: student select own published" ON public.test_sessions;
CREATE POLICY "test_sessions: student select own published"
  ON public.test_sessions FOR SELECT
  TO authenticated
  USING (
    status = 'published'
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.classes c ON c.id = p.class_id
      LEFT JOIN public.boards b ON b.id = c.board_id
      WHERE p.id = auth.uid()
        AND p.role = 'student'
        AND (
          (test_sessions.class_id IS NOT NULL AND p.class_id = test_sessions.class_id)
          OR (
            test_sessions.class_id IS NULL
            AND public.normalize_grade_key(test_sessions.grade) = public.normalize_grade_key(c.grade)
            AND (
              lower(trim(COALESCE(test_sessions.board_id, ''))) = ''
              OR lower(trim(COALESCE(b.slug, b.name, test_sessions.board_id))) LIKE '%' || lower(trim(test_sessions.board_id)) || '%'
            )
          )
        )
        AND (
          test_sessions.stream_id IS NULL
          OR p.stream_id IS NULL
          OR test_sessions.stream_id = p.stream_id
        )
        AND (
          COALESCE(trim(test_sessions.stream), '') = ''
          OR lower(trim(test_sessions.stream)) = 'all'
          OR COALESCE(trim(p.stream), '') = ''
          OR lower(trim(p.stream)) = lower(trim(test_sessions.stream))
        )
    )
  );

-- -----------------------------------------------------------------------------
-- 5. Realtime publication & PostgREST schema reload
-- -----------------------------------------------------------------------------
ALTER TABLE public.class_slots REPLICA IDENTITY FULL;
ALTER TABLE public.class_session_links REPLICA IDENTITY FULL;
ALTER TABLE public.test_sessions REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'class_slots'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.class_slots;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'class_session_links'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.class_session_links;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'test_sessions'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.test_sessions;
    END IF;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
