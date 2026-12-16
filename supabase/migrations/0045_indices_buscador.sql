-- ════════════════════════════════════════════════════════════════════════════
-- 0045 · Índices para el buscador paginado y el orden de la portada
-- ════════════════════════════════════════════════════════════════════════════
-- El catálogo nacional dejó 4.186 filas en `public.properties`. El RPC
-- `search_properties_catalog` filtra por operación y comuna y ordena por
-- `created_at DESC`; sin índices esas consultas recorren la tabla entera.
-- Se agregan índices aditivos (IF NOT EXISTS): no cambian datos ni reglas.
CREATE INDEX IF NOT EXISTS idx_properties_created_at
    ON public.properties (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_properties_status_created_at
    ON public.properties (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_properties_city_lower
    ON public.properties (lower(city));
