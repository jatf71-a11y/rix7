import { NextRequest, NextResponse } from 'next/server';
import { hashKybToken, isKybTokenShape } from '@/lib/kyb/tokens';
import { findPropuestaByStatusToken } from '@/lib/data/solicitudesStore';
import { adjudicarPropuesta } from '@/lib/data/licitacionStore';
import { propertySummaryFromPayload } from '@/lib/data/licitacion';
import { solicitudPriceLabel } from '@/lib/data/solicitudes';
import { sendEmail } from '@/lib/email/sendEmail';
import {
  buildAdjudicacionGanadoraEmail,
  buildPropietarioAdjudicadaEmail,
  buildPropuestaEquipoEmail,
} from '@/lib/email/licitacionEmails';
import { propietarioStatusUrl } from '@/lib/email/propietarioEmails';
import { createRateLimiter, clientIpFrom } from '@/lib/utils/rateLimit';
import { SITE_URL } from '@/lib/site';

/**
 * `/api/propietario/adjudicar` — el propietario elige una corredora desde su
 * enlace público de seguimiento.
 *
 * Se identifica con el token del enlace (en la base vive su hash). Solo se
 * adjudica una propuesta recibida de una solicitud publicada o con propuestas.
 * El enlace de seguimiento se conserva, así que la página muestra la
 * adjudicación al volver.
 */

const rateLimiter = createRateLimiter({ max: 20, windowMs: 10 * 60 * 1000 });
const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

export async function POST(request: NextRequest) {
  if (rateLimiter.isLimited(clientIpFrom(request.headers))) {
    return NextResponse.json(
      { success: false, error: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
      { status: 429, ...NO_STORE }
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

  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const propuestaId = typeof body.propuestaId === 'string' ? body.propuestaId.trim() : '';
  if (!isKybTokenShape(token)) {
    return NextResponse.json({ success: false, error: 'Enlace no válido.' }, { status: 404 });
  }
  if (!propuestaId || propuestaId.length > 120 || !/^[A-Za-z0-9._-]+$/.test(propuestaId)) {
    return NextResponse.json({ success: false, error: 'Falta la propuesta a elegir.' }, { status: 400 });
  }

  const solicitud = await findPropuestaByStatusToken(hashKybToken(token));
  if (!solicitud) {
    return NextResponse.json({ success: false, error: 'Enlace no válido.' }, { status: 404 });
  }
  if (solicitud.status !== 'Publicada' && solicitud.status !== 'Con_Propuestas') {
    return NextResponse.json(
      {
        success: false,
        error: 'La solicitud ya no está abierta para elegir una corredora.',
      },
      { status: 409, ...NO_STORE }
    );
  }

  const result = await adjudicarPropuesta({
    solicitudId: solicitud.id,
    propuestaId,
    decidedBy: `Propietario (${solicitud.email})`,
  });
  if (!result.ok || !result.solicitud || !result.propuesta) {
    return NextResponse.json(
      { success: false, error: result.error ?? 'No se pudo adjudicar.' },
      { status: result.status ?? 500, ...NO_STORE }
    );
  }

  const updated = result.solicitud;
  const summary = propertySummaryFromPayload(updated.payload);

  if (result.ganadora?.email) {
    try {
      const email = buildAdjudicacionGanadoraEmail({
        partnerName: result.ganadora.name,
        ownerName: updated.name,
        ownerEmail: updated.email,
        ownerPhone: updated.phone,
        propertySummary: summary,
        reference: updated.id,
        siteUrl: SITE_URL,
      });
      await sendEmail({ to: result.ganadora.email, ...email, template: 'licitacion_adjudicada' });
    } catch (error) {
      console.error('[propietario/adjudicar] no se pudo avisar a la corredora:', error);
    }
  }

  try {
    const email = buildPropietarioAdjudicadaEmail({
      ownerName: updated.name,
      partnerName: result.ganadora?.name ?? result.propuesta.partnerName,
      propertySummary: summary,
      reference: updated.id,
      statusUrl: propietarioStatusUrl(SITE_URL, token),
      siteUrl: SITE_URL,
    });
    await sendEmail({ to: updated.email, ...email, template: 'propietario_adjudicada' });
  } catch (error) {
    console.error('[propietario/adjudicar] no se pudo avisar al propietario:', error);
  }

  const team = process.env.SOLICITUDES_EMAIL_TO?.trim();
  if (team) {
    try {
      const email = buildPropuestaEquipoEmail({
        partnerName: result.ganadora?.name ?? result.propuesta.partnerName,
        ownerName: updated.name,
        reference: updated.id,
        commissionPct: result.propuesta.commissionPct,
        estimatedDays: result.propuesta.estimatedDays,
        suggestedPriceLabel: solicitudPriceLabel(result.propuesta.suggestedPrice),
        workPlan: result.propuesta.workPlan,
        note: 'El propietario adjudicó esta propuesta desde su enlace de seguimiento.',
        adminUrl: `${SITE_URL}/admin/leads/propietarios`,
        siteUrl: SITE_URL,
      });
      const subject = `El propietario adjudicó a ${result.ganadora?.name ?? result.propuesta.partnerName}`;
      await sendEmail({ to: team, ...email, subject, template: 'licitacion_adjudicada_equipo' });
    } catch (error) {
      console.warn('[propietario/adjudicar] no se pudo avisar al equipo:', error);
    }
  }

  return NextResponse.json({ success: true, propuestaId }, NO_STORE);
}
