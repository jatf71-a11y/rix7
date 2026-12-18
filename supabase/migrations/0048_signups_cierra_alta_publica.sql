-- ════════════════════════════════════════════════════════════════════════════
-- 0048 · Cierra el alta pública directa de registros (public.signups)
-- ════════════════════════════════════════════════════════════════════════════
-- El registro de visitantes escribe por `/api/registro`, donde corren el
-- límite de intentos, la verificación anti-bot, la validación del cuerpo y la
-- versión de los textos de autorización. Hasta ahora la tabla también permitía
-- que el rol anónimo insertara directo con la clave pública, saltándose todo
-- eso y eligiendo cualquier `consent_version`.
--
-- La API pasa a escribir con la clave de servicio (solo servidor) y se retira
-- el permiso de inserción directa para `anon` y `authenticated`. La lectura y
-- el borrado del equipo siguen igual: los controla RLS con `is_rix7_admin()`.
--
-- Idempotente: la política se borra con IF EXISTS y REVOKE se puede repetir.

DROP POLICY IF EXISTS "Alta publica de registros" ON public.signups;

REVOKE INSERT ON public.signups FROM anon, authenticated;
