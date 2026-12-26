-- Keep administrative payment records and balances out of student-controlled writes.
-- This trigger complements (does not replace) existing row-level security.
BEGIN;
CREATE OR REPLACE FUNCTION public.scholario_guard_student_fee_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Internal trusted provisioning and servicing can continue; authenticated
  -- admins retain the existing administrator policy and audited payment flow.
  IF current_user IN ('postgres', 'service_role', 'supabase_admin')
     OR (current_user = 'authenticated' AND public.is_admin()) THEN
    RETURN NEW;
  END IF;

  IF current_user <> 'authenticated' OR auth.uid() IS NULL
     OR NEW.student_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only an authenticated account may submit its own fee proof.' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Existing onboarding uses an insert-on-conflict-do-nothing for the
    -- standard unpaid row; initial proof submission may legitimately insert
    -- a pending row if setup has not created one yet.
    IF NEW.status NOT IN ('unpaid', 'pending')
       OR NEW.scholarship_status IS DISTINCT FROM 'none'
       OR NEW.scholarship_discount_percentage IS DISTINCT FROM 0::numeric
       OR NEW.scholarship_application_id IS NOT NULL
       OR NEW.base_fee IS DISTINCT FROM 3000::numeric
       OR NEW.discount_percent IS DISTINCT FROM 0::numeric
       OR NEW.discount_status IS DISTINCT FROM 'none'
       OR NEW.payable_amount IS DISTINCT FROM 3000::numeric
       OR NEW.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Fee amounts, discounts and scholarship status are managed by administration.' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'unpaid' AND
       (NEW.proof_url IS NOT NULL OR NEW.proof_filename IS NOT NULL OR NEW.proof_file_type IS NOT NULL OR NEW.proof_uploaded_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Proof must be submitted for verification.' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF OLD.student_id IS DISTINCT FROM auth.uid()
       OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.student_id IS DISTINCT FROM OLD.student_id
       OR NEW.scholarship_status IS DISTINCT FROM OLD.scholarship_status
       OR NEW.scholarship_discount_percentage IS DISTINCT FROM OLD.scholarship_discount_percentage
       OR NEW.scholarship_application_id IS DISTINCT FROM OLD.scholarship_application_id
       OR NEW.base_fee IS DISTINCT FROM OLD.base_fee
       OR NEW.discount_percent IS DISTINCT FROM OLD.discount_percent
       OR NEW.discount_status IS DISTINCT FROM OLD.discount_status
       OR NEW.payable_amount IS DISTINCT FROM OLD.payable_amount THEN
      RAISE EXCEPTION 'Fee amounts, discounts and scholarship status are managed by administration.' USING ERRCODE = '42501';
    END IF;
    IF OLD.status IS DISTINCT FROM 'unpaid' OR NEW.status IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'Payment already submitted or verified. Refresh for current status.' USING ERRCODE = '42501';
    END IF;
    IF NEW.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Only administration may record a rejection.' USING ERRCODE = '42501';
    END IF;
    IF (OLD.proof_url IS NOT NULL OR OLD.rejection_reason IS NOT NULL)
       AND (NEW.proof_url IS NULL OR NEW.proof_url IS NOT DISTINCT FROM OLD.proof_url) THEN
      RAISE EXCEPTION 'A fresh receipt is required to replace rejected or previous proof.' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- For admitted student transitions, use server time, not a supplied date.
  NEW.updated_at := statement_timestamp();
  IF NEW.proof_url IS NOT NULL THEN
    IF btrim(NEW.proof_url) = '' THEN
      RAISE EXCEPTION 'Receipt reference cannot be empty.' USING ERRCODE = '23514';
    END IF;
    NEW.proof_uploaded_at := statement_timestamp();
  ELSIF NEW.proof_filename IS NOT NULL OR NEW.proof_file_type IS NOT NULL OR NEW.proof_uploaded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Receipt metadata requires a receipt reference.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.scholario_guard_student_fee_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS scholario_guard_student_fee_write ON public.fee_statuses;
CREATE TRIGGER scholario_guard_student_fee_write
BEFORE INSERT OR UPDATE ON public.fee_statuses
FOR EACH ROW EXECUTE FUNCTION public.scholario_guard_student_fee_write();
COMMIT;
