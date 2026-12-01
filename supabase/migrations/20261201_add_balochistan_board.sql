-- ═══════════════════════════════════════════════════════════════════════════
-- Scholario — Add Balochistan Board (BISE Balochistan) Master Migration
-- Safe & 100% re-runnable in Supabase SQL Editor.
-- Does NOT touch, modify, or delete any existing students, boards, or rows.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Register "Balochistan Board" in public.boards
--    (Schema uses text PK; no Postgres ENUM or CHECK constraints exist on board_id)
-- ---------------------------------------------------------------------------
INSERT INTO public.boards (id, name)
VALUES ('balochistan', 'Balochistan Board')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;

-- ---------------------------------------------------------------------------
-- 2. Seed Balochistan Board classes (Grades 9, 10, 11, 12)
-- ---------------------------------------------------------------------------
INSERT INTO public.classes (board_id, grade, display_name)
VALUES
  ('balochistan', '9',  '9th (SSC-I)'),
  ('balochistan', '10', '10th (SSC-II)'),
  ('balochistan', '11', '11th (HSSC-I)'),
  ('balochistan', '12', '12th (HSSC-II)')
ON CONFLICT (board_id, grade) DO UPDATE SET display_name = EXCLUDED.display_name;

-- ---------------------------------------------------------------------------
-- 3. Ensure all subjects required by Balochistan Board streams exist
-- ---------------------------------------------------------------------------
INSERT INTO public.subjects (name)
VALUES
  ('English'),
  ('Urdu'),
  ('Islamiat'),
  ('Pakistan Studies'),
  ('Mathematics'),
  ('Physics'),
  ('Chemistry'),
  ('Biology'),
  ('Computer Science'),
  ('General Mathematics'),
  ('General Science'),
  ('Civics'),
  ('Statistics'),
  ('Economics'),
  ('History of Pakistan')
ON CONFLICT (name) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Seed Balochistan Board streams (Grades 9-12)
-- ---------------------------------------------------------------------------
INSERT INTO public.streams (class_id, name)
SELECT c.id, v.stream_name
FROM public.classes c
JOIN (
  VALUES
    ('9',  'Science (Biology)'),
    ('9',  'Science (Computer Science)'),
    ('9',  'General / Humanities'),
    ('10', 'Science (Biology)'),
    ('10', 'Science (Computer Science)'),
    ('10', 'General / Humanities'),
    ('11', 'Pre-Medical'),
    ('11', 'Pre-Engineering'),
    ('11', 'Computer Science (ICS)'),
    ('11', 'General Science'),
    ('11', 'Humanities'),
    ('12', 'Pre-Medical'),
    ('12', 'Pre-Engineering'),
    ('12', 'Computer Science (ICS)'),
    ('12', 'General Science'),
    ('12', 'Humanities')
) AS v(grade, stream_name)
  ON v.grade = c.grade
WHERE c.board_id = 'balochistan'
ON CONFLICT (class_id, name) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. Map stream_subjects for every Balochistan Board stream
-- ---------------------------------------------------------------------------
INSERT INTO public.stream_subjects (stream_id, subject_id)
SELECT st.id, subj.id
FROM public.streams st
JOIN public.classes c ON c.id = st.class_id
JOIN public.subjects subj ON (
  -- Grades 9 & 10 (Matric / SSC)
  (c.grade IN ('9', '10') AND st.name = 'Science (Biology)' AND subj.name IN (
    'English', 'Urdu', 'Mathematics', 'Physics', 'Chemistry', 'Biology', 'Islamiat', 'Pakistan Studies'
  )) OR
  (c.grade IN ('9', '10') AND st.name = 'Science (Computer Science)' AND subj.name IN (
    'English', 'Urdu', 'Mathematics', 'Physics', 'Chemistry', 'Computer Science', 'Islamiat', 'Pakistan Studies'
  )) OR
  (c.grade IN ('9', '10') AND st.name = 'General / Humanities' AND subj.name IN (
    'English', 'Urdu', 'General Mathematics', 'General Science', 'Islamiat', 'Pakistan Studies', 'Civics'
  )) OR
  -- Grade 11 (HSSC-I)
  (c.grade = '11' AND st.name = 'Pre-Medical' AND subj.name IN (
    'English', 'Urdu', 'Physics', 'Chemistry', 'Biology', 'Islamiat'
  )) OR
  (c.grade = '11' AND st.name = 'Pre-Engineering' AND subj.name IN (
    'English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Islamiat'
  )) OR
  (c.grade = '11' AND st.name = 'Computer Science (ICS)' AND subj.name IN (
    'English', 'Urdu', 'Physics', 'Computer Science', 'Mathematics', 'Islamiat'
  )) OR
  (c.grade = '11' AND st.name = 'General Science' AND subj.name IN (
    'English', 'Urdu', 'Mathematics', 'Statistics', 'Economics', 'Islamiat'
  )) OR
  (c.grade = '11' AND st.name = 'Humanities' AND subj.name IN (
    'English', 'Urdu', 'Civics', 'History of Pakistan', 'Economics', 'Islamiat'
  )) OR
  -- Grade 12 (HSSC-II)
  (c.grade = '12' AND st.name = 'Pre-Medical' AND subj.name IN (
    'English', 'Urdu', 'Physics', 'Chemistry', 'Biology', 'Pakistan Studies'
  )) OR
  (c.grade = '12' AND st.name = 'Pre-Engineering' AND subj.name IN (
    'English', 'Urdu', 'Physics', 'Chemistry', 'Mathematics', 'Pakistan Studies'
  )) OR
  (c.grade = '12' AND st.name = 'Computer Science (ICS)' AND subj.name IN (
    'English', 'Urdu', 'Physics', 'Computer Science', 'Mathematics', 'Pakistan Studies'
  )) OR
  (c.grade = '12' AND st.name = 'General Science' AND subj.name IN (
    'English', 'Urdu', 'Mathematics', 'Statistics', 'Economics', 'Pakistan Studies'
  )) OR
  (c.grade = '12' AND st.name = 'Humanities' AND subj.name IN (
    'English', 'Urdu', 'Civics', 'History of Pakistan', 'Economics', 'Pakistan Studies'
  ))
)
WHERE c.board_id = 'balochistan'
ON CONFLICT (stream_id, subject_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 6. Seed distinct class_offerings per (class_id, subject_id) for Balochistan
--    Matches complete_student_onboarding() RPC which queries class_offerings
--    by (class_id, subject_id = ANY(v_subject_ids)). Uses WHERE NOT EXISTS so
--    re-running never creates duplicate offerings and preserves teacher assignments.
-- ---------------------------------------------------------------------------
INSERT INTO public.class_offerings (class_id, subject_id)
SELECT DISTINCT c.id, ss.subject_id
FROM public.classes c
JOIN public.streams st ON st.class_id = c.id
JOIN public.stream_subjects ss ON ss.stream_id = st.id
WHERE c.board_id = 'balochistan'
  AND NOT EXISTS (
    SELECT 1
    FROM public.class_offerings co
    WHERE co.class_id = c.id
      AND co.subject_id = ss.subject_id
  );

-- ---------------------------------------------------------------------------
-- 7. Seed default fee_configs for Balochistan Board classes
--    Matric (9th & 10th): PKR 3,000 (all subjects; PKR 1,000/subject in app logic)
--    FSc (11th & 12th):   PKR 4,000 (all subjects; PKR 1,000/subject in app logic)
--    Copies existing universal payment instructions & WhatsApp helpline if set.
--    ON CONFLICT (class_id) DO NOTHING ensures admin-customized prices are never overwritten.
-- ---------------------------------------------------------------------------
INSERT INTO public.fee_configs (class_id, amount, payment_instructions, whatsapp_number)
SELECT
  c.id,
  CASE WHEN c.grade IN ('11', '12') THEN 4000 ELSE 3000 END,
  COALESCE(
    (SELECT fc.payment_instructions FROM public.fee_configs fc WHERE fc.class_id IS NULL LIMIT 1),
    (SELECT fc.payment_instructions FROM public.fee_configs fc WHERE fc.payment_instructions IS NOT NULL LIMIT 1),
    'Easypaisa:
Number: 03335292094
Name: Sadia Fatima

JazzCash:
Number: 03058969050
Name: Haseena Bibi'
  ),
  COALESCE(
    (SELECT fc.whatsapp_number FROM public.fee_configs fc WHERE fc.class_id IS NULL LIMIT 1),
    (SELECT fc.whatsapp_number FROM public.fee_configs fc WHERE fc.whatsapp_number IS NOT NULL LIMIT 1),
    '03222314436'
  )
FROM public.classes c
WHERE c.board_id = 'balochistan'
ON CONFLICT (class_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 8. RLS, Functions, Views & Scholarship Tiers Audit Note:
--    - No Postgres ENUM types or CHECK constraints exist on board_id columns.
--    - Existing RLS policies on boards, classes, streams, subjects,
--      stream_subjects, class_offerings, fee_configs, fee_statuses, profiles,
--      enrollments, payment_requests, and scholarship_tiers are board-agnostic.
--    - complete_student_onboarding() RPC and handle_roster_profile_link()
--      trigger are board-agnostic and immediately support 'balochistan'.
--    - scholarship_tiers.applicable_boards defaults to '"all"'::jsonb, so
--      merit scholarships automatically apply to Balochistan Board students.
-- ---------------------------------------------------------------------------

COMMIT;

-- Reload PostgREST schema cache so API clients see new rows immediately
NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- 9. Non-destructive verification query (read-only)
-- ---------------------------------------------------------------------------
SELECT
  b.id AS board_id,
  b.name AS board_name,
  c.grade,
  c.display_name,
  fc.amount AS monthly_fee_pkr,
  COUNT(DISTINCT st.id) AS streams_count,
  COUNT(DISTINCT co.id) AS offerings_count
FROM public.boards b
JOIN public.classes c ON c.board_id = b.id
LEFT JOIN public.fee_configs fc ON fc.class_id = c.id
LEFT JOIN public.streams st ON st.class_id = c.id
LEFT JOIN public.class_offerings co ON co.class_id = c.id
WHERE b.id = 'balochistan'
GROUP BY b.id, b.name, c.grade, c.display_name, fc.amount
ORDER BY c.grade::int;
