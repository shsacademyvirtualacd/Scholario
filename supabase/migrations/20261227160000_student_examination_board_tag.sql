-- Additive nullable metadata only; no existing records or curriculum IDs changed.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS examination_board text;
CREATE OR REPLACE FUNCTION public.validate_student_examination_board()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE valid boolean; class_grade text;
BEGIN
  IF NEW.examination_board IS NULL THEN RETURN NEW; END IF;
  valid := COALESCE(NEW.role = 'student' AND (
    (new.board_id = 'punjab' AND new.examination_board IN ('bise-bahawalpur', 'bise-dera-ghazi-khan', 'bise-faisalabad', 'bise-gujranwala', 'bise-lahore', 'bise-multan', 'bise-rawalpindi', 'bise-sahiwal', 'bise-sargodha'))
    OR (new.board_id = 'kpk' AND new.examination_board IN ('bise-peshawar', 'bise-abbottabad', 'bise-bannu', 'bise-dera-ismail-khan', 'bise-kohat', 'bise-malakand', 'bise-mardan', 'bise-swat'))
    OR (new.board_id = 'sindh' AND new.examination_board IN ('bise-hyderabad', 'bise-sukkur', 'bise-larkana', 'bise-mirpurkhas', 'bise-shaheed-benazirabad', 'bse-karachi', 'bie-karachi'))
    OR (new.board_id = 'balochistan' AND new.examination_board = 'bbise-quetta')
  ), false);
  IF valid AND NEW.examination_board IN ('bse-karachi','bie-karachi') AND NEW.class_id IS NOT NULL THEN
    SELECT grade::text INTO class_grade FROM public.classes WHERE id = NEW.class_id;
    IF NEW.examination_board = 'bse-karachi' THEN
      valid := COALESCE(class_grade ~ '(^|[^0-9])(9|10)([^0-9]|$)',false);
    ELSE
      valid := COALESCE(class_grade ~ '(^|[^0-9])(11|12)([^0-9]|$)',false);
    END IF;
  END IF;
  IF NOT valid THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.examination_board IS NOT DISTINCT FROM OLD.examination_board AND
         (NEW.board_id IS DISTINCT FROM OLD.board_id OR NEW.class_id IS DISTINCT FROM OLD.class_id OR NEW.role IS DISTINCT FROM OLD.role) THEN
        NEW.examination_board := NULL;
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Examination board must match the student curriculum and grade' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_student_examination_board() FROM PUBLIC;
DROP TRIGGER IF EXISTS student_examination_board_guard ON public.profiles;
CREATE TRIGGER student_examination_board_guard
BEFORE INSERT OR UPDATE OF examination_board, board_id, class_id, role ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.validate_student_examination_board();
