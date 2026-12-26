-- Journal each contact request and reserve its hourly rate-limit slot before sending.
-- This adds fields only: existing contact history is left unchanged.
ALTER TABLE public.contact_messages ADD COLUMN IF NOT EXISTS delivery_state text;
ALTER TABLE public.contact_messages ADD COLUMN IF NOT EXISTS delivery_id text;
CREATE INDEX IF NOT EXISTS idx_contact_messages_email_time ON public.contact_messages(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_messages_ip_time ON public.contact_messages(ip_address, created_at DESC);

CREATE OR REPLACE FUNCTION public.reserve_contact_message(
  p_id uuid, p_name text, p_email text, p_phone text, p_role text, p_message text, p_ip text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  message_row public.contact_messages%ROWTYPE;
BEGIN
  IF p_id IS NULL OR p_name IS NULL OR p_email IS NULL OR p_message IS NULL
    OR length(p_name) NOT BETWEEN 1 AND 100 OR length(p_email) NOT BETWEEN 3 AND 254
    OR length(p_message) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid contact request';
  END IF;
  -- Both locks are transaction-scoped, covering count and insert. The same
  -- namespaced email lock is always acquired before the known IP lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('scholario-contact-email:' || p_email, 0));
  IF p_ip IS NOT NULL AND p_ip <> 'unknown-ip' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('scholario-contact-ip:' || p_ip, 0));
  END IF;
  SELECT * INTO message_row FROM public.contact_messages WHERE id = p_id;
  IF FOUND THEN
    IF message_row.email IS DISTINCT FROM p_email OR message_row.name IS DISTINCT FROM p_name
      OR message_row.phone IS DISTINCT FROM p_phone OR message_row.role IS DISTINCT FROM p_role
      OR message_row.message IS DISTINCT FROM p_message THEN
      RETURN jsonb_build_object('state','conflict');
    END IF;
    -- The journal entry already exists, so a retry must never send again.
    RETURN jsonb_build_object('state','duplicate','delivery_state',message_row.delivery_state,'delivery_id',message_row.delivery_id);
  END IF;
  IF (SELECT count(*) FROM public.contact_messages WHERE email=p_email AND created_at >= now()-interval '1 hour') >= 3
    THEN RETURN jsonb_build_object('state','rate_limit'); END IF;
  IF p_ip IS NOT NULL AND p_ip <> 'unknown-ip'
    AND (SELECT count(*) FROM public.contact_messages WHERE ip_address=p_ip AND created_at >= now()-interval '1 hour') >= 3
    THEN RETURN jsonb_build_object('state','rate_limit'); END IF;
  INSERT INTO public.contact_messages(id,name,email,phone,role,message,ip_address,status,delivery_state)
    VALUES(p_id,p_name,p_email,p_phone,p_role,p_message,p_ip,'new','pending');
  RETURN jsonb_build_object('state','reserved');
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_contact_message(uuid,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_contact_message(uuid,text,text,text,text,text,text) TO service_role;
