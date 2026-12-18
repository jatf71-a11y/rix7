/**
 * Correos al solicitante de un registro profesional.
 *
 * Hasta ahora estos registros solo avisaban **al equipo** (`solicitudEmail.ts`):
 * la persona dejaba sus datos y no volvía a saber nada hasta que alguien la
 * llamaba. Como el registro ahora se evalúa solo, el correo es la única forma
 * que tiene de enterarse del resultado y, cuando falta un dato, de responderlo.
 *
 * Módulo puro (sin red ni base): lo único que vale la pena revisar en un test es
 * el correo que va a leer una persona —qué dice el asunto, si lleva las
 * preguntas concretas y el enlace— y que un nombre con `<` no rompa el HTML.
 *
 * Un correo por paso del pipeline: el acuse de **Recibida** y el de **En
 * evaluación** son mensajes distintos porque informan cosas distintas —que el
 * registro entró, y qué se está mirando—, y así la bandeja cuenta el mismo
 * recorrido que muestra el panel. El de evaluación sale cuando la solicitud
 * entra en ese estado, tanto en el registro como al responder un pedido de
 * información, donde la evaluación se repite.
 */

import { escapeHtml } from './alertEmail';
import { DEBT_REPORT_MAX_AGE_DAYS } from '@/lib/kyb/debtReport';
import { applicantStage } from '@/lib/kyb/stages';

export interface BuiltSolicitudApplicantEmail {
  subject: string;
  text: string;
  html: string;
}

/** Página pública donde se responden las preguntas del registro. */
export function solicitudAnswerUrl(siteUrl: string, token: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/socios/responder/${encodeURIComponent(token)}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || '';
}

function greeting(name: string): string {
  const first = firstName(name);
  return first ? `Hola ${first},` : 'Hola,';
}

function shell({
  title,
  intro,
  body,
  siteUrl,
}: {
  title: string;
  intro: string;
  body: string;
  siteUrl: string;
}): string {
  return `<!doctype html>
<html lang="es">
  <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e2e8f0">
      <div style="background:#0f172a;padding:26px 24px">
        <div style="font-size:22px;font-weight:900;color:#ffffff;letter-spacing:-.02em">
          Rix<span style="color:#3b82f6">7</span>
        </div>
        <div style="color:#94a3b8;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;margin-top:6px">
          Registro profesional
        </div>
      </div>
      <div style="padding:26px 24px 8px">
        <h1 style="margin:0 0 8px;font-size:21px;color:#0f172a">${escapeHtml(title)}</h1>
        <p style="margin:0;color:#475569;font-size:14px;line-height:1.65">${intro}</p>
      </div>
      <div style="padding:18px 24px 28px">${body}</div>
      <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 24px">
        <p style="margin:0;color:#94a3b8;font-size:11px;line-height:1.7">
          Recibes este correo porque dejaste tus datos en el registro profesional de Rix7.
          <br />
          <a href="${siteUrl}/legal/privacidad" style="color:#64748b">Privacidad</a>
          ·
          <a href="${siteUrl}/" style="color:#64748b">rix7.cl</a>
        </p>
      </div>
    </div>
  </body>
</html>`;
}

/**
 * Acuse de recibo: el paso **Recibida**, solo.
 *
 * Dice lo que ese paso tiene que decir —que el registro entró— y nada más: el
 * detalle de lo que se mira va en el correo de evaluación, que sale a
 * continuación. Juntar los dos pasos en un mensaje dejaba la bandeja con seis
 * correos para siete etapas y sin forma de saber cuándo empezó la evaluación.
 */
export function buildSolicitudReceivedEmail({
  name,
  offerLabel,
  siteUrl,
}: {
  name: string;
  offerLabel: string;
  siteUrl: string;
}): BuiltSolicitudApplicantEmail {
  const hello = greeting(name);

  const stage = applicantStage('Recibida');

  const text = [
    hello,
    '',
    ...(stage ? [stage.text, ''] : []),
    `Recibimos ${offerLabel} en Rix7 y quedó en la etapa «Recibida».`,
    'A continuación pasa a evaluación automática, que no requiere nada de tu parte.',
    '',
    'Te escribimos en cada etapa del proceso, con el resultado de cada una. El correo de la',
    'evaluación sale en unos minutos y te cuenta qué datos revisamos.',
    '',
    'Si falta algún dato, te lo pedimos en un correo con preguntas concretas y un enlace para',
    'responderlas.',
    '',
    'Rix7 — Registro profesional',
    siteUrl,
  ].join('\n');

  return {
    subject: 'Recibimos tu registro en Rix7',
    text,
    html: shell({
      siteUrl,
      title: 'Recibimos tu registro',
      intro: `${escapeHtml(hello)} recibimos ${escapeHtml(offerLabel)} y quedó en la etapa <strong>Recibida</strong>. A continuación pasa a evaluación automática.`,
      body: `
        ${stage?.html ?? ''}
        <p style="margin:0;color:#475569;font-size:13px;line-height:1.7">
          Te escribimos en cada etapa del proceso, con el resultado de cada una. El correo de la
          evaluación sale en unos minutos y te cuenta qué datos revisamos.
        </p>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          Si falta algún dato, te lo pedimos en un correo con preguntas concretas y un enlace para
          responderlas.
        </p>`,
    }),
  };
}

/**
 * El paso **Evaluando**: qué está mirando el motor.
 *
 * Sale al entrar en ese estado, también cuando la evaluación se repite después de
 * un pedido de información. Sin el detalle de los datos, «en evaluación» no le
 * dice nada a quien lo lee: lo que tranquiliza es saber que se revisa su RUT, su
 * sitio y la reputación de la empresa, y que parte de eso lo averigua Rix7.
 */
export function buildSolicitudEvaluatingEmail({
  name,
  offerLabel,
  siteUrl,
  professional = false,
}: {
  name: string;
  offerLabel: string;
  siteUrl: string;
  /** Un profesional independiente no necesita dominio ni correo corporativo. */
  professional?: boolean;
}): BuiltSolicitudApplicantEmail {
  const hello = greeting(name);

  const stage = applicantStage('En_Evaluacion');

  const text = [
    hello,
    '',
    ...(stage ? [stage.text, ''] : []),
    `Tu registro en Rix7 quedó en la etapa «Evaluando»: ${offerLabel} está siendo evaluado.`,
    'La evaluación es automática y no tienes que hacer nada por ahora: te escribimos con el',
    'resultado.',
    '',
    ...(professional
      ? [
          'Qué miramos, con los datos que nos entregaste: el RUT, el correo, el sitio web si lo',
          'tienes, el alcance y las regiones donde trabajas.',
          '',
          'Un correo personal como Gmail es válido: no necesitas dominio propio ni correo',
          'corporativo. Revisamos la coherencia entre el correo y el sitio, y que no haya otro',
          'registro con tus mismos datos.',
        ]
      : [
          'Qué miramos, con los datos que nos entregaste: el RUT y el registro comercial, el correo',
          'y el sitio web, el alcance y las regiones donde trabajas.',
          '',
          'Y con los datos que conseguimos por nuestra cuenta: la actividad y el tamaño de la',
          'empresa, la reputación pública y las menciones en la web, y si el correo pertenece al',
          'dominio del sitio.',
        ]),
    '',
    'Si falta algún dato, te lo pedimos en un correo con preguntas concretas y un enlace para',
    'responderlas.',
    '',
    'Rix7 — Registro profesional',
    siteUrl,
  ].join('\n');

  return {
    subject: 'Estamos evaluando tu registro en Rix7',
    text,
    html: shell({
      siteUrl,
      title: 'Tu registro está en evaluación',
      intro: `${escapeHtml(hello)} ${escapeHtml(offerLabel)} quedó <strong>en evaluación</strong>. Es automática y no tienes que hacer nada por ahora: te escribimos con el resultado.`,
      body: `
        ${stage?.html ?? ''}
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:14px 16px;color:#1e3a8a;font-size:13px;line-height:1.65">
          <strong style="display:block;margin-bottom:6px">Con los datos que nos entregaste</strong>
          ${professional
            ? `El RUT, el correo, el sitio web si lo tienes, el alcance y las regiones donde
          trabajas.<br><br>Un correo personal como Gmail es válido: no necesitas dominio propio ni
          correo corporativo. Revisamos la coherencia entre el correo y el sitio, y que no haya
          otro registro con tus mismos datos.`
            : `El RUT y el registro comercial, el correo y el sitio web, el alcance y las regiones donde
          trabajas.
          <strong style="display:block;margin:12px 0 6px">Con los datos que conseguimos por nuestra cuenta</strong>
          La actividad y el tamaño de la empresa, la reputación pública y las menciones en la web, y
          si el correo pertenece al dominio del sitio.`}
        </div>
        <p style="margin:18px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          Si falta algún dato, te lo pedimos en un correo con preguntas concretas y un enlace para
          responderlas.
        </p>`,
    }),
  };
}

/**
 * «Necesitamos que aclares estos puntos».
 *
 * Es el correo que reemplaza a la llamada del equipo: lleva las preguntas
 * exactas que fallaron en la evaluación, en el mismo orden, y un enlace con
 * token para responderlas. Sin ese enlace, pedir información volvería a dejar el
 * registro esperando a una persona.
 */
export function buildSolicitudPendingEmail({
  name,
  offerLabel,
  questions,
  link,
  siteUrl,
  reminder = false,
}: {
  name: string;
  offerLabel: string;
  questions: { id: string; question: string }[];
  link: string;
  siteUrl: string;
  /**
   * Segundo aviso: el primero no obtuvo respuesta. Cambia el asunto y el
   * arranque —repetir «falta un dato» como si fuera la primera vez confunde—
   * pero el enlace es nuevo y las preguntas son las mismas.
   */
  reminder?: boolean;
}): BuiltSolicitudApplicantEmail {
  const hello = greeting(name);
  const stage = applicantStage('Pendiente_Informacion');
  const listText = questions.map((question, index) => `${index + 1}. ${question.question}`).join('\n');

  const text = [
    hello,
    '',
    ...(stage ? [stage.text, ''] : []),
    reminder
      ? `Te escribimos de nuevo por ${offerLabel} en Rix7: la evaluación quedó esperando estos datos.`
      : `Recibimos ${offerLabel} en Rix7 y lo evaluamos automáticamente.`,
    'Para continuar necesitamos que aclares lo siguiente:',
    '',
    listText,
    '',
    'Responde en este enlace (vale 7 días):',
    link,
    '',
    'Si entre los puntos hay un informe de deudas, va en PDF en el mismo enlace: se lee al',
    'subirlo y el equipo lo revisa con tu registro.',
    `Tiene que haber sido emitido dentro de los últimos ${DEBT_REPORT_MAX_AGE_DAYS} días: uno más antiguo no sirve.`,
    '',
    'Cuando envíes tus respuestas, la evaluación se repite automáticamente y te contamos el resultado.',
    '',
    'Rix7 — Registro profesional',
    siteUrl,
  ].join('\n');

  const listHtml = questions
    .map(
      (question, index) => `
        <li style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.6">
          <strong style="color:#0f172a">${index + 1}.</strong> ${escapeHtml(question.question)}
        </li>`
    )
    .join('');

  return {
    subject: reminder
      ? 'Tu registro en Rix7 sigue esperando un dato'
      : 'Falta un dato para tu registro en Rix7',
    text,
    html: shell({
      siteUrl,
      title: reminder ? 'Seguimos esperando estos datos' : 'Necesitamos algunos datos',
      intro: reminder
        ? `${escapeHtml(hello)} te escribimos de nuevo porque la evaluación de ${escapeHtml(offerLabel)} quedó esperando estos puntos. El enlace anterior puede haber vencido; este es nuevo.`
        : `${escapeHtml(hello)} recibimos ${escapeHtml(offerLabel)} y lo evaluamos automáticamente. Para continuar necesitamos que aclares estos puntos.`,
      body: `
        ${stage?.html ?? ''}
        <ul style="margin:0;padding-left:20px">${listHtml}</ul>
        <div style="margin:22px 0 0">
          <a href="${link}" style="display:inline-block;background:#2563eb;color:#ffffff;font-size:14px;font-weight:700;padding:12px 22px;border-radius:12px;text-decoration:none">
            Responder ahora
          </a>
        </div>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          El enlace vale 7 días y sirve también para adjuntar el informe de deudas en PDF
          (máximo 10 MB): se lee al subirlo. Tiene que haber sido emitido dentro de los
          últimos ${DEBT_REPORT_MAX_AGE_DAYS} días: uno más antiguo no sirve. Cuando envíes tus
          respuestas, la evaluación se repite automáticamente y te contamos el resultado.
        </p>`,
    }),
  };
}

/**
 * Registro recibido: qué sigue, sin prometer un panel que todavía no existe.
 *
 * Dice «recibido» y no «aceptado» a propósito: `Aceptada` es el nombre de una
 * etapa del flujo y en la bandeja la misma palabra se lee como si el proceso
 * hubiera terminado. Lo que el correo tiene que decir es que el registro entró,
 * que pasó la evaluación automática y que lo que sigue es la propuesta.
 */
export function buildSolicitudAcceptedEmail({
  name,
  offerLabel,
  siteUrl,
}: {
  name: string;
  offerLabel: string;
  siteUrl: string;
}): BuiltSolicitudApplicantEmail {
  const hello = greeting(name);

  const stage = applicantStage('Aceptada');

  const text = [
    hello,
    '',
    ...(stage ? [stage.text, ''] : []),
    `Revisamos ${offerLabel} y pasó la evaluación automática.`,
    'Lo que sigue es la propuesta comercial: te enviamos el plan y los precios a este',
    'correo. Cuando la aceptes, eliges el plan y habilitas tu panel de publicaciones.',
    '',
    'Si necesitas corregir algún dato, responde este correo.',
    '',
    'Rix7 — Registro profesional',
    siteUrl,
  ].join('\n');

  return {
    subject: 'Hemos recibido tu solicitud',
    text,
    html: shell({
      siteUrl,
      title: '¡Registro recibido!',
      intro: `${escapeHtml(hello)} ${escapeHtml(offerLabel)} pasó la evaluación automática y quedó <strong>recibido</strong>.`,
      body: `
        ${stage?.html ?? ''}
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px 16px;color:#065f46;font-size:13px;line-height:1.65">
          Lo que sigue es la propuesta comercial: te enviamos el plan y los precios a este
          correo. Cuando la aceptes, eliges el plan y habilitas tu panel de publicaciones.
        </div>
        <p style="margin:18px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          Si necesitas corregir algún dato, responde este correo.
        </p>`,
    }),
  };
}

/**
 * Revisión manual.
 *
 * Se manda cuando el motor no cierra el registro pero tampoco hay nada que
 * preguntarle: el informe de deudas de la CMF muestra un riesgo de crédito
 * —deuda castigada, o impaga sobre el máximo—. No lleva enlace porque no hay
 * formulario que responder: lo que sigue es que el equipo mire el informe y
 * decida, y la persona tiene que saberlo para no quedarse esperando.
 */
export function buildSolicitudReviewEmail({
  name,
  offerLabel,
  reason,
  siteUrl,
}: {
  name: string;
  offerLabel: string;
  reason: string;
  siteUrl: string;
}): BuiltSolicitudApplicantEmail {
  const hello = greeting(name);
  const stage = applicantStage('Pendiente_Informacion');

  const text = [
    hello,
    '',
    ...(stage ? [stage.text, ''] : []),
    `Revisamos ${offerLabel} y quedó en revisión del equipo: ${reason}.`,
    'No tienes que hacer nada por ahora. Revisamos el informe y te escribimos con la',
    'decisión a este correo. Si quieres adelantar algo, responde este correo',
    'contándonos la situación.',
    '',
    'Rix7 — Registro profesional',
    siteUrl,
  ].join('\n');

  return {
    subject: 'Tu registro quedó en revisión',
    text,
    html: shell({
      siteUrl,
      title: 'Estamos revisando tu registro',
      intro: `${escapeHtml(hello)} ${escapeHtml(offerLabel)} quedó en revisión del equipo.`,
      body: `
        ${stage?.html ?? ''}
        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:14px 16px;color:#92400e;font-size:13px;line-height:1.65">
          El informe de deudas de la CMF muestra un punto que necesita una revisión
          nuestra: ${escapeHtml(reason)}.
        </div>
        <p style="margin:18px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          No tienes que hacer nada por ahora: revisamos el informe y te escribimos con la
          decisión. Si quieres adelantar algo, responde este correo contándonos la situación.
        </p>`,
    }),
  };
}

/**
 * Rechazo.
 *
 * Lo decide una persona, así que el motivo va escrito tal cual: sin él, quien lo
 * recibe no tiene nada que corregir ni forma de discutirlo. La invitación a
 * responder no es cortesía — un rechazo por un dato mal leído se arregla así, sin
 * volver a empezar.
 */
export function buildSolicitudRejectedEmail({
  name,
  offerLabel,
  reason,
  siteUrl,
}: {
  name: string;
  offerLabel: string;
  reason: string;
  siteUrl: string;
}): BuiltSolicitudApplicantEmail {
  const hello = greeting(name);

  const text = [
    hello,
    '',
    `Revisamos ${offerLabel} en Rix7 y, por ahora, no podemos darle curso.`,
    '',
    'Motivo:',
    reason,
    '',
    'Si crees que hay un error o tienes antecedentes que no consideramos, responde este',
    'correo y lo revisamos.',
    '',
    'Rix7 — Registro profesional',
    siteUrl,
  ].join('\n');

  return {
    subject: 'Sobre tu registro en Rix7',
    text,
    html: shell({
      siteUrl,
      title: 'No pudimos continuar con tu registro',
      intro: `${escapeHtml(hello)} revisamos ${escapeHtml(offerLabel)} y, por ahora, no podemos darle curso.`,
      body: `
        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:14px 16px;color:#7f1d1d;font-size:13px;line-height:1.65">
          <strong style="display:block;margin-bottom:4px">Motivo</strong>
          ${escapeHtml(reason)}
        </div>
        <p style="margin:18px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          Si crees que hay un error o tienes antecedentes que no consideramos, responde este
          correo y lo revisamos.
        </p>`,
    }),
  };
}
