-- The production profiles table has no email, status, or updated_at columns.
-- Keep the existing default student role; only the supported fields are written.
BEGIN;
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  INSERT INTO public.profiles (id, full_name, role, onboarding_complete)
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(btrim(NEW.raw_user_meta_data->>'full_name'), ''),
      NULLIF(split_part(NEW.email, '@', 1), ''),
      'Student'
    ),
    'student',
    false
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$function$;
COMMIT;
