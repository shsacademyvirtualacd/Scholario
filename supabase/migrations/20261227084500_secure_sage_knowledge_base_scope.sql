-- Match the observed live schema; no content insertion, deletion, or re-embedding.
-- Refuse to apply blindly if the previously empty knowledge base has changed.
DO $$
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname='public' AND tablename='knowledge_base'
      AND policyname='Allow read access to knowledge_base' AND cmd='SELECT'
      AND permissive='PERMISSIVE' AND qual='true'
  ) THEN RAISE EXCEPTION 'Knowledge base policy changed; review before applying'; END IF;
  IF EXISTS(SELECT 1 FROM public.knowledge_base LIMIT 1)
  THEN RAISE EXCEPTION 'Knowledge base no longer empty; review existing source scope first'; END IF;
END $$;

DROP POLICY "Allow read access to knowledge_base" ON public.knowledge_base;
-- Existing admin/service management policy is retained. Regular users may
-- access only an indexed note they can actually read under existing note RLS.
-- All other sources remain admin-only until explicitly classified.
CREATE POLICY "knowledge_base: read accessible note only"
ON public.knowledge_base FOR SELECT TO authenticated
USING (
  source='note_vault' AND source_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM public.notes n WHERE n.id::text=knowledge_base.source_id)
);
REVOKE ALL ON TABLE public.knowledge_base FROM anon;
REVOKE SELECT ON TABLE public.knowledge_base FROM PUBLIC;
GRANT SELECT ON TABLE public.knowledge_base TO authenticated;
-- Preserve the exact existing RPC signature and vector search implementation.
-- Invoker calls now execute under the caller's own scope instead of bypassing RLS.
ALTER FUNCTION public.match_knowledge_base(public.vector,double precision,integer) SECURITY INVOKER;
ALTER FUNCTION public.match_knowledge_base(public.vector,double precision,integer)
SET search_path TO pg_catalog,public;
REVOKE EXECUTE ON FUNCTION public.match_knowledge_base(public.vector,double precision,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.match_knowledge_base(public.vector,double precision,integer) TO authenticated,service_role;
-- Prevent duplicate source chunks atomically; default omitted index to zero.
CREATE UNIQUE INDEX knowledge_base_note_source_chunk_uq
ON public.knowledge_base(source,source_id,(COALESCE(metadata->>'chunk_index','0')))
WHERE source='note_vault' AND source_id IS NOT NULL;
