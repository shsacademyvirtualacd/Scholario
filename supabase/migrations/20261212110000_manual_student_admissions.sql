-- Only the configured Worker may call this. Account creation remains in GoTrue.
BEGIN;
CREATE OR REPLACE FUNCTION public.scholario_assign_manual_student(
  p_student_id uuid, p_name text, p_offering_ids uuid[]
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_email text;
  v_plan jsonb;
  v_class uuid;
  v_subjects text[];
  v_count integer;
  v_classes integer;
  v_roster public.roster%ROWTYPE;
BEGIN
  SELECT lower(email), raw_app_meta_data->'scholario_manual_student_plan' INTO v_email, v_plan FROM auth.users WHERE id = p_student_id
    AND raw_app_meta_data->>'scholario_must_change_password' = 'true';
  IF v_email IS NULL OR v_plan IS NULL OR v_plan->'offeringIds' IS DISTINCT FROM to_jsonb(p_offering_ids) OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 2 AND 100
     OR COALESCE(array_length(p_offering_ids, 1), 0) NOT BETWEEN 1 AND 24 THEN
    RAISE EXCEPTION 'Invalid manual admission';
  END IF;

  SELECT count(*), count(DISTINCT o.class_id), min(o.class_id::text)::uuid,
         array_agg(DISTINCT s.name ORDER BY s.name)
    INTO v_count, v_classes, v_class, v_subjects
  FROM public.class_offerings o
  JOIN public.classes c ON c.id = o.class_id
  JOIN public.subjects s ON s.id = o.subject_id
  WHERE o.id = ANY(p_offering_ids);

  IF v_count <> array_length(p_offering_ids, 1) OR v_classes <> 1 OR v_class::text IS DISTINCT FROM v_plan->>'classId' OR v_subjects IS NULL THEN
    RAISE EXCEPTION 'Choose valid courses from one class';
  END IF;

  SELECT * INTO v_roster FROM public.roster WHERE email = v_email FOR UPDATE;
  IF FOUND THEN
    IF v_roster.role <> 'student' OR COALESCE(v_roster.suspended, false)
       OR COALESCE(v_roster.fee_suspended, false)
       OR (v_roster.profile_id IS NOT NULL AND v_roster.profile_id <> p_student_id) THEN
      RAISE EXCEPTION 'Roster entry is already linked or restricted';
    END IF;
  END IF;

  INSERT INTO public.profiles(id, role, full_name, class_id, subjects, plan_type, onboarding_complete)
  VALUES (p_student_id, 'student', btrim(p_name), v_class, (jsonb_populate_record(NULL::public.profiles, jsonb_build_object('subjects', v_subjects))).subjects, 'custom', false)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, class_id = EXCLUDED.class_id,
    subjects = EXCLUDED.subjects, plan_type = 'custom'
  WHERE profiles.role = 'student';
  IF NOT FOUND THEN RAISE EXCEPTION 'Account has another role'; END IF;

  IF v_roster.id IS NULL THEN
    INSERT INTO public.roster(id, email, full_name, role, class_ids, profile_id)
    VALUES(public.generate_unique_student_id(), v_email, btrim(p_name), 'student', ARRAY[v_class], p_student_id);
  ELSE
    UPDATE public.roster SET profile_id = p_student_id, class_ids = ARRAY[v_class]
    WHERE id = v_roster.id;
  END IF;
  INSERT INTO public.enrollments(student_id, offering_id, total_classes, enrolled_at)
    SELECT p_student_id, o.id, 0, now() FROM public.class_offerings o
    WHERE o.id = ANY(p_offering_ids)
      AND NOT EXISTS (SELECT 1 FROM public.enrollments e WHERE e.student_id = p_student_id AND e.offering_id = o.id);
  -- Never mark a student as paid; preserve any existing status.
  INSERT INTO public.fee_statuses(student_id, status) VALUES (p_student_id, 'unpaid')
    ON CONFLICT (student_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.scholario_assign_manual_student(uuid, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scholario_assign_manual_student(uuid, text, uuid[]) TO service_role;
COMMIT;
