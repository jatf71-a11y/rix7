import { NextRequest, NextResponse } from 'next/server';
import { solicitudPatchSchema, solicitudPostSchema } from '@/lib/api/schemas';
import { validateInput } from '@/lib/api/validate';
import {
  createSolicitud,
  findActivePropuestaByRol,
  getSolicitud,
  listSolicitudes,
  updateSolicitudStatus,
} from '@/lib/data/solicitudesStore';
import {
  autopilotSolicitud,
  isSocioRegistro,
  notifyManualDecision,
} from '@/lib/data/solicitudAutopilot';
import { ensureAltaForSolicitud } from '@/lib/data/socioAltaBridge';
import { notifyQualifiedForApplication } from '@/lib/kyb/onboarding';
import { isKybStatus } from '@/lib/kyb/status';
import {
  isPropuestaStatus,
  isSolicitudKind,
  normalizeSolicitud,
  normalizeSolicitudPatch,
  solicitudOperationLabel,
  solicitudPriceLabel,
  solicitudPropertyTypeLabel,
  type NormalizedSolicitud,
  type PropuestaStatus,
} from '@/lib/data/solicitudes';
import { generateKybToken } from '@/lib/kyb/tokens';
import { verifyRolSII } from '@/lib/data/siiRol';
import {
  buildPropietarioReceivedEmail,
  buildPropietarioStatusEmail,
  propietarioStatusUrl,
} from '@/lib/email/propietarioEmails';
import { solicitudOfferLabel } from '@/lib/data/solicitudEvaluation';
import {
  LICITACION_CUPO,
  LICITACION_PLAZO_DIAS,
  createLicitacionRound,
  propertySummaryFromPayload,
  readLicitacionRound,
  urgencyLabel,
} from '@/lib/data/licitacion';
import { createInvitaciones, listEligiblePartners } from '@/lib/data/licitacionStore';
import { buildInvitacionEmail } from '@/lib/email/licitacionEmails';
import { buildSolicitudReceivedEmail } from '@/lib/email/solicitudApplicantEmail';
import { requireAdmin } from '@/lib/supabase/auth-guard';
import { clientIpFrom, createRateLimiter } from '@/lib/utils/rateLimit';
import { verifyTurnstile } from '@/lib/utils/turnstile';
import { buildSolicitudEmail, notifyOnSolicitud, type NotifiableSolicitud } from '@/lib/email/solicitudEmail';
import { sendEmail } from '@/lib/email/sendEmail';
import { SITE_URL } from '@/lib/site';
import { formatKybDateTime } from '@/lib/kyb/admin';

/**
 * `/api/solicitudes` — el otro extremo del botón «Publicar».
 *
 * POST es **público**: un propietario o una empresa que quiere registrarse no
 * tiene cuenta todavía, y es justamente quien deja sus datos. Se protege con
 * rate limit por IP y validando el cuerpo en dos capas: la forma (Zod) y la
 * semántica de cada camino (`normalizeSolicitud`). La política RLS vuelve a
 * exigir lo mínimo —tipo válido, contacto y consentimiento—.
 *
 * GET es **del equipo**: las solicitudes tienen datos personales y solo se
 * listan con rol admin. El filtro `?kind=` es para las pestañas del panel; un
 * tipo desconocido se rechaza en vez de devolver todo como si nada.
 *
 * PATCH es **del equipo**: el estado (`Recibida`, `En_Evaluacion`,
 * `Pendiente_Informacion`, `Aceptada`, `Calificado`, `Rechazada` — los mismos del
 * alta de empresas) solo lo mueve quien revisa las solicitudes. La RLS de
 * UPDATE exige `is_rix7_admin()`, así que además del guard la base vuelve a
 * negar el cambio a cualquier otra cuenta.
 *
 * La respuesta no finge persistencia: `persisted:false` significa que se guardó
 * solo en memoria (desarrollo sin Supabase) y el panel lo muestra.
 *
 * Además, un registro de corredora, inmobiliaria o agente dispara un aviso por
 * correo a la bandeja del equipo (`SOLICITUDES_EMAIL_TO`) con los datos que se
 * acaban de guardar. Es **después** del alta y nunca la condiciona: si falta el
 * correo o Resend falla, la solicitud sigue guardada y el panel la muestra; el
 * fallo queda en el log. Una solicitud de propietario también avisa al equipo,
 * acusa recibo al propietario con su enlace de estado y, antes de guardarse,
 * valida el ROL contra el SII con la dirección y la comuna (si el SII no se
 * puede consultar, la solicitud sigue y queda el aviso en el log).
 *
 * Un registro de socio, además, se **evalúa y se mueve solo** en la misma
 * corrida (`lib/data/solicitudAutopilot.ts`): el sistema lo deja en `Aceptada` o
 * en `Pendiente_Informacion` y le escribe al solicitante. Si el autómata no
 * puede correr, la solicitud queda en `Recibida` —que es su estado real— y el
 * panel la sigue mostrando para que alguien la mire.
 */

// 30 envíos cada 10 minutos por IP: el tope anterior (12) bloqueaba a varios
// propietarios detrás de la misma red (oficina, edificio, operador móvil).
const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutos

const rateLimiter = createRateLimiter({ max: RATE_LIMIT_MAX, windowMs: RATE_LIMIT_WINDOW_MS });

export async function GET(request: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const kindParam = request.nextUrl.searchParams.get('kind');
  if (kindParam && !isSolicitudKind(kindParam)) {
    return NextResponse.json({ success: false, error: 'Tipo de solicitud inválido.' }, { status: 400 });
  }

  const { solicitudes, source, persistent } = await listSolicitudes(
    kindParam && isSolicitudKind(kindParam) ? kindParam : undefined
  );

  return NextResponse.json(
    { success: true, data: solicitudes, source, persistent },
    // Son datos personales del equipo: ningún caché intermedio debe guardarlos.
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function PATCH(request: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Cuerpo inválido' }, { status: 400 });
  }

  const shape = validateInput(solicitudPatchSchema, body);
  if (!shape.ok) {
    return NextResponse.json({ success: false, error: shape.error }, { status: 400 });
  }

  const patch = normalizeSolicitudPatch(
    body as { id?: unknown; status?: unknown; note?: unknown; assignedTo?: unknown }
  );
  if (!patch.ok) {
    return NextResponse.json({ success: false, error: patch.error }, { status: 400 });
  }

  // Se lee el estado anterior para no volver a mandar el correo de una decisión
  // que ya se había tomado (un doble clic en el selector no es una etapa nueva).
  const previous = await getSolicitud(patch.id);

  if (previous?.kind === 'propuestas') {
    if (patch.status !== undefined && !isPropuestaStatus(patch.status)) {
      return NextResponse.json(
        { success: false, error: 'El estado indicado no es válido para una solicitud de propietario.' },
        { status: 400 }
      );
    }
  } else if (previous) {
    if (patch.note !== undefined || patch.assignedTo !== undefined) {
      return NextResponse.json(
        {
          success: false,
          error: 'Las notas y el responsable solo aplican a solicitudes de propietario.',
        },
        { status: 400 }
      );
    }
    if (patch.status !== undefined && !isKybStatus(patch.status)) {
      return NextResponse.json(
        { success: false, error: 'El estado indicado no es válido para esta solicitud.' },
        { status: 400 }
      );
    }
  } else if (patch.status === undefined) {
    return NextResponse.json(
      { success: false, error: 'No encontramos esa solicitud.' },
      { status: 404 }
    );
  }

  let updated: Awaited<ReturnType<typeof updateSolicitudStatus>>;
  let propietarioToken: string | null = null;
  let propietarioStatus: PropuestaStatus | null = null;
  let invitacionPlan: { partners: Awaited<ReturnType<typeof listEligiblePartners>>; expiresAt: string } | null = null;
  let publicadaAhora = false;

  if (previous?.kind === 'propuestas') {
    const nextPayload = { ...previous.payload };
    const now = new Date().toISOString();

    if (patch.note) {
      const notes = Array.isArray(nextPayload.propuestaNotes)
        ? [...(nextPayload.propuestaNotes as unknown[])]
        : [];
      notes.push({ text: patch.note, author: guard.email ?? 'Equipo Rix7', at: now });
      nextPayload.propuestaNotes = notes;
    }

    if (patch.assignedTo !== undefined) {
      if (patch.assignedTo === null) delete nextPayload.assignedTo;
      else nextPayload.assignedTo = patch.assignedTo;
    }

    const statusChanged = patch.status !== undefined && patch.status !== previous.status;
    if (statusChanged && patch.status && isPropuestaStatus(patch.status)) {
      if (previous.status === 'Adjudicada') {
        return NextResponse.json(
          {
            success: false,
            error: 'La solicitud ya fue adjudicada y no se puede cambiar de estado.',
          },
          { status: 409 }
        );
      }
      // Adjudicar exige una propuesta recibida: se hace con la acción
      // `adjudicar` de `/api/solicitudes/licitacion`, no con el selector.
      if (patch.status === 'Adjudicada') {
        return NextResponse.json(
          {
            success: false,
            error: 'Para adjudicar, elige una propuesta recibida en la tarjeta del propietario.',
          },
          { status: 400 }
        );
      }
      if (patch.status === 'Con_Propuestas') {
        return NextResponse.json(
          {
            success: false,
            error: 'Con propuestas se asigna automáticamente cuando llega la primera propuesta.',
          },
          { status: 400 }
        );
      }

      // Publicar abre la ronda: 3 días de plazo y hasta 5 corredoras activas de
      // la región. Sin corredoras elegibles no se publica (no publicar sin
      // invitaciones). Una solicitud ya publicada no abre una segunda ronda:
      // las invitaciones y propuestas anteriores quedarían mezcladas.
      if (patch.status === 'Publicada' && previous.status !== 'Publicada') {
        if (readLicitacionRound(previous.payload)) {
          return NextResponse.json(
            {
              success: false,
              error:
                'La solicitud ya tiene una ronda de propuestas. Si quieres publicarla de nuevo, crea una solicitud nueva.',
            },
            { status: 409 }
          );
        }
        const region = typeof previous.payload?.region === 'string' ? previous.payload.region : '';
        const eligible = await listEligiblePartners(region);
        if (eligible.length === 0) {
          return NextResponse.json(
            {
              success: false,
              error:
                'No hay corredoras activas que operen en la región de la propiedad. Habilita una corredora antes de publicar.',
            },
            { status: 409 }
          );
        }
        const selected = eligible.slice(0, LICITACION_CUPO);
        const round = createLicitacionRound();
        nextPayload.licitacion = round;
        invitacionPlan = { partners: selected, expiresAt: round.cierraAt };
        publicadaAhora = true;
      }

      propietarioStatus = patch.status;
      const generated = generateKybToken();
      propietarioToken = generated.token;
      nextPayload.propuestaStatusTokenHash = generated.hash;
      nextPayload.propuestaStatusUpdatedAt = now;
      const history = Array.isArray(nextPayload.propuestaStatusHistory)
        ? [...(nextPayload.propuestaStatusHistory as unknown[])]
        : [];
      history.push({ status: patch.status, at: now });
      nextPayload.propuestaStatusHistory = history;
    }

    // La API del panel siempre devolvió la fila actualizada; con una nota o un
    // responsable se guarda el payload junto con el estado actual.
    const nextStatus = isPropuestaStatus(patch.status) ? patch.status : previous.status;
    updated = await updateSolicitudStatus(patch.id, nextStatus, nextPayload);
  } else {
    updated = await updateSolicitudStatus(
      patch.id,
      patch.status as NonNullable<typeof patch.status>
    );
  }

  if (!updated.ok) {
    // Un id que no existe es 404; un fallo de la base es 500. El panel necesita
    // distinguirlos para no mandar a recargar cuando el problema es otro.
    if (!updated.found) {
      return NextResponse.json(
        { success: false, error: updated.error ?? 'No encontramos esa solicitud.' },
        { status: 404 }
      );
    }

    console.error('[solicitudes] no se pudo actualizar el estado:', updated.error);
    return NextResponse.json(
      { success: false, error: 'No se pudo actualizar la solicitud.', persisted: updated.persisted },
      { status: 500 }
    );
  }

  // El selector manual sigue existiendo para las excepciones. Cuando esa
  // decisión deja el registro aprobado o rechazado, el solicitante se entera
  // igual que si la hubiera tomado el autómata.
  if (
    updated.solicitud &&
    updated.solicitud.kind !== 'propuestas' &&
    previous?.status !== updated.solicitud.status &&
    (updated.solicitud.status === 'Aceptada' ||
      updated.solicitud.status === 'Calificado' ||
      updated.solicitud.status === 'Rechazada')
  ) {
    try {
      await notifyManualDecision(updated.solicitud, updated.solicitud.status);
    } catch (error) {
      console.error('[solicitudes] no se pudo avisar la decisión manual:', error);
    }
  }

  // Invitaciones de la ronda recién publicada: se crean después de guardar el
  // estado y avisan a cada corredora. Un fallo de correo no revierte nada.
  if (invitacionPlan && updated.solicitud && updated.solicitud.kind === 'propuestas') {
    const created = await createInvitaciones(
      updated.solicitud.id,
      invitacionPlan.partners,
      invitacionPlan.expiresAt
    );
    if (!created.ok) {
      console.error('[solicitudes] no se pudieron crear las invitaciones:', created.error);
    } else if (publicadaAhora) {
      const payload = updated.solicitud.payload;
      const summary = propertySummaryFromPayload(payload);
      const location = [payload.commune, payload.region].filter(Boolean).join(', ');
      const price = solicitudPriceLabel(payload.expected_price);
      const urgency = urgencyLabel(payload.urgency) || null;
      for (const invitacion of created.invitaciones) {
        if (!invitacion.partnerEmail) continue;
        try {
          const email = buildInvitacionEmail({
            partnerName: invitacion.partnerName,
            propertySummary: summary,
            location,
            priceLabel: price,
            urgency,
            plazoDias: LICITACION_PLAZO_DIAS,
            cierraLabel: formatKybDateTime(invitacion.expiresAt),
            panelUrl: `${SITE_URL}/socio/oportunidades`,
            siteUrl: SITE_URL,
          });
          await sendEmail({
            to: invitacion.partnerEmail,
            ...email,
            template: 'licitacion_invitacion',
          });
        } catch (error) {
          console.error('[solicitudes] no se pudo avisar a la corredora invitada:', error);
        }
      }
    }
  }

  // Aviso al propietario cuando su lead cambia de etapa. Lleva un enlace nuevo
  // (el anterior dejó de servir al reemplazar el hash) y no condiciona la
  // respuesta: el cambio ya está guardado.
  if (typeof updated.solicitud?.kind === 'string' && updated.solicitud.kind === 'propuestas') {
    if (propietarioStatus && propietarioToken) {
      try {
        const email = buildPropietarioStatusEmail({
          name: updated.solicitud.name,
          status: propietarioStatus,
          reference: updated.solicitud.id,
          statusUrl: propietarioStatusUrl(SITE_URL, propietarioToken),
          siteUrl: SITE_URL,
        });
        const result = await sendEmail({
          to: updated.solicitud.email,
          ...email,
          template: 'propietario_status',
        });
        if (!result.sent && !result.skipped) {
          console.warn('[solicitudes] aviso de etapa al propietario no enviado:', result.error);
        }
      } catch (error) {
        console.error('[solicitudes] error al avisar al propietario:', error);
      }
    }
  }

  // Aprobado a mano, el registro sigue el mismo camino que si lo hubiera
  // aprobado el autómata: nace su alta y desde ahí tiene propuesta, plan y
  // panel. Si falla, la aprobación ya está guardada y se devuelve la
  // advertencia; el panel puede reintentar con «Re-evaluar».
  let alta: { id: string; created: boolean } | undefined;
  let altaWarning: string | undefined;
  if (
    updated.solicitud &&
    isSocioRegistro(updated.solicitud.kind) &&
    (updated.solicitud.status === 'Aceptada' || updated.solicitud.status === 'Calificado')
  ) {
    const promoted = await ensureAltaForSolicitud(updated.solicitud);
    if (promoted.ok && promoted.application) {
      alta = { id: promoted.application.id, created: !!promoted.created };
      // Calificado: el socio recibe su perfil y las condiciones de la
      // suscripción igual que si hubiera llegado por el formulario de empresas.
      if (promoted.created) {
        try {
          await notifyQualifiedForApplication(promoted.application);
        } catch (error) {
          console.error('[solicitudes] no se pudo enviar el correo de calificación:', error);
        }
      }
    } else {
      altaWarning = promoted.error ?? 'No se pudo crear el alta del registro.';
      console.error('[solicitudes] no se pudo crear el alta:', altaWarning);
    }
  }

  return NextResponse.json(
    {
      success: true,
      solicitud: updated.solicitud ?? null,
      persisted: updated.persisted,
      ...(alta ? { alta } : {}),
      ...(altaWarning ? { warning: altaWarning } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  if (rateLimiter.isLimited(clientIpFrom(request.headers))) {
    return NextResponse.json(
      {
        success: false,
        error:
          'Demasiadas solicitudes desde tu conexión. Intenta de nuevo en unos minutos o escríbenos.',
      },
      { status: 429, headers: { 'Retry-After': '600' } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Cuerpo inválido' }, { status: 400 });
  }

  const human = await verifyTurnstile({
    token: (body as { turnstileToken?: unknown }).turnstileToken,
    ip: clientIpFrom(request.headers),
  });
  if (!human.ok) {
    return NextResponse.json({ success: false, error: human.error }, { status: 400 });
  }

  // Primero la forma: objeto con los campos que el formulario puede mandar.
  const shape = validateInput(solicitudPostSchema, body);
  if (!shape.ok) {
    return NextResponse.json({ success: false, error: shape.error }, { status: 400 });
  }

  // Después la semántica: qué exige cada camino y con qué límites.
  const validation = normalizeSolicitud(body as Record<string, unknown>);
  if (!validation.ok) {
    return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
  }

  const solicitud = validation.solicitud;
  let propietarioToken: string | null = null;

  if (solicitud.kind === 'propuestas') {
    // Un mismo ROL no puede tener dos pedidos activos: el propietario no sabe
    // si el primero llegó y el equipo termina llamando dos veces por lo mismo.
    try {
      const existing = await findActivePropuestaByRol(String(solicitud.payload.rol ?? ''));
      if (existing) {
        return NextResponse.json(
          {
            success: false,
            duplicate: true,
            error:
              'Ya recibimos una solicitud para este ROL. Revisa tu correo o escríbenos si necesitas cambiarla.',
          },
          { status: 409 }
        );
      }
    } catch (error) {
      console.warn('[solicitudes] no se pudo comprobar duplicado:', error);
    }

    // El ROL se contrasta con el SII usando la dirección y la comuna. Si el SII
    // responde y el ROL no corresponde a esa dirección, se rechaza antes de
    // guardar; si el SII no se puede consultar, la solicitud sigue (no se pierde
    // un lead por una falla de un servicio externo) y queda el aviso en el log.
    try {
      const rolCheck = await verifyRolSII({
        rol: String(solicitud.payload.rol ?? ''),
        address: String(solicitud.payload.address ?? ''),
        comuna: String(solicitud.payload.commune ?? ''),
      });
      if (rolCheck.status === 'mismatch') {
        return NextResponse.json(
          { success: false, error: rolCheck.error, code: 'rol_sii_mismatch' },
          { status: 400 }
        );
      }
      if (rolCheck.status === 'unverified') {
        console.warn('[solicitudes] ROL no verificado en el SII:', rolCheck.error);
      }
    } catch (error) {
      console.warn('[solicitudes] no se pudo validar el ROL en el SII:', error);
    }

    // Token de seguimiento: en la base queda solo su hash; el valor en claro
    // viaja en los correos y abre la página pública de estado.
    const generated = generateKybToken();
    propietarioToken = generated.token;
    solicitud.payload = {
      ...solicitud.payload,
      propuestaStatusTokenHash: generated.hash,
    };
  }

  const stored = await createSolicitud(solicitud);

  if (!stored.ok) {
    console.error('[solicitudes] no se pudo guardar:', stored.error);
    return NextResponse.json(
      {
        success: false,
        error: 'No se pudo guardar la solicitud. Intenta de nuevo o escríbenos.',
        persisted: stored.persisted,
      },
      { status: 500 }
    );
  }

  if (notifyOnSolicitud(validation.solicitud)) {
    await notifyTeam(validation.solicitud, stored.id ?? null);
  }

  // El primer paso del flujo, contado al solicitante: el registro quedó
  // recibido. La evaluación avisa por su cuenta al entrar en `En_Evaluacion`
  // (`buildSolicitudEvaluatingEmail`), así que acá no se adelanta ese paso. No
  // condiciona nada: la solicitud ya está guardada.
  if (isSocioRegistro(solicitud.kind)) {
    await notifyApplicantReceived(solicitud);
  } else if (solicitud.kind === 'propuestas') {
    await notifyPropietarioReceived(solicitud, stored.id ?? null, propietarioToken);
  }

  // Registro de socio: se evalúa y avanza (o pide datos) sin esperar a una
  // persona. Nunca hace fallar el alta: la solicitud ya está guardada y lo peor
  // que puede pasar es que quede en `Recibida` para que el equipo la mire.
  let autopilot: {
    status?: string;
    decision?: string;
    questions?: unknown;
    duplicate?: unknown;
  } | null = null;
  if (isSocioRegistro(solicitud.kind) && typeof stored.id === 'string') {
    try {
      const saved = await getSolicitud(stored.id);
      if (saved) {
        const result = await autopilotSolicitud(saved);
        if (result.ok) {
          autopilot = {
            status: result.status,
            decision: result.evaluation?.decision,
            questions: result.questions ?? [],
            // Ya había un registro con el mismo RUT o correo: se informa en la
            // respuesta para que la pantalla lo diga, sin bloquear el registro.
            duplicate: result.evaluation?.duplicate ?? null,
          };
        } else {
          console.warn('[solicitudes] el autómata no pudo evaluar:', result.error);
        }
      }
    } catch (error) {
      console.error('[solicitudes] error del autómata:', error);
    }
  }

  return NextResponse.json(
    {
      success: true,
      id: stored.id ?? null,
      persisted: stored.persisted,
      ...(autopilot ? { autopilot } : {}),
    },
    { status: 201 }
  );
}

/**
 * Acusa recibo al solicitante: el paso **Recibida**, sin adelantar el resto.
 *
 * No lanza: es un aviso, no parte del alta. Si falla, queda en el log y la
 * solicitud sigue su curso; lo que no puede pasar es que un problema de correo
 * haga que la persona crea que su registro no entró.
 */
async function notifyApplicantReceived(solicitud: NormalizedSolicitud): Promise<void> {
  try {
    const email = buildSolicitudReceivedEmail({
      name: solicitud.name,
      offerLabel: solicitudOfferLabel(solicitud.kind),
      siteUrl: SITE_URL,
    });
    const result = await sendEmail({ to: solicitud.email, ...email });

    if (!result.sent && !result.skipped) {
      console.warn('[solicitudes] acuse de recibo no enviado:', result.error);
    }
  } catch (error) {
    console.error('[solicitudes] error al acusar recibo:', error);
  }
}

/**
 * Acuse de recibo al propietario, con la referencia y el enlace de estado.
 *
 * No lanza: la solicitud ya está guardada. Si el correo falla, queda en el log
 * y la persona igual vio la referencia en pantalla.
 */
async function notifyPropietarioReceived(
  solicitud: NormalizedSolicitud,
  id: string | null,
  token: string | null
): Promise<void> {
  try {
    const { payload } = solicitud;
    const operation =
      solicitudOperationLabel(payload.operation) === 'Arriendo' ? 'arriendo' : 'venta';
    const propertySummary = `${solicitudPropertyTypeLabel(payload.property_type)} en ${operation} en ${String(
      payload.commune ?? ''
    )}`.trim();
    const email = buildPropietarioReceivedEmail({
      name: solicitud.name,
      propertySummary,
      reference: id,
      statusUrl: token
        ? propietarioStatusUrl(SITE_URL, token)
        : `${SITE_URL}/publicar/propietario`,
      siteUrl: SITE_URL,
    });
    const result = await sendEmail({
      to: solicitud.email,
      ...email,
      template: 'propietario_received',
    });

    if (!result.sent && !result.skipped) {
      console.warn('[solicitudes] acuse al propietario no enviado:', result.error);
    }
  } catch (error) {
    console.error('[solicitudes] error al acusar recibo al propietario:', error);
  }
}

/**
 * Avisa al equipo de una solicitud ya guardada.
 *
 * No lanza: la solicitud es lo importante y ya está en la base, así que un
 * problema con el correo se anota y se sigue. Sin destinatario configurado se
 * dice en el log en vez de inventar un envío, igual que el resto del correo del
 * sitio.
 */
async function notifyTeam(solicitud: NotifiableSolicitud, id: string | null): Promise<void> {
  const to = process.env.SOLICITUDES_EMAIL_TO?.trim();
  if (!to) {
    console.info('[solicitudes] aviso sin enviar: falta SOLICITUDES_EMAIL_TO.');
    return;
  }

  try {
    const email = buildSolicitudEmail({ solicitud, id, siteUrl: SITE_URL });
    const result = await sendEmail({ to, ...email });

    if (result.sent) {
      console.info('[solicitudes] aviso enviado:', solicitud.kind, id ?? 'sin folio');
    } else {
      console.warn(
        '[solicitudes] aviso no enviado:',
        result.skipped ? 'falta RESEND_API_KEY' : result.error
      );
    }
  } catch (error) {
    console.error('[solicitudes] error al avisar por correo:', error);
  }
}
