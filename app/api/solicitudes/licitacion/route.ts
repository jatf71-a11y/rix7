import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/supabase/auth-guard';
import { getSolicitud } from '@/lib/data/solicitudesStore';
import {
  SOLICITUD_ID_MAX_LENGTH,
  solicitudPriceLabel,
  type Solicitud,
} from '@/lib/data/solicitudes';
import {
  addInvitacion,
  adjudicarPropuesta,
  listEligiblePartners,
  listInvitaciones,
  listPropuestas,
  removeInvitacion,
} from '@/lib/data/licitacionStore';
import {
  isRondaAbierta,
  propertySummaryFromPayload,
  readLicitacionRound,
  urgencyLabel,
} from '@/lib/data/licitacion';
import { generateKybToken } from '@/lib/kyb/tokens';
import { sendEmail } from '@/lib/email/sendEmail';
import {
  buildAdjudicacionGanadoraEmail,
  buildInvitacionEmail,
} from '@/lib/email/licitacionEmails';
import { buildPropietarioStatusEmail, propietarioStatusUrl } from '@/lib/email/propietarioEmails';
import { SITE_URL } from '@/lib/site';
import { formatKybDateTime } from '@/lib/kyb/admin';

/**
 * `/api/solicitudes/licitacion` — invitaciones y adjudicación desde el panel.
 *
 * GET: invitaciones, propuestas recibidas y corredoras disponibles para la
 * región de una solicitud de propietario.
 * PATCH: invitar o quitar una corredora de la ronda y adjudicar una propuesta.
 *
 * Solo equipo (`requireAdmin`). La publicación (pasar a `Publicada`) crea la
 * ronda y las invitaciones automáticas en `PATCH /api/solicitudes`.
 */

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

function idLike(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > SOLICITUD_ID_MAX_LENGTH) return '';
  return /^[A-Za-z0-9._-]+$/.test(trimmed) ? trimmed : '';
}

function locationOf(solicitud: Solicitud): string {
  return [solicitud.payload.commune, solicitud.payload.region].filter(Boolean).join(', ');
}

async function limpiarRespuesta(solicitud: Solicitud) {
  const [invitaciones, propuestas, disponibles] = await Promise.all([
    listInvitaciones(solicitud.id),
    listPropuestas(solicitud.id),
    typeof solicitud.payload.region === 'string'
      ? listEligiblePartners(solicitud.payload.region)
      : Promise.resolve([]),
  ]);
  return {
    success: true,
    round: readLicitacionRound(solicitud.payload),
    invitaciones,
    propuestas,
    disponibles,
  };
}

export async function GET(request: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const solicitudId = idLike(request.nextUrl.searchParams.get('solicitudId'));
  if (!solicitudId) {
    return NextResponse.json({ success: false, error: 'Falta la solicitud.' }, { status: 400 });
  }
  const solicitud = await getSolicitud(solicitudId);
  if (!solicitud || solicitud.kind !== 'propuestas') {
    return NextResponse.json({ success: false, error: 'No encontramos esa solicitud.' }, { status: 404 });
  }
  return NextResponse.json(await limpiarRespuesta(solicitud), NO_STORE);
}

export async function PATCH(request: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, error: 'Cuerpo inválido' }, { status: 400 });
  }

  const solicitudId = idLike(body.solicitudId);
  if (!solicitudId) {
    return NextResponse.json({ success: false, error: 'Falta la solicitud.' }, { status: 400 });
  }
  const action = typeof body.action === 'string' ? body.action : '';
  const solicitud = await getSolicitud(solicitudId);
  if (!solicitud || solicitud.kind !== 'propuestas') {
    return NextResponse.json({ success: false, error: 'No encontramos esa solicitud.' }, { status: 404 });
  }

  if (action === 'adjudicar') {
    const propuestaId = idLike(body.propuestaId);
    if (!propuestaId) {
      return NextResponse.json({ success: false, error: 'Falta la propuesta a adjudicar.' }, { status: 400 });
    }
    const generated = generateKybToken();
    const result = await adjudicarPropuesta({
      solicitudId,
      propuestaId,
      decidedBy: guard.email ?? 'Equipo Rix7',
      tokenHash: generated.hash,
    });
    if (!result.ok || !result.solicitud || !result.propuesta) {
      return NextResponse.json(
        { success: false, error: result.error ?? 'No se pudo adjudicar.' },
        { status: result.status ?? 500 }
      );
    }

    const updated = result.solicitud;
    const summary = propertySummaryFromPayload(updated.payload);
    const reference = updated.id;

    if (result.ganadora?.email) {
      try {
        const email = buildAdjudicacionGanadoraEmail({
          partnerName: result.ganadora.name,
          ownerName: updated.name,
          ownerEmail: updated.email,
          ownerPhone: updated.phone,
          propertySummary: summary,
          reference,
          siteUrl: SITE_URL,
        });
        await sendEmail({ to: result.ganadora.email, ...email, template: 'licitacion_adjudicada' });
      } catch (error) {
        console.error('[licitacion] no se pudo avisar a la corredora ganadora:', error);
      }
    }

    try {
      const email = buildPropietarioStatusEmail({
        name: updated.name,
        status: 'Adjudicada',
        reference,
        statusUrl: propietarioStatusUrl(SITE_URL, generated.token),
        siteUrl: SITE_URL,
      });
      await sendEmail({ to: updated.email, ...email, template: 'propietario_status' });
    } catch (error) {
      console.error('[licitacion] no se pudo avisar al propietario:', error);
    }

    return NextResponse.json(
      { ...(await limpiarRespuesta(updated)), solicitud: updated },
      NO_STORE
    );
  }

  if (action !== 'invitar' && action !== 'quitar') {
    return NextResponse.json({ success: false, error: 'Acción no válida.' }, { status: 400 });
  }

  const partnerId = idLike(body.partnerId);
  if (!partnerId) {
    return NextResponse.json({ success: false, error: 'Falta la corredora.' }, { status: 400 });
  }
  const round = readLicitacionRound(solicitud.payload);
  if (!round) {
    return NextResponse.json(
      { success: false, error: 'Primero publica la solicitud para abrir la ronda de propuestas.' },
      { status: 409 }
    );
  }
  if (!isRondaAbierta(round, solicitud.status)) {
    return NextResponse.json(
      { success: false, error: 'La ronda ya no está abierta.' },
      { status: 409 }
    );
  }
  if (action === 'invitar') {
    const added = await addInvitacion({
      solicitudId,
      partnerId,
      region: typeof solicitud.payload.region === 'string' ? solicitud.payload.region : '',
      expiresAt: round.cierraAt,
      cupo: round.cupo,
    });
    if (!added.ok) {
      return NextResponse.json({ success: false, error: added.error }, { status: added.status });
    }
    if (added.invitacion.partnerEmail) {
      try {
        const email = buildInvitacionEmail({
          partnerName: added.invitacion.partnerName,
          propertySummary: propertySummaryFromPayload(solicitud.payload),
          location: locationOf(solicitud),
          priceLabel: solicitudPriceLabel(solicitud.payload.expected_price),
          urgency: urgencyLabel(solicitud.payload.urgency) || null,
          plazoDias: Math.max(1, Math.ceil((Date.parse(round.cierraAt) - Date.now()) / 86_400_000)),
          cierraLabel: formatKybDateTime(round.cierraAt),
          panelUrl: `${SITE_URL}/socio/oportunidades`,
          siteUrl: SITE_URL,
        });
        await sendEmail({
          to: added.invitacion.partnerEmail,
          ...email,
          template: 'licitacion_invitacion',
        });
      } catch (error) {
        console.error('[licitacion] no se pudo enviar la invitación:', error);
      }
    }
    return NextResponse.json(await limpiarRespuesta(solicitud), NO_STORE);
  }

  const removed = await removeInvitacion(solicitudId, partnerId);
  if (!removed.ok) {
    return NextResponse.json(
      { success: false, error: removed.error ?? 'No se pudo quitar la invitación.' },
      { status: removed.status ?? 500 }
    );
  }
  return NextResponse.json(await limpiarRespuesta(solicitud), NO_STORE);
}

