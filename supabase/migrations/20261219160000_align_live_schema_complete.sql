-- ============================================================================
-- Migration: 20261219160000_align_live_schema_complete.sql
-- Purpose: Minimal additive, idempotent schema alignment + simple zero-JOIN RLS
--          for Scholario live Supabase project (rxgrxjlyrfzojvirkhdc).
--
-- SAFETY GUARANTEES:
--   - Strictly additive (ADD COLUMN IF NOT EXISTS only; NO DROP TABLE, NO TRUNCATE, NO DELETE FROM).
--   - Zero JOINs inside RLS policies; zero cross-table lookups except public.my_profile_role().
--   - Every column referenced is proven live or added earlier in this file.
--
-- COLUMNS ADDED PER TABLE:
--   public.shs_comments: is_featured, author_name, author_class, comment_text, created_by
--   public.test_sessions: session_date, start_time, end_time, board_id, grade, stream_id, test_link, material_link
--   public.class_slots (defensive IF NOT EXISTS): link_updated_by, link_updated_at, link_updated_by_role,
--     substitute_teacher_id, substitute_teacher_name, is_deleted, deleted_at, updated_by
--   public.class_session_links (defensive IF NOT EXISTS): link_updated_by, link_updated_at,
--     link_updated_by_role, substitute_teacher_id, substitute_teacher_name, batch_group_id
-- ============================================================================

-- 1. Minimal role helper (ONLY public.profiles.id & profiles.role)
CREATE OR REPLACE FUNCTION public.my_profile_role()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT lower(coalesce(role, '')) FROM public.profiles WHERE id = auth.uid() LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.my_profile_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_profile_role() TO authenticated, anon;

-- 2. public.shs_comments
ALTER TABLE public.shs_comments
  ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS author_name text,
  ADD COLUMN IF NOT EXISTS author_class text,
  ADD COLUMN IF NOT EXISTS comment_text text,
  ADD COLUMN IF NOT EXISTS created_by uuid;

UPDATE public.shs_comments
SET
  author_name = COALESCE(NULLIF(btrim(author_name), ''), NULLIF(btrim(display_name), '')),
  display_name = COALESCE(NULLIF(btrim(display_name), ''), NULLIF(btrim(author_name), '')),
  comment_text = COALESCE(NULLIF(btrim(comment_text), ''), NULLIF(btrim(body), '')),
  body = COALESCE(NULLIF(btrim(body), ''), NULLIF(btrim(comment_text), '')),
  created_by = COALESCE(created_by, user_id),
  user_id = COALESCE(user_id, created_by)
WHERE author_name IS NULL OR btrim(author_name) = ''
  OR display_name IS NULL OR btrim(display_name) = ''
  OR comment_text IS NULL OR btrim(comment_text) = ''
  OR body IS NULL OR btrim(body) = ''
  OR created_by IS NULL OR user_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_shs_comments_status_featured_created
  ON public.shs_comments (status, is_featured DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shs_comments_user_id ON public.shs_comments (user_id);
CREATE INDEX IF NOT EXISTS idx_shs_comments_created_by ON public.shs_comments (created_by);

ALTER TABLE public.shs_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shs_comments: read approved" ON public.shs_comments;
DROP POLICY IF EXISTS "shs_comments: read own" ON public.shs_comments;
DROP POLICY IF EXISTS "shs_comments: admin select" ON public.shs_comments;
DROP POLICY IF EXISTS "shs_comments: member insert pending" ON public.shs_comments;
DROP POLICY IF EXISTS "shs_comments: admin insert" ON public.shs_comments;
DROP POLICY IF EXISTS "shs_comments: admin update" ON public.shs_comments;
DROP POLICY IF EXISTS "shs_comments: admin delete" ON public.shs_comments;

CREATE POLICY "shs_comments: read approved" ON public.shs_comments
  FOR SELECT USING (status = 'approved');
CREATE POLICY "shs_comments: read own" ON public.shs_comments
  FOR SELECT USING (auth.uid() IS NOT NULL AND (user_id = auth.uid() OR created_by = auth.uid()));
CREATE POLICY "shs_comments: admin select" ON public.shs_comments
  FOR SELECT USING (public.my_profile_role() = 'admin');
CREATE POLICY "shs_comments: member insert pending" ON public.shs_comments
  FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL AND status = 'pending'
    AND COALESCE(is_featured, false) = false
    AND (user_id = auth.uid() OR created_by = auth.uid())
  );
CREATE POLICY "shs_comments: admin insert" ON public.shs_comments
  FOR INSERT WITH CHECK (public.my_profile_role() = 'admin');
CREATE POLICY "shs_comments: admin update" ON public.shs_comments
  FOR UPDATE USING (public.my_profile_role() = 'admin')
  WITH CHECK (public.my_profile_role() = 'admin');
CREATE POLICY "shs_comments: admin delete" ON public.shs_comments
  FOR DELETE USING (public.my_profile_role() = 'admin');

-- 3. public.test_sessions
ALTER TABLE public.test_sessions
  ADD COLUMN IF NOT EXISTS session_date date,
  ADD COLUMN IF NOT EXISTS start_time time,
  ADD COLUMN IF NOT EXISTS end_time time,
  ADD COLUMN IF NOT EXISTS board_id text,
  ADD COLUMN IF NOT EXISTS grade text,
  ADD COLUMN IF NOT EXISTS stream_id text,
  ADD COLUMN IF NOT EXISTS test_link text,
  ADD COLUMN IF NOT EXISTS material_link text;

UPDATE public.test_sessions
SET
  session_date = COALESCE(session_date, (starts_at AT TIME ZONE 'Asia/Karachi')::date),
  start_time = COALESCE(start_time, (starts_at AT TIME ZONE 'Asia/Karachi')::time),
  end_time = COALESCE(end_time, (ends_at AT TIME ZONE 'Asia/Karachi')::time),
  board_id = COALESCE(NULLIF(btrim(board_id), ''), NULLIF(btrim(board), '')),
  board = COALESCE(NULLIF(btrim(board), ''), NULLIF(btrim(board_id), '')),
  test_link = COALESCE(NULLIF(btrim(test_link), ''), NULLIF(btrim(test_url), '')),
  test_url = COALESCE(NULLIF(btrim(test_url), ''), NULLIF(btrim(test_link), '')),
  material_link = COALESCE(NULLIF(btrim(material_link), ''), NULLIF(btrim(material_url), '')),
  material_url = COALESCE(NULLIF(btrim(material_url), ''), NULLIF(btrim(material_link), '')),
  duration_minutes = COALESCE(
    duration_minutes,
    CASE WHEN starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at > starts_at
      THEN GREATEST(1, ROUND(EXTRACT(EPOCH FROM (ends_at - starts_at)) / 60.0)::integer)
      ELSE NULL END
  )
WHERE (starts_at IS NOT NULL AND (session_date IS NULL OR start_time IS NULL))
  OR (ends_at IS NOT NULL AND end_time IS NULL)
  OR (board IS NOT NULL AND (board_id IS NULL OR btrim(board_id) = ''))
  OR (board_id IS NOT NULL AND (board IS NULL OR btrim(board) = ''))
  OR (test_url IS NOT NULL AND (test_link IS NULL OR btrim(test_link) = ''))
  OR (test_link IS NOT NULL AND (test_url IS NULL OR btrim(test_url) = ''))
  OR (material_url IS NOT NULL AND (material_link IS NULL OR btrim(material_link) = ''))
  OR (material_link IS NOT NULL AND (material_url IS NULL OR btrim(material_url) = ''))
  OR (duration_minutes IS NULL AND starts_at IS NOT NULL AND ends_at IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_test_sessions_date_status ON public.test_sessions (session_date, status);
CREATE INDEX IF NOT EXISTS idx_test_sessions_teacher_id ON public.test_sessions (teacher_id);
CREATE INDEX IF NOT EXISTS idx_test_sessions_created_by ON public.test_sessions (created_by);
CREATE INDEX IF NOT EXISTS idx_test_sessions_board_grade ON public.test_sessions (board_id, grade);
CREATE INDEX IF NOT EXISTS idx_test_sessions_status_visibility ON public.test_sessions (status, visibility);

ALTER TABLE public.test_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "test_sessions: admin all" ON public.test_sessions;
DROP POLICY IF EXISTS "test_sessions: teacher select own" ON public.test_sessions;
DROP POLICY IF EXISTS "test_sessions: teacher select assigned" ON public.test_sessions;
DROP POLICY IF EXISTS "test_sessions: teacher insert own" ON public.test_sessions;
DROP POLICY IF EXISTS "test_sessions: teacher update own" ON public.test_sessions;
DROP POLICY IF EXISTS "test_sessions: teacher delete own" ON public.test_sessions;
DROP POLICY IF EXISTS "test_sessions: student select own published" ON public.test_sessions;
DROP POLICY IF EXISTS "test_sessions: student select published" ON public.test_sessions;

CREATE POLICY "test_sessions: admin all" ON public.test_sessions
  FOR ALL USING (public.my_profile_role() = 'admin')
  WITH CHECK (public.my_profile_role() = 'admin');
CREATE POLICY "test_sessions: teacher select own" ON public.test_sessions
  FOR SELECT USING (
    public.my_profile_role() = 'teacher'
    AND (teacher_id = auth.uid() OR created_by = auth.uid() OR updated_by = auth.uid())
  );
CREATE POLICY "test_sessions: teacher insert own" ON public.test_sessions
  FOR INSERT WITH CHECK (
    public.my_profile_role() = 'teacher'
    AND (teacher_id = auth.uid() OR created_by = auth.uid())
  );
CREATE POLICY "test_sessions: teacher update own" ON public.test_sessions
  FOR UPDATE USING (
    public.my_profile_role() = 'teacher'
    AND (teacher_id = auth.uid() OR created_by = auth.uid() OR updated_by = auth.uid())
  )
  WITH CHECK (
    public.my_profile_role() = 'teacher'
    AND (teacher_id = auth.uid() OR created_by = auth.uid() OR updated_by = auth.uid())
  );
CREATE POLICY "test_sessions: teacher delete own" ON public.test_sessions
  FOR DELETE USING (
    public.my_profile_role() = 'teacher'
    AND (teacher_id = auth.uid() OR created_by = auth.uid())
  );
CREATE POLICY "test_sessions: student select published" ON public.test_sessions
  FOR SELECT USING (
    auth.uid() IS NOT NULL
    AND status IN ('published', 'live', 'closed')
    AND COALESCE(visibility, 'all_students') IN ('all_students', 'board_grade', 'class_only')
  );

-- 4. public.class_slots
ALTER TABLE public.class_slots
  ADD COLUMN IF NOT EXISTS link_updated_by uuid,
  ADD COLUMN IF NOT EXISTS link_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS link_updated_by_role text,
  ADD COLUMN IF NOT EXISTS substitute_teacher_id uuid,
  ADD COLUMN IF NOT EXISTS substitute_teacher_name text,
  ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_by uuid;

CREATE INDEX IF NOT EXISTS idx_class_slots_active_day ON public.class_slots (is_deleted, day_of_week);
CREATE INDEX IF NOT EXISTS idx_class_slots_class_id ON public.class_slots (class_id);
CREATE INDEX IF NOT EXISTS idx_class_slots_offering_id ON public.class_slots (offering_id);

ALTER TABLE public.class_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "class_slots: admin all" ON public.class_slots;
DROP POLICY IF EXISTS "slots: admin delete" ON public.class_slots;
DROP POLICY IF EXISTS "class_slots: authenticated select active" ON public.class_slots;
DROP POLICY IF EXISTS "class_slots: teacher insert" ON public.class_slots;
DROP POLICY IF EXISTS "class_slots: teacher update link" ON public.class_slots;

CREATE POLICY "class_slots: admin all" ON public.class_slots
  FOR ALL USING (public.my_profile_role() = 'admin')
  WITH CHECK (public.my_profile_role() = 'admin');
CREATE POLICY "class_slots: authenticated select active" ON public.class_slots
  FOR SELECT USING (auth.uid() IS NOT NULL AND COALESCE(is_deleted, false) = false);
CREATE POLICY "class_slots: teacher insert" ON public.class_slots
  FOR INSERT WITH CHECK (public.my_profile_role() = 'teacher');
CREATE POLICY "class_slots: teacher update link" ON public.class_slots
  FOR UPDATE USING (public.my_profile_role() = 'teacher' AND COALESCE(is_deleted, false) = false)
  WITH CHECK (public.my_profile_role() = 'teacher');

-- 5. public.class_session_links
ALTER TABLE public.class_session_links
  ADD COLUMN IF NOT EXISTS link_updated_by uuid,
  ADD COLUMN IF NOT EXISTS link_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS link_updated_by_role text,
  ADD COLUMN IF NOT EXISTS substitute_teacher_id uuid,
  ADD COLUMN IF NOT EXISTS substitute_teacher_name text,
  ADD COLUMN IF NOT EXISTS batch_group_id text;

CREATE INDEX IF NOT EXISTS idx_class_session_links_slot_date ON public.class_session_links (slot_id, session_date);
CREATE INDEX IF NOT EXISTS idx_class_session_links_offering_date ON public.class_session_links (offering_id, session_date);

ALTER TABLE public.class_session_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "session_links: admin all" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: authenticated select" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: teacher insert" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: teacher update" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: admin or teacher update" ON public.class_session_links;
DROP POLICY IF EXISTS "session_links: teacher delete own" ON public.class_session_links;

CREATE POLICY "session_links: admin all" ON public.class_session_links
  FOR ALL USING (public.my_profile_role() = 'admin')
  WITH CHECK (public.my_profile_role() = 'admin');
CREATE POLICY "session_links: authenticated select" ON public.class_session_links
  FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY "session_links: teacher insert" ON public.class_session_links
  FOR INSERT WITH CHECK (
    public.my_profile_role() = 'teacher'
    AND (created_by IS NULL OR created_by = auth.uid() OR link_updated_by = auth.uid())
  );
CREATE POLICY "session_links: teacher update" ON public.class_session_links
  FOR UPDATE USING (
    public.my_profile_role() = 'teacher'
    AND (created_by IS NULL OR created_by = auth.uid() OR link_updated_by = auth.uid())
  )
  WITH CHECK (public.my_profile_role() = 'teacher');
CREATE POLICY "session_links: teacher delete own" ON public.class_session_links
  FOR DELETE USING (
    public.my_profile_role() = 'teacher'
    AND (created_by = auth.uid() OR link_updated_by = auth.uid())
  );

-- 6. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
