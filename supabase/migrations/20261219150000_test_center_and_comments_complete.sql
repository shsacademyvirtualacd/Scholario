-- =============================================================================
-- Migration: Complete Test Center Redesign + Schedule & Class Link RLS Fixes
--            + SHS Community Comments Section (public.shs_comments)
-- File: supabase/migrations/20261219150000_test_center_and_comments_complete.sql
--
-- VERIFIED AGAINST LIVE SCHEMA:
-- - public.profiles: id:uuid, role, full_name, class_id:uuid, board, grade,
--   stream, subject, batch (NO grade_level column)
-- - public.classes: id:uuid, board_id:text, grade:text, display_name:text,
--   teacher_id:uuid, subject:text, batch
-- - public.class_offerings: id:uuid, teacher_id:uuid, class_id:uuid, subject...
-- - public.class_slots: id:uuid, offering_id:uuid, day_of_week:smallint,
--   start_time:time, end_time (NO class_id, NO teacher_id)
-- - public.class_session_links: id:uuid, slot_id:uuid, offering_id:uuid,
--   session_date:date, meeting_url, posted_by (additive link_url/created_by too)
-- - public.tests: id:TEXT, title, instructions, subject, grade, stream, offering_id:uuid
-- - public.test_submissions: exists
--
-- SAFETY:
-- - Strictly additive, idempotent, and re-runnable on live production.
-- - ZERO DROP TABLE, ZERO DELETE, ZERO TRUNCATE of production/student data.
-- - Unique index on class_session_links(slot_id, session_date) is guarded so
--   duplicate legacy rows never crash the migration or get deleted.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Safe optional column setup on public.teachers (if table exists)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.teachers') IS NOT NULL THEN
    ALTER TABLE public.teachers ADD COLUMN IF NOT EXISTS user_id UUID;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Shared helper functions (PL/pgSQL avoids parse errors on optional tables)
-- -----------------------------------------------------------------------------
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

CREATE OR REPLACE FUNCTION public.my_teacher_ids()
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[] := '{}'::uuid[];
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR to_regclass('public.teachers') IS NULL THEN
    RETURN v_ids;
  END IF;

  IF to_regclass('public.roster') IS NOT NULL THEN
    EXECUTE $q$
      SELECT COALESCE(array_agg(DISTINCT t.id), '{}'::uuid[])
      FROM public.teachers t
      WHERE t.user_id = $1
         OR EXISTS (
           SELECT 1
           FROM public.roster r
           WHERE r.profile_id = $1
             AND NOT COALESCE(r.suspended, false)
             AND lower(COALESCE(r.email, '')) = lower(COALESCE(t.email, ''))
         )
         OR EXISTS (
           SELECT 1
           FROM auth.users u
           WHERE u.id = $1
             AND lower(COALESCE(u.email, '')) = lower(COALESCE(t.email, ''))
         )
    $q$ INTO v_ids USING v_uid;
  ELSE
    EXECUTE $q$
      SELECT COALESCE(array_agg(DISTINCT t.id), '{}'::uuid[])
      FROM public.teachers t
      WHERE t.user_id = $1
         OR EXISTS (
           SELECT 1
           FROM auth.users u
           WHERE u.id = $1
             AND lower(COALESCE(u.email, '')) = lower(COALESCE(t.email, ''))
         )
    $q$ INTO v_ids USING v_uid;
  END IF;

  RETURN COALESCE(v_ids, '{}'::uuid[]);
END;
$$;

CREATE OR REPLACE FUNCTION public.my_teacher_offering_ids()
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[] := '{}'::uuid[];
  v_uid uuid := auth.uid();
  v_teacher_ids uuid[] := public.my_teacher_ids();
BEGIN
  IF v_uid IS NULL OR to_regclass('public.class_offerings') IS NULL THEN
    RETURN v_ids;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT co.id), '{}'::uuid[])
  INTO v_ids
  FROM public.class_offerings co
  LEFT JOIN public.classes c ON c.id = co.class_id
  WHERE co.teacher_id = v_uid
     OR co.teacher_id = ANY(v_teacher_ids)
     OR c.teacher_id = v_uid;

  RETURN COALESCE(v_ids, '{}'::uuid[]);
END;
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_for_test_session(
  p_teacher_id UUID,
  p_class_id UUID,
  p_subject TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_teacher_ids uuid[] := public.my_teacher_ids();
  v_offering_ids uuid[] := public.my_teacher_offering_ids();
  v_clean_subject text := lower(trim(COALESCE(p_subject, '')));
  v_has_subjects_tbl boolean := (to_regclass('public.subjects') IS NOT NULL);
  v_match boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  IF p_teacher_id IS NOT NULL AND (p_teacher_id = v_uid OR p_teacher_id = ANY(v_teacher_ids)) THEN
    RETURN true;
  END IF;

  IF p_class_id IS NULL THEN
    RETURN false;
  END IF;

  -- Direct match on classes.teacher_id (matches live schema)
  SELECT EXISTS (
    SELECT 1
    FROM public.classes c
    WHERE c.id = p_class_id
      AND c.teacher_id = v_uid
  ) INTO v_match;
  IF v_match THEN
    RETURN true;
  END IF;

  -- Match via class_offerings (safe whether subject is TEXT column or subject_id UUID FK)
  IF v_has_subjects_tbl THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.class_offerings co
      LEFT JOIN public.subjects s
        ON s.id::text = NULLIF(to_jsonb(co)->>'subject_id', '')
      WHERE (co.teacher_id = v_uid OR co.id = ANY(v_offering_ids))
        AND co.class_id = p_class_id
        AND (
          v_clean_subject = ''
          OR lower(trim(COALESCE(to_jsonb(co)->>'subject', s.name, ''))) = v_clean_subject
        )
    ) INTO v_match;
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE (co.teacher_id = v_uid OR co.id = ANY(v_offering_ids))
        AND co.class_id = p_class_id
        AND (
          v_clean_subject = ''
          OR lower(trim(COALESCE(to_jsonb(co)->>'subject', ''))) = v_clean_subject
        )
    ) INTO v_match;
  END IF;

  RETURN COALESCE(v_match, false);
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Schedule persistence: public.class_slots
--    NOTE: class_slots has NO class_id and NO teacher_id.
--          Class & teacher ALWAYS resolve via offering_id -> class_offerings.
-- -----------------------------------------------------------------------------
ALTER TABLE public.class_slots
  ADD COLUMN IF NOT EXISTS link_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS link_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS link_updated_by_role TEXT,
  ADD COLUMN IF NOT EXISTS substitute_teacher_id UUID,
  ADD COLUMN IF NOT EXISTS substitute_teacher_name TEXT;

CREATE INDEX IF NOT EXISTS idx_class_slots_offering_id
  ON public.class_slots (offering_id);

CREATE INDEX IF NOT EXISTS idx_class_slots_day_start
  ON public.class_slots (day_of_week, start_time);

ALTER TABLE public.class_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "slots: read" ON public.class_slots;
CREATE POLICY "slots: read"
  ON public.class_slots FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE co.id = class_slots.offering_id
        AND co.teacher_id = auth.uid()
    )
    OR substitute_teacher_id = ANY(public.my_teacher_ids())
    OR EXISTS (
      SELECT 1
      FROM public.enrollments e
      WHERE e.student_id = auth.uid()
        AND e.offering_id = class_slots.offering_id
    )
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      JOIN public.class_offerings co ON co.id = class_slots.offering_id
      WHERE p.id = auth.uid()
        AND p.role::text = 'student'
        AND p.class_id IS NOT NULL
        AND p.class_id = co.class_id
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
    EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE co.id = class_slots.offering_id
        AND co.teacher_id = auth.uid()
    )
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR substitute_teacher_id = ANY(public.my_teacher_ids())
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE co.id = class_slots.offering_id
        AND co.teacher_id = auth.uid()
    )
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR substitute_teacher_id = ANY(public.my_teacher_ids())
  );

-- -----------------------------------------------------------------------------
-- 4. Teacher class link visibility: public.class_session_links
--    Supports BOTH live columns (meeting_url, posted_by) AND app columns
--    (link_url, created_by) additively with zero data loss.
-- -----------------------------------------------------------------------------
ALTER TABLE public.class_session_links
  ADD COLUMN IF NOT EXISTS link_url TEXT,
  ADD COLUMN IF NOT EXISTS meeting_url TEXT,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS posted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS link_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS link_updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS link_updated_by_role TEXT DEFAULT 'teacher',
  ADD COLUMN IF NOT EXISTS substitute_teacher_id UUID,
  ADD COLUMN IF NOT EXISTS substitute_teacher_name TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

-- Additive backfill ONLY where target is NULL (never overwrites or deletes)
UPDATE public.class_session_links
SET link_url = meeting_url
WHERE link_url IS NULL AND meeting_url IS NOT NULL;

UPDATE public.class_session_links
SET meeting_url = link_url
WHERE meeting_url IS NULL AND link_url IS NOT NULL;

UPDATE public.class_session_links
SET created_by = posted_by
WHERE created_by IS NULL AND posted_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_class_session_links_session_date
  ON public.class_session_links (session_date);

CREATE INDEX IF NOT EXISTS idx_class_session_links_offering_date
  ON public.class_session_links (offering_id, session_date);

-- Guarded unique index on (slot_id, session_date): never deletes duplicate rows
DO $$
DECLARE
  v_dup_count bigint := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'class_session_links'
      AND c.contype IN ('p', 'u')
      AND (
        SELECT array_agg(a.attname::text ORDER BY k.ord)
        FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
      ) = ARRAY['slot_id', 'session_date']
  ) THEN
    SELECT count(*)
    INTO v_dup_count
    FROM (
      SELECT slot_id, session_date
      FROM public.class_session_links
      WHERE slot_id IS NOT NULL AND session_date IS NOT NULL
      GROUP BY slot_id, session_date
      HAVING count(*) > 1
    ) dups;

    IF v_dup_count = 0 THEN
      CREATE UNIQUE INDEX IF NOT EXISTS idx_class_session_links_slot_date_uidx
        ON public.class_session_links (slot_id, session_date);
    ELSE
      RAISE NOTICE 'Skipped UNIQUE index on class_session_links(slot_id, session_date): found % duplicate group(s). Existing rows preserved.', v_dup_count;
      CREATE INDEX IF NOT EXISTS idx_class_session_links_slot_date_idx
        ON public.class_session_links (slot_id, session_date);
    END IF;
  END IF;
END $$;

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
    OR EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE co.id = class_session_links.offering_id
        AND co.teacher_id = auth.uid()
    )
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT cs.id
      FROM public.class_slots cs
      JOIN public.class_offerings co ON co.id = cs.offering_id
      WHERE co.teacher_id = auth.uid()
         OR cs.offering_id = ANY(public.my_teacher_offering_ids())
         OR cs.substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
    OR posted_by = auth.uid()
  );

DROP POLICY IF EXISTS "session_links: admin or teacher update" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher update"
  ON public.class_session_links FOR UPDATE
  TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE co.id = class_session_links.offering_id
        AND co.teacher_id = auth.uid()
    )
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT cs.id
      FROM public.class_slots cs
      JOIN public.class_offerings co ON co.id = cs.offering_id
      WHERE co.teacher_id = auth.uid()
         OR cs.offering_id = ANY(public.my_teacher_offering_ids())
         OR cs.substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
    OR posted_by = auth.uid()
  )
  WITH CHECK (
    public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE co.id = class_session_links.offering_id
        AND co.teacher_id = auth.uid()
    )
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT cs.id
      FROM public.class_slots cs
      JOIN public.class_offerings co ON co.id = cs.offering_id
      WHERE co.teacher_id = auth.uid()
         OR cs.offering_id = ANY(public.my_teacher_offering_ids())
         OR cs.substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
    OR posted_by = auth.uid()
  );

DROP POLICY IF EXISTS "session_links: admin or teacher delete" ON public.class_session_links;
CREATE POLICY "session_links: admin or teacher delete"
  ON public.class_session_links FOR DELETE
  TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1
      FROM public.class_offerings co
      WHERE co.id = class_session_links.offering_id
        AND co.teacher_id = auth.uid()
    )
    OR offering_id = ANY(public.my_teacher_offering_ids())
    OR slot_id IN (
      SELECT cs.id
      FROM public.class_slots cs
      JOIN public.class_offerings co ON co.id = cs.offering_id
      WHERE co.teacher_id = auth.uid()
         OR cs.offering_id = ANY(public.my_teacher_offering_ids())
         OR cs.substitute_teacher_id = ANY(public.my_teacher_ids())
    )
    OR created_by = auth.uid()
    OR posted_by = auth.uid()
  );

-- -----------------------------------------------------------------------------
-- 5. Redesigned Test Center table: public.test_sessions
--    NOTE: test_id is TEXT to match live public.tests.id (TEXT)!
--    Supports workflow: draft | published | live | closed
--    Supports visibility: class_only | board_grade | all_students
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.test_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  board_id TEXT NOT NULL DEFAULT 'fbise',
  class_id UUID REFERENCES public.classes(id) ON DELETE SET NULL,
  grade TEXT NOT NULL,
  stream_id UUID,
  stream TEXT,
  subject TEXT NOT NULL,
  session_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  duration_minutes INTEGER,
  teacher_id UUID,
  teacher_name TEXT,
  test_id TEXT REFERENCES public.tests(id) ON DELETE SET NULL,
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

-- Safely convert test_id to TEXT + FK to public.tests(id) if table pre-existed with UUID
DO $$
DECLARE
  v_type text;
  c RECORD;
BEGIN
  SELECT data_type
  INTO v_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'test_sessions'
    AND column_name = 'test_id';

  IF v_type IS NOT NULL AND v_type <> 'text' THEN
    FOR c IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.test_sessions'::regclass
        AND contype = 'f'
        AND pg_get_constraintdef(oid) ILIKE '%(test_id)%'
    LOOP
      EXECUTE format('ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS %I', c.conname);
    END LOOP;
    EXECUTE 'ALTER TABLE public.test_sessions ALTER COLUMN test_id TYPE TEXT USING test_id::text';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.test_sessions'::regclass
      AND contype = 'f'
      AND conname = 'test_sessions_test_id_fkey'
  ) THEN
    ALTER TABLE public.test_sessions
      ADD CONSTRAINT test_sessions_test_id_fkey
      FOREIGN KEY (test_id) REFERENCES public.tests(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Safely ensure CHECK constraints include 'live' and valid visibility/time range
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

CREATE INDEX IF NOT EXISTS idx_test_sessions_test_id
  ON public.test_sessions (test_id);

CREATE INDEX IF NOT EXISTS idx_test_sessions_status_visibility
  ON public.test_sessions (status, visibility);

DROP TRIGGER IF EXISTS trg_test_sessions_updated_at ON public.test_sessions;
CREATE TRIGGER trg_test_sessions_updated_at
  BEFORE UPDATE ON public.test_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_test_sessions_updated_at();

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

-- Student read policy uses ONLY verified live columns (profiles.board, profiles.grade,
-- profiles.stream, profiles.class_id, classes.board_id, classes.grade — NO grade_level)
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
      WHERE p.id = auth.uid()
        AND p.role::text = 'student'
        AND (
          test_sessions.visibility = 'all_students'
          OR (
            test_sessions.visibility = 'class_only'
            AND test_sessions.class_id IS NOT NULL
            AND p.class_id = test_sessions.class_id
          )
          OR (
            (test_sessions.visibility = 'board_grade' OR test_sessions.class_id IS NULL)
            AND public.normalize_grade_key(test_sessions.grade)
                = public.normalize_grade_key(COALESCE(c.grade, p.grade))
            AND (
              lower(trim(COALESCE(test_sessions.board_id, ''))) = ''
              OR lower(trim(COALESCE(c.board_id, p.board, ''))) = ''
              OR lower(trim(COALESCE(c.board_id, p.board, ''))) LIKE '%' || lower(trim(test_sessions.board_id)) || '%'
              OR lower(trim(test_sessions.board_id)) LIKE '%' || lower(trim(COALESCE(c.board_id, p.board, ''))) || '%'
            )
          )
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
-- 6. SHS Community Comments Section: public.shs_comments
--    - Public/anon can ONLY read approved comments (NO anonymous posting).
--    - Signed-in students & teachers submit with status = 'pending',
--      is_featured = false until Admin approves.
--    - Admin has full control: create (including custom display names),
--      read all, edit, approve/hide, feature, and delete.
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

DROP POLICY IF EXISTS "shs_comments: read approved" ON public.shs_comments;
CREATE POLICY "shs_comments: read approved"
  ON public.shs_comments FOR SELECT
  TO anon, authenticated
  USING (status = 'approved');

DROP POLICY IF EXISTS "shs_comments: read own" ON public.shs_comments;
CREATE POLICY "shs_comments: read own"
  ON public.shs_comments FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR created_by = auth.uid());

DROP POLICY IF EXISTS "shs_comments: admin select all" ON public.shs_comments;
CREATE POLICY "shs_comments: admin select all"
  ON public.shs_comments FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "shs_comments: admin insert" ON public.shs_comments;
CREATE POLICY "shs_comments: admin insert"
  ON public.shs_comments FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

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
        AND p.role::text IN ('student', 'teacher')
        AND p.role::text = shs_comments.author_role
    )
  );

DROP POLICY IF EXISTS "shs_comments: admin update" ON public.shs_comments;
CREATE POLICY "shs_comments: admin update"
  ON public.shs_comments FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "shs_comments: admin delete" ON public.shs_comments;
CREATE POLICY "shs_comments: admin delete"
  ON public.shs_comments FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- -----------------------------------------------------------------------------
-- 7. Realtime publication & PostgREST schema reload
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
