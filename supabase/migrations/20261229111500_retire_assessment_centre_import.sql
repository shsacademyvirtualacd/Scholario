-- Stop previous clients from creating new timetable batches. Preserve all
-- existing papers, submission history and access rules for older records.
REVOKE EXECUTE ON FUNCTION public.fbise_import_batch(jsonb, jsonb)
FROM PUBLIC, anon, authenticated;
