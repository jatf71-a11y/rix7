import { NextRequest, NextResponse } from 'next/server';
import { normalizeSignup } from '@/lib/utils/consents';
import { createSignup, listSignups } from '@/lib/data/signupsStore';
import { buildWelcomeEmail } from '@/lib/email/welcomeEmail';
import { isEmailConfigured, sendEmail } from '@/lib/email/sendEmail';
import { signupPostSchema } from '@/lib/api/schemas';
import { validateInput } from '@/lib/api/validate';
import { requireAdmin } from '@/lib/supabase/auth-guard';
import { clientIpFrom, createRateLimiter } from '@/lib/utils/rateLimit';
import { verifyTurnstile } from '@/lib/utils/turnstile';
import { SITE_URL } from '@/lib/site';

/**
 * `/api/registro` — alta de una visita en el portal.
 *
 * POST es **público**: quien se registra todavía no tiene cuenta, es justamente
 * él quien deja sus datos. Se protege con rate limit por IP, validación y
 * verificación anti-bot, y la identidad que habilita el formulario de contacto
 * se guarda **en el dispositivo** (localStorage), no acá: este endpoint existe
 * para dos cosas que sí tienen que pasar en el servidor —dejar constancia del
 * consentimiento y mandar el correo de bienvenida—, no para devolver una sesión.
 *
 * GET es **del equipo**: los registros guardan quién autorizó qué, así que son
 * datos personales y nunca públicos.
 *
 * Ninguna de las dos cosas del servidor finge haber ocurrido: si falta
 * `RESEND_API_KEY`, la respuesta lo dice (`email.skipped`); si el alta no se pudo
 * guardar, responde error y no se manda la bienvenida.
 */

/**
 * Una persona se registra una vez. El cupo es holgado para quien se equivoca en
 * un dato y reintenta, pero corta un script que llene la bandeja.
 */
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutos

const rateLimiter = createRateLimiter({ max: RATE_LIMIT_MAX, windowMs: RATE_LIMIT_WINDOW_MS });

// GET /api/registro — listado para el panel (solo admin)
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const { signups, source, persistent, error } = await listSignups();
  if (error) {
    return NextResponse.json({ success: false, error }, { status: 500 });
  }

  return NextResponse.json({ success: true, data: signups, source, persistent });
}

export async function POST(request: NextRequest) {
  if (rateLimiter.isLimited(clientIpFrom(request.headers))) {
    return NextResponse.json(
      { success: false, error: 'Demasiadas solicitudes' },
      { status: 429, headers: { 'Retry-After': '600' } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Cuerpo inválido' }, { status: 400 });
  }

  // Primero la forma (Zod): debe ser un objeto con los campos esperados.
  const shape = validateInput(signupPostSchema, body);
  if (!shape.ok) {
    return NextResponse.json({ success: false, error: shape.error }, { status: 400 });
  }

  // Después la semántica de dominio: largos, correo, teléfono y autorizaciones.
  // Se valida antes de Turnstile para no consumir el token en un error de datos
  // que la persona puede corregir y reintentar.
  const validation = normalizeSignup(body);
  if (!validation.ok) {
    return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
  }

  const human = await verifyTurnstile({
    token: (body as { turnstileToken?: unknown }).turnstileToken,
    ip: clientIpFrom(request.headers),
  });
  if (!human.ok) {
    return NextResponse.json({ success: false, error: human.error }, { status: 400 });
  }

  const { signup } = validation;

  /**
   * La constancia de consentimiento va a `public.signups` **antes** que el
   * correo: es lo único que no se puede recuperar después (el correo se puede
   * reenviar; una autorización que nadie guardó, no). Si no se guarda, se
   * responde error y no se finge un alta exitosa.
   */
  const stored = await createSignup(signup);

  /**
   * Rastro en el log, además de la fila: deja el «qué pasó» en el mismo lugar
   * donde se leen los fallos, sin escribir el correo ni otros datos personales.
   */
  console.info(
    '[registro] alta',
    JSON.stringify({
      at: new Date().toISOString(),
      consents: signup.consents,
      stored: stored.ok,
      persistent: stored.persisted,
      emailConfigured: isEmailConfigured(),
    })
  );

  if (!stored.ok) {
    console.error('[registro] no se pudo guardar el alta:', stored.error);
    return NextResponse.json(
      {
        success: false,
        error: 'No pudimos guardar tu registro. Intenta de nuevo en un momento.',
        stored: { saved: false, persistent: stored.persisted },
      },
      { status: 500 }
    );
  }

  const welcome = buildWelcomeEmail({
    name: signup.name,
    siteUrl: SITE_URL,
    marketing: signup.consents.marketing,
  });

  const result = await sendEmail({
    to: signup.email,
    subject: welcome.subject,
    html: welcome.html,
    text: welcome.text,
  });

  if (!result.sent && !result.skipped) {
    console.error('[registro] no se pudo enviar la bienvenida:', result.error);
  }

  return NextResponse.json(
    {
      success: true,
      // `outboxId` solo aparece en local con DEV_EMAIL_OUTBOX=1: es la llave
      // para abrir el correo en /api/dev/outbox?...&format=html.
      email: { sent: result.sent, skipped: result.skipped, outboxId: result.outboxId ?? null },
      // `persistent:false` = desarrollo sin Supabase, el alta se pierde al
      // reiniciar. El alta ya quedó guardada cuando se responde 201.
      stored: { saved: true, persistent: stored.persisted },
    },
    { status: 201 }
  );
}
