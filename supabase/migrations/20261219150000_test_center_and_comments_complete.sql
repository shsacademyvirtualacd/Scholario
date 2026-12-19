-- =============================================================================
-- Migration: Complete Test Center Redesign + Schedule & Class Link RLS Fixes
--            + SHS Community Comments Section (public.shs_comments)
-- File: supabase/migrations/20261219150000_test_center_and_comments_complete.sql
--
-- SAFETY:
-- - Strictly additive, idempotent, and re-runnable on live production.
-- - ZERO DROP TABLE, ZERO DELETE, ZERO TRUNCATE of production/student data.
-- - Safe whether or not 20261219120000_fix_schedule_links_test_sessions.sql
--   or 20261219140000_test_center_redesign_complete.sql were already executed
--   (this single SQL script supersedes both).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Shared helper functions (SECURITY DEFINER / IMMUTABLE)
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

CREATE OR REPLACE FUNCTION public.touch_test_sessions_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_shs_comments_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Schedule persistence: class_slots columns & explicit Admin/Teacher/Student RLS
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
-- 3. Teacher class link visibility: class_session_links RLS
-- -----------------------------------------------------------------------------
ALTER TABLE public.class_session_links
  ADD COLUMN IF NOT EXISTS substitute_teacher_name TEXT;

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
-- 4. Redesigned Test Center table: public.test_sessions
--    Supports full workflow: draft | published | live | closed
--    Supports visibility: class_only | board_grade | all_students
--    Supports duration_minutes, teacher/class/test assignment, links & notes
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
  duration_minutes INTEGER,
  teacher_id UUID,
  teacher_name TEXT,
  test_id UUID,
  test_link TEXT,
  material_link TEXT,
  instructions TEXT,
  visibility TEXT NOT NULL DEFAULT 'class_only',
  status TEXT NOT NULL DEFAULT 'draft',
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.test_sessions
  ADD COLUMN IF NOT EXISTS duration_minutes INTEGER,
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'class_only';

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.test_sessions'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%status%'
        OR pg_get_constraintdef(oid) ILIKE '%visibility%'
        OR pg_get_constraintdef(oid) ILIKE '%end_time%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.test_sessions
  ADD CONSTRAINT test_sessions_status_check
    CHECK (status IN ('draft', 'published', 'live', 'closed')),
  ADD CONSTRAINT test_sessions_visibility_check
    CHECK (visibility IN ('class_only', 'board_grade', 'all_students')),
  ADD CONSTRAINT test_sessions_time_range_check
    CHECK (end_time > start_time);

UPDATE public.test_sessions
SET duration_minutes = GREATEST(1, ROUND(EXTRACT(EPOCH FROM (end_time - start_time)) / 60)::INTEGER)
WHERE duration_minutes IS NULL
  AND end_time > start_time;

CREATE INDEX IF NOT EXISTS idx_test_sessions_date
  ON public.test_sessions (session_date, start_time);

CREATE INDEX IF NOT EXISTS idx_test_sessions_class_status
  ON public.test_sessions (class_id, status);

CREATE INDEX IF NOT EXISTS idx_test_sessions_board_grade_status
  ON public.test_sessions (board_id, grade, status);

CREATE INDEX IF NOT EXISTS idx_test_sessions_teacher
  ON public.test_sessions (teacher_id);

CREATE INDEX IF NOT EXISTS idx_test_sessions_status_visibility
  ON public.test_sessions (status, visibility);

DROP TRIGGER IF EXISTS trg_test_sessions_updated_at ON public.test_sessions;
CREATE TRIGGER trg_test_sessions_updated_at
  BEFORE UPDATE ON public.test_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_test_sessions_updated_at();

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
    status IN ('published', 'live')
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.classes c ON c.id = p.class_id
      LEFT JOIN public.boards b ON b.id = c.board_id
      WHERE p.id = auth.uid()
        AND p.role = 'student'
        AND (
          test_sessions.visibility = 'all_students'
          OR (
            test_sessions.visibility = 'class_only'
            AND test_sessions.class_id IS NOT NULL
            AND p.class_id = test_sessions.class_id
          )
          OR (
            (test_sessions.visibility = 'board_grade' OR test_sessions.class_id IS NULL)
            AND public.normalize_grade_key(test_sessions.grade) = public.normalize_grade_key(c.grade)
            AND (
              lower(trim(COALESCE(test_sessions.board_id, ''))) = ''
              OR lower(trim(COALESCE(b.slug, b.name, test_sessions.board_id))) LIKE '%' || lower(trim(test_sessions.board_id)) || '%'
            )
          )
        )
        AND (
          test_sessions.visibility = 'all_students'
          OR test_sessions.stream_id IS NULL
          OR p.stream_id IS NULL
          OR test_sessions.stream_id = p.stream_id
        )
        AND (
          test_sessions.visibility = 'all_students'
          OR COALESCE(trim(test_sessions.stream), '') = ''
          OR lower(trim(test_sessions.stream)) = 'all'
          OR COALESCE(trim(p.stream), '') = ''
          OR lower(trim(p.stream)) = lower(trim(test_sessions.stream))
        )
    )
  );

-- -----------------------------------------------------------------------------
-- 5. SHS Community Comments Section: public.shs_comments
--    - Preserves any existing rows (additive CREATE TABLE IF NOT EXISTS).
--    - Public/anon can ONLY read approved comments (NO anonymous posting).
--    - Signed-in students & teachers can submit comments, forced to
--      status = 'pending' and is_featured = false until Admin approves.
--    - Admin has full control: create (including on behalf / custom display
--      name), read all, edit, approve/hide, feature, and delete.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shs_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL DEFAULT 'student',
  author_class TEXT,
  comment_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  is_featured BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT shs_comments_author_name_len CHECK (char_length(trim(author_name)) BETWEEN 2 AND 80),
  CONSTRAINT shs_comments_author_role_check CHECK (author_role IN ('student', 'teacher', 'admin', 'parent', 'alumni')),
  CONSTRAINT shs_comments_text_len CHECK (char_length(trim(comment_text)) BETWEEN 5 AND 1000),
  CONSTRAINT shs_comments_status_check CHECK (status IN ('pending', 'approved', 'hidden'))
);

-- Safe additive columns in case table already existed with fewer columns
ALTER TABLE public.shs_comments
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS author_role TEXT NOT NULL DEFAULT 'student',
  ADD COLUMN IF NOT EXISTS author_class TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

CREATE INDEX IF NOT EXISTS idx_shs_comments_status_featured_created
  ON public.shs_comments (status, is_featured DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shs_comments_user_id
  ON public.shs_comments (user_id);

DROP TRIGGER IF EXISTS trg_shs_comments_updated_at ON public.shs_comments;
CREATE TRIGGER trg_shs_comments_updated_at
  BEFORE UPDATE ON public.shs_comments
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_shs_comments_updated_at();

ALTER TABLE public.shs_comments ENABLE ROW LEVEL SECURITY;

-- Public & signed-in users can read APPROVED comments only
DROP POLICY IF EXISTS "shs_comments: read approved" ON public.shs_comments;
CREATE POLICY "shs_comments: read approved"
  ON public.shs_comments FOR SELECT
  TO anon, authenticated
  USING (status = 'approved');

-- Signed-in users can also read their OWN submitted comments (pending/hidden/approved)
DROP POLICY IF EXISTS "shs_comments: read own" ON public.shs_comments;
CREATE POLICY "shs_comments: read own"
  ON public.shs_comments FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR created_by = auth.uid());

-- Admins can read ALL comments (including pending and hidden)
DROP POLICY IF EXISTS "shs_comments: admin select all" ON public.shs_comments;
CREATE POLICY "shs_comments: admin select all"
  ON public.shs_comments FOR SELECT
  TO authenticated
  USING (public.is_admin());

-- Admins can insert ANY comment (including manual entries / custom display names)
DROP POLICY IF EXISTS "shs_comments: admin insert" ON public.shs_comments;
CREATE POLICY "shs_comments: admin insert"
  ON public.shs_comments FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

-- Signed-in students & teachers can submit ONLY their own comment for moderation
-- (forced to status = 'pending', is_featured = false, role matching profile.role)
DROP POLICY IF EXISTS "shs_comments: member insert pending" ON public.shs_comments;
CREATE POLICY "shs_comments: member insert pending"
  ON public.shs_comments FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND created_by = auth.uid()
    AND status = 'pending'
    AND is_featured = false
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('student', 'teacher')
        AND p.role = shs_comments.author_role
    )
  );

-- Only Admins can update (edit/approve/hide/feature) comments
DROP POLICY IF EXISTS "shs_comments: admin update" ON public.shs_comments;
CREATE POLICY "shs_comments: admin update"
  ON public.shs_comments FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Only Admins can delete comments
DROP POLICY IF EXISTS "shs_comments: admin delete" ON public.shs_comments;
CREATE POLICY "shs_comments: admin delete"
  ON public.shs_comments FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- -----------------------------------------------------------------------------
-- 6. Realtime publication & PostgREST schema reload
-- -----------------------------------------------------------------------------
ALTER TABLE public.class_slots REPLICA IDENTITY FULL;
ALTER TABLE public.class_session_links REPLICA IDENTITY FULL;
ALTER TABLE public.test_sessions REPLICA IDENTITY FULL;
ALTER TABLE public.shs_comments REPLICA IDENTITY FULL;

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
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'shs_comments'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.shs_comments;
    END IF;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

NOTIFY pgrst, 'reload schema';
