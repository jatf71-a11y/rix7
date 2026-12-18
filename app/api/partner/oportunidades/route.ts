import { NextRequest, NextResponse } from 'next/server';
import { requireMember } from '@/lib/supabase/auth-guard';
import { situacionDePartner } from '@/lib/data/cobranzaStore';
import { clientIpFrom, createRateLimiter } from '@/lib/utils/rateLimit';
import { listOportunidades, submitPropuesta } from '@/lib/data/licitacionStore';
import { buildPropuestaEquipoEmail } from '@/lib/email/licitacionEmails';
import {
  SOLICITUD_ID_MAX_LENGTH,
  solicitudPriceLabel,
  type Solicitud,
} from '@/lib/data/solicitudes';
import { getSolicitud } from '@/lib/data/solicitudesStore';
import { sendEmail } from '@/lib/email/sendEmail';
import { SITE_URL } from '@/lib/site';

/**
 * `/api/partner/oportunidades` — panel del socio.
 *
 * GET: invitaciones de la corredora con datos generales del inmueble y su
 * propia propuesta. Nunca dirección exacta ni ROL.
 * POST: envía o edita la propuesta de la corredora para una invitación abierta.
 */

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const rateLimiter = createRateLimiter({ max: RATE_LIMIT_MAX, windowMs: RATE_LIMIT_WINDOW_MS });

export async function GET(request: NextRequest) {
  if (rateLimiter.isLimited(clientIpFrom(request.headers))) {
    return NextResponse.json(
      { success: false, error: 'Demasiadas solicitudes. Intenta de nuevo en un minuto.' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }

  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const oportunidades = await listOportunidades(guard.partnerId);
  return NextResponse.json(
    { success: true, data: oportunidades, persistent: true },
    NO_STORE
  );
}

export async function POST(request: NextRequest) {
  if (rateLimiter.isLimited(clientIpFrom(request.headers))) {
    return NextResponse.json(
      { success: false, error: 'Demasiadas solicitudes. Intenta de nuevo en un minuto.' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }

  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const situacion = await situacionDePartner(guard.partnerId);
  if (situacion?.estado === 'moroso') {
    return NextResponse.json(
      {
        success: false,
        error: 'Tu cuenta está morosa: no puedes enviar propuestas hasta regularizar el pago.',
        code: 'moroso',
      },
      { status: 409, ...NO_STORE }
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, error: 'Cuerpo inválido' }, { status: 400 });
  }

  const solicitudId =
    typeof body.solicitudId === 'string' ? body.solicitudId.trim() : '';
  if (
    !solicitudId ||
    solicitudId.length > SOLICITUD_ID_MAX_LENGTH ||
    !/^[A-Za-z0-9._-]+$/.test(solicitudId)
  ) {
    return NextResponse.json({ success: false, error: 'Falta la oportunidad.' }, { status: 400 });
  }

  const result = await submitPropuesta(guard.partnerId, solicitudId, {
    commission_pct: body.commission_pct,
    estimated_days: body.estimated_days,
    suggested_price: body.suggested_price,
    work_plan: body.work_plan,
    note: body.note,
  });
  if (!result.ok) {
    return NextResponse.json(
      { success: false, error: result.error },
      { status: result.status, ...NO_STORE }
    );
  }

  // Aviso al equipo: la propuesta ya está guardada. Si el correo falla, queda
  // en el log y el panel la muestra igual.
  if (result.firstProposal) {
    try {
      const team = process.env.SOLICITUDES_EMAIL_TO?.trim();
      const solicitud = (await getSolicitud(solicitudId)) as Solicitud | null;
      if (team && solicitud) {
        const email = buildPropuestaEquipoEmail({
          partnerName: result.propuesta.partnerName,
          ownerName: solicitud.name,
          reference: solicitud.id,
          commissionPct: result.propuesta.commissionPct,
          estimatedDays: result.propuesta.estimatedDays,
          suggestedPriceLabel: solicitudPriceLabel(result.propuesta.suggestedPrice),
          workPlan: result.propuesta.workPlan,
          note: result.propuesta.note,
          adminUrl: `${SITE_URL}/admin/leads/propietarios`,
          siteUrl: SITE_URL,
        });
        await sendEmail({ to: team, ...email, template: 'licitacion_propuesta' });
      }
    } catch (error) {
      console.warn('[oportunidades] no se pudo avisar al equipo:', error);
    }
  }

  return NextResponse.json(
    { success: true, propuesta: result.propuesta, firstProposal: result.firstProposal },
    { status: 201, ...NO_STORE }
  );
}
