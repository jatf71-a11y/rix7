-- ════════════════════════════════════════════════════════════════════════════
-- 0046 · Estados propios del propietario y seguimiento de su solicitud
-- ════════════════════════════════════════════════════════════════════════════
-- La tabla `solicitudes` comparte el CHECK de `status` entre socios y
-- propietarios. Los socios usan los estados del alta KYB
-- (`Recibida` … `Operando`, `Rechazada`), pero el pedido de propuestas de un
-- propietario no es un alta: se revisa, se publica, recibe propuestas y se
-- adjudica o se cierra.
--
-- Se agregan esos estados al mismo CHECK. Los de socios quedan intactos y no se
-- toca ninguna fila existente: las solicitudes de propietario que ya estaban en
-- `Recibida` siguen siendo válidas.
--
-- No se crea ninguna tabla: el token de seguimiento (hash), las notas internas
-- y el responsable viven en `payload` (JSONB), igual que la evaluación de los
-- registros. La migración es idempotente: suelta el CHECK y lo recrea.

ALTER TABLE public.solicitudes
    DROP CONSTRAINT IF EXISTS solicitudes_status_check;

ALTER TABLE public.solicitudes
    ADD CONSTRAINT solicitudes_status_check
    CHECK (status = ANY (ARRAY[
        -- Estados del alta de socios (KYB).
        'Recibida', 'En_Evaluacion', 'Pendiente_Informacion', 'Aceptada',
        'Calificado', 'Propuesta_Comercial', 'Alta', 'Operando', 'Rechazada',
        -- Estados del pedido de propuestas de un propietario.
        'En_Revision', 'Publicada', 'Con_Propuestas', 'Adjudicada', 'Cerrada'
    ]));
