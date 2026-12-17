-- ════════════════════════════════════════════════════════════════════════════
-- 0047 · Licitación: invitaciones a corredoras y propuestas recibidas
-- ════════════════════════════════════════════════════════════════════════════
-- El pedido de un propietario (`solicitudes.kind = 'propuestas'`) se publica a
-- corredoras activas de su región durante una ronda con plazo y cupo. La ronda
-- vive en `solicitudes.payload.licitacion` (publicadaAt, cierraAt, cupo).
--
-- Dos tablas nuevas:
--
-- - `solicitud_invitaciones`: qué corredora fue invitada a qué solicitud y en
--   qué quedó. Única por (solicitud, corredora): invitar dos veces no duplica.
-- - `solicitud_propuestas`: la oferta de una corredora invitada (comisión,
--   plazo estimado, precio sugerido, plan de trabajo y nota). Única por
--   (solicitud, corredora): mientras la ronda está abierta se puede editar.
--
-- RLS cerrada sin políticas, como el resto del flujo: el socio entra por
-- `/api/partner/oportunidades` y el equipo por las rutas de administración; las
-- dos usan `service_role` en el servidor. Los GRANT quedan por coherencia con
-- las otras tablas.
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.solicitud_invitaciones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    solicitud_id UUID NOT NULL REFERENCES public.solicitudes(id) ON DELETE CASCADE,
    partner_id TEXT NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,

    -- invitada → propuesta (respondió) → adjudicada o no_adjudicada.
    status TEXT NOT NULL DEFAULT 'invitada'
        CHECK (status IN ('invitada', 'propuesta', 'adjudicada', 'no_adjudicada')),

    invited_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    -- Fin de la ronda para esta invitación: después de esta fecha no se reciben propuestas.
    expires_at TIMESTAMPTZ NOT NULL,
    responded_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS solicitud_invitaciones_solicitud_partner_idx
    ON public.solicitud_invitaciones (solicitud_id, partner_id);
CREATE INDEX IF NOT EXISTS solicitud_invitaciones_partner_idx
    ON public.solicitud_invitaciones (partner_id, invited_at DESC);

CREATE TABLE IF NOT EXISTS public.solicitud_propuestas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    solicitud_id UUID NOT NULL REFERENCES public.solicitudes(id) ON DELETE CASCADE,
    partner_id TEXT NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,

    -- Comisión de corretaje ofrecida, en porcentaje del precio (0 a 30).
    commission_pct NUMERIC(5, 2) NOT NULL CHECK (commission_pct >= 0 AND commission_pct <= 30),
    -- Plazo estimado para vender o arrendar, en días.
    estimated_days INTEGER NOT NULL CHECK (estimated_days BETWEEN 1 AND 730),
    -- Precio sugerido por la corredora, en CLP; NULL si no lo informó.
    suggested_price NUMERIC(14, 0),
    work_plan TEXT NOT NULL,
    note TEXT,

    status TEXT NOT NULL DEFAULT 'recibida'
        CHECK (status IN ('recibida', 'adjudicada', 'no_adjudicada')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS solicitud_propuestas_solicitud_partner_idx
    ON public.solicitud_propuestas (solicitud_id, partner_id);
CREATE INDEX IF NOT EXISTS solicitud_propuestas_solicitud_idx
    ON public.solicitud_propuestas (solicitud_id, created_at ASC);

ALTER TABLE public.solicitud_invitaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.solicitud_propuestas ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.solicitud_invitaciones TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.solicitud_invitaciones TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.solicitud_invitaciones TO service_role;

GRANT SELECT ON public.solicitud_propuestas TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.solicitud_propuestas TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.solicitud_propuestas TO service_role;

COMMENT ON TABLE public.solicitud_invitaciones IS
    'Corredoras invitadas a cada pedido de propuestas de un propietario y el estado de su participación.';
COMMENT ON TABLE public.solicitud_propuestas IS
    'Propuestas de corredoras invitadas: comisión, plazo estimado, precio sugerido y plan de trabajo.';
