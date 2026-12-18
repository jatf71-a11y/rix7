/**
 * Autómata de los registros de socios.
 *
 * El panel de Solicitudes mezcla dos fuentes. Las altas de empresa ya tenían
 * motor y correos (`lib/kyb/onboarding.ts`); los registros de corredora,
 * inmobiliaria y agente no: nacían en `Recibida` y ahí se quedaban hasta que una
 * persona los movía, con el solicitante en silencio.
 *
 * Este módulo les da el mismo comportamiento:
 *
 * 1. al recibir el registro corre `evaluateSolicitud` (RUT, correo, sitio,
 *    alcance, teléfono y duplicados);
 * 2. si pasa, el sistema lo mueve a `Aceptada`; si no, a
 *    `Pendiente_Informacion` con las preguntas concretas y un token nuevo;
 * 3. en los dos casos manda el correo al solicitante —el único aviso que tiene,
 *    porque no hay nadie del equipo en el medio—;
 * 4. cuando la persona responde por el enlace, la evaluación se repite sola y
 *    vuelve a mover y a avisar.
 *
 * Sin migración: el resultado, las preguntas y el hash del token viven en la
 * columna `payload`, que ya es JSONB (ver `REVIEW_KEYS`).
 */

import { sendEmail } from '@/lib/email/sendEmail';
import {
  buildSolicitudAcceptedEmail,
  buildSolicitudEvaluatingEmail,
  buildSolicitudPendingEmail,
  buildSolicitudRejectedEmail,
  buildSolicitudReviewEmail,
  solicitudAnswerUrl,
} from '@/lib/email/solicitudApplicantEmail';
import { SITE_URL } from '@/lib/site';
import { notifyQualifiedForApplication, resendKybLink } from '@/lib/kyb/onboarding';
import { assertTransition, isKybStatus, type KybStatus } from '@/lib/kyb/status';
import { ensureAltaForSolicitud } from './socioAltaBridge';
import { solicitudAltaId } from './socios';
import { generateKybToken, hashKybToken, isKybTokenShape, kybTokenExpiry } from '@/lib/kyb/tokens';
import { DEBT_REPORT_QUESTION_ID } from '@/lib/kyb/debtReport';
import { findDebtReportAnalysis, isDebtReportFromOwner } from '@/lib/kyb/documents';
import {
  evaluateSolicitud,
  SOLICITUD_REVIEW_KEYS as REVIEW_KEYS,
  solicitudOfferLabel,
  type SolicitudAnswer,
  type SolicitudEvaluation,
  type SolicitudQuestion,
} from './solicitudEvaluation';
import {
  findSolicitudByAnswerToken,
  getSolicitud,
  listSolicitudesForReview,
  updateSolicitudReview,
} from './solicitudesStore';
import type { Solicitud, SolicitudKind } from './solicitudes';

export interface AutopilotEmailOutcome {
  sent: boolean;
  skipped: boolean;
  error?: string;
}

export interface AutopilotResult {
  ok: boolean;
  /** Estado en el que quedó (o en el que estaba, si no había nada que hacer). */
  status?: KybStatus;
  evaluation?: SolicitudEvaluation;
  questions?: SolicitudQuestion[];
  email?: AutopilotEmailOutcome;
  /** Aviso del paso **Evaluando**, que sale antes del resultado. */
  evaluatingEmail?: AutopilotEmailOutcome;
  /** Alta creada al aprobar: desde acá el registro sigue el tramo comercial. */
  alta?: { id: string; created: boolean };
  /** La aprobación se guardó pero el alta no se pudo crear (no es fatal). */
  warning?: string;
  /** `invalid` es una entrada mal formada (400) y `not_found` un 404. */
  code?: 'invalid' | 'not_found' | 'conflict' | 'store';
  error?: string;
}

/** ¿Este camino es un registro de socio (y no la solicitud de un propietario)? */
export function isSocioRegistro(kind: SolicitudKind | string): boolean {
  return kind === 'corredora' || kind === 'inmobiliaria' || kind === 'agente';
}

/** Estados en los que ya no hay nada que evaluar. */
function isTerminal(status: KybStatus): boolean {
  return status === 'Calificado' || status === 'Operando' || status === 'Rechazada';
}

async function notify(
  to: string,
  built: { subject: string; text: string; html: string }
): Promise<AutopilotEmailOutcome> {
  const result = await sendEmail({ to, ...built });
  if (!result.sent && !result.skipped) {
    console.error('[solicitudes] no se pudo avisar al solicitante:', result.error);
  }
  return { sent: result.sent, skipped: result.skipped, ...(result.error ? { error: result.error } : {}) };
}

/**
 * El motivo del freno por riesgo, tomado del chequeo de deuda.
 *
 * Se escribe en el correo tal como quedó en la evaluación —con el monto y el
 * umbral— porque es lo único que explica por qué el registro no se cerró solo.
 */
function creditRiskReason(evaluation: {
  checks: readonly { id: string; status: string; detail: string }[];
}): string | null {
  const check = evaluation.checks.find(
    (candidate) => candidate.id === 'deuda' && candidate.status === 'fail'
  );
  return check?.detail ?? null;
}

/**
 * Aplica una evaluación: mueve el estado, emite o invalida el token y avisa.
 *
 * El paso por `En_Evaluacion` no es decorativo: es el estado intermedio de la
 * máquina (`Recibida → En_Evaluacion → Aceptada | Pendiente_Informacion`) y así
 * queda registrado que la solicitud se evaluó, aunque haya durado segundos. Y
 * es el paso que se avisa con su propio correo, antes del resultado: la bandeja
 * refleja el mismo recorrido que el pipeline.
 */
async function applyEvaluation(
  solicitud: Solicitud,
  evaluation: SolicitudEvaluation,
  options: { email: boolean }
): Promise<AutopilotResult> {
  const accepted = evaluation.decision === 'Aceptada';
  const target: KybStatus = accepted ? 'Aceptada' : 'Pendiente_Informacion';

  let status: KybStatus = isKybStatus(solicitud.status) ? solicitud.status : 'Recibida';
  let evaluatingEmail: AutopilotEmailOutcome | undefined;
  if (status !== 'En_Evaluacion') {
    const step = assertTransition(status, 'En_Evaluacion');
    if (!step.ok) {
      return { ok: false, code: 'conflict', status, evaluation, error: step.error };
    }
    const moved = await updateSolicitudReview(solicitud.id, { status: 'En_Evaluacion' });
    if (!moved.ok) {
      return { ok: false, code: 'store', status, evaluation, error: moved.error };
    }
    status = 'En_Evaluacion';

    // El aviso del paso, antes de saber cómo termina: es lo que informa qué se
    // está mirando. Va acá y no en la ruta para que la re-evaluación que
    // dispara una respuesta también lo mande.
    if (options.email) {
      evaluatingEmail = await notify(
        solicitud.email,
        buildSolicitudEvaluatingEmail({
          name: solicitud.name,
          offerLabel: solicitudOfferLabel(solicitud.kind),
          siteUrl: SITE_URL,
          professional: solicitud.kind === 'agente',
        })
      );
    }
  }

  const final = assertTransition(status, target);
  if (!final.ok) {
    return { ok: false, code: 'conflict', status, evaluation, error: final.error };
  }

  // El token se emite solo si hay algo que responder. Al aceptar se invalida el
  // de la ronda anterior —un enlace viejo no puede seguir abriendo el
  // formulario— y un registro frenado por riesgo de crédito tampoco lo lleva: no
  // hay pregunta que contestar, lo revisa el equipo.
  const manualReview = !accepted && evaluation.questions.length === 0;
  const token = accepted || manualReview ? null : generateKybToken();
  const stored = await updateSolicitudReview(solicitud.id, {
    status: target,
    evaluation,
    ...(token
      ? {
          answerTokenHash: token.hash,
          answerTokenExpiresAt: kybTokenExpiry(),
        }
      : {
          // `null` y no `''`: así el hash deja de existir y la búsqueda por
          // token no puede encontrar esta fila.
          answerTokenHash: null,
        }),
  });

  if (!stored.ok) {
    return { ok: false, code: 'store', status, evaluation, error: stored.error };
  }

  // Aprobado el registro, la empresa sigue el mismo tramo comercial que un alta
  // de empresa: propuesta, plan y panel. Se crea acá y no en el panel para que
  // no dependa de que alguien abra la ficha. Si falla, la solicitud ya está
  // aprobada: se devuelve la advertencia y el registro se puede reintentar.
  let alta: AutopilotResult['alta'];
  let warning: string | undefined;
  // El alta recién creada, para avisar del paso **Calificado** después del
  // correo de aprobación: el orden de llegada tiene que ser el del pipeline, no
  // el de las escrituras en la base.
  let qualified: Parameters<typeof notifyQualifiedForApplication>[0] | null = null;
  if (accepted) {
    try {
      const promoted = await ensureAltaForSolicitud(
        stored.solicitud ?? { ...solicitud, status: target }
      );
      if (promoted.ok && promoted.application) {
        alta = { id: promoted.application.id, created: !!promoted.created };
        // Solo en la creación: re-evaluar no vuelve a mandar el mismo correo.
        if (promoted.created) qualified = promoted.application;
      } else {
        warning = promoted.error ?? 'No se pudo crear el alta del registro.';
      }
    } catch (error) {
      warning = error instanceof Error ? error.message : 'No se pudo crear el alta del registro.';
    }
    // La aprobación ya está guardada: el alta se puede reintentar desde el
    // panel con «Re-evaluar», pero el aviso al solicitante no puede depender de
    // que la conversión haya salido bien.
    if (warning) console.error('[solicitudes] no se pudo crear el alta:', warning);
  }

  let email: AutopilotEmailOutcome | undefined;
  if (options.email) {
    const offerLabel = solicitudOfferLabel(solicitud.kind);
    if (accepted) {
      email = await notify(
        solicitud.email,
        buildSolicitudAcceptedEmail({ name: solicitud.name, offerLabel, siteUrl: SITE_URL })
      );
    } else if (manualReview) {
      // Frenado por riesgo de crédito: se le dice por qué y que lo revisamos.
      email = await notify(
        solicitud.email,
        buildSolicitudReviewEmail({
          name: solicitud.name,
          offerLabel,
          reason: creditRiskReason(evaluation) ?? 'el informe de deudas de la CMF',
          siteUrl: SITE_URL,
        })
      );
    } else if (token) {
      email = await notify(
        solicitud.email,
        buildSolicitudPendingEmail({
          name: solicitud.name,
          offerLabel,
          questions: evaluation.questions,
          link: solicitudAnswerUrl(SITE_URL, token.token),
          siteUrl: SITE_URL,
        })
      );
    }
  }

  // Y recién ahora, con la aprobación ya avisada, las condiciones del alta que
  // nació en **Calificado**: perfil de socio y precios de Planes. Si falla, la
  // aprobación ya salió y el registro sigue aprobado.
  if (qualified && options.email) {
    try {
      await notifyQualifiedForApplication(qualified);
    } catch (error) {
      console.error('[solicitudes] no se pudo enviar el correo de calificación:', error);
    }
  }

  return {
    ok: true,
    status: target,
    evaluation,
    questions: evaluation.questions,
    ...(alta ? { alta } : {}),
    ...(warning ? { warning } : {}),
    ...(email ? { email } : {}),
    ...(evaluatingEmail ? { evaluatingEmail } : {}),
  };
}

/**
 * Corre el autómata sobre una solicitud ya guardada.
 *
 * `existing` permite pasar el listado que el llamador ya tiene a mano; si no
 * llega, se leen las solicitudes guardadas para detectar un RUT o un correo
 * repetido. `email:false` sirve para re-evaluar sin volver a escribirle a la
 * persona (por ejemplo, desde un proceso que ya le avisó).
 */
export async function autopilotSolicitud(
  solicitud: Solicitud,
  options: { existing?: readonly Solicitud[]; email?: boolean } = {}
): Promise<AutopilotResult> {
  if (!isSocioRegistro(solicitud.kind)) {
    return { ok: false, code: 'invalid', error: 'Esta solicitud no es un registro de socio.' };
  }
  const currentStatus: KybStatus = isKybStatus(solicitud.status) ? solicitud.status : 'Recibida';
  if (isTerminal(currentStatus)) {
    return { ok: false, code: 'conflict', status: currentStatus, error: `La solicitud está en «${currentStatus}» y no se evalúa.` };
  }

  const existing = options.existing ?? (await listSolicitudesForReview());
  const clarifications = clarificationsFromAnswers(solicitud);
  // El informe de deudas que la ronda trajo se evalúa: sin cargarlo acá el
  // análisis queda guardado y no influye en el puntaje ni en la decisión.
  const reportId = clarifications[DEBT_REPORT_QUESTION_ID];
  const debtReport = reportId
    ? await findDebtReportAnalysis('solicitud', solicitud.id, reportId)
    : null;

  const evaluation = evaluateSolicitud(solicitud, { existing, clarifications, debtReport });
  return applyEvaluation(solicitud, evaluation, { email: options.email !== false });
}

/**
 * Re-evaluación pedida desde el panel: siempre vuelve a escribir el resultado.
 *
 * Un registro que ya está aprobado no se vuelve a evaluar —el motor no corre
 * sobre un estado terminal—, pero sí se repara: si quedó aprobado antes de que
 * existiera el puente al alta, o la creación del alta falló, esta corrida la
 * crea. Es el botón que tiene el equipo para no tener que recrear el registro a
 * mano.
 */
export async function reEvaluateSolicitud(id: string): Promise<AutopilotResult> {
  const solicitud = await getSolicitud(id);
  if (!solicitud) return { ok: false, code: 'not_found', error: 'No encontramos esa solicitud.' };

  if (isSocioRegistro(solicitud.kind) && (solicitud.status === 'Aceptada' || solicitud.status === 'Calificado')) {
    const promoted = await ensureAltaForSolicitud(solicitud);
    if (!promoted.ok || !promoted.application) {
      return {
        ok: false,
        code: 'store',
        status: solicitud.status,
        error: promoted.error ?? 'No se pudo crear el alta del registro.',
      };
    }
    return {
      ok: true,
      status: solicitud.status,
      alta: { id: promoted.application.id, created: !!promoted.created },
    };
  }

  return autopilotSolicitud(solicitud);
}

/** Respuestas acumuladas de las rondas anteriores, como aclaraciones. */
function clarificationsFromAnswers(solicitud: Solicitud): Record<string, string> {
  const rounds = solicitud.payload[REVIEW_KEYS.answers];
  if (!Array.isArray(rounds)) return {};

  const map: Record<string, string> = {};
  for (const round of rounds) {
    if (!round || typeof round !== 'object' || Array.isArray(round)) continue;
    const item = round as { id?: unknown; answer?: unknown };
    if (typeof item.id === 'string' && typeof item.answer === 'string' && item.answer.trim()) {
      map[item.id] = item.answer.trim();
    }
  }
  return map;
}

/**
 * Respuestas de una ronda, validadas contra las preguntas de la evaluación.
 *
 * Se compara contra las preguntas guardadas y no contra las que mande el
 * navegador: si una respuesta no corresponde a una pregunta de esta ronda, se
 * descarta en vez de guardarla, para que el `payload` no acumule texto libre.
 */
export function normalizeAnswers(
  questions: readonly SolicitudQuestion[],
  input: readonly { id?: unknown; answer?: unknown }[]
): { ok: true; answers: SolicitudAnswer[] } | { ok: false; error: string } {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const answers: SolicitudAnswer[] = [];

  for (const item of input) {
    const id = typeof item.id === 'string' ? item.id : '';
    const question = byId.get(id);
    if (!question) return { ok: false, error: 'Una de las preguntas no corresponde a este registro.' };

    const answer = typeof item.answer === 'string' ? item.answer.trim() : '';
    if (!answer) return { ok: false, error: 'Responde todas las preguntas para continuar.' };
    if (answer.length > 2000) return { ok: false, error: 'Una respuesta es demasiado larga.' };

    answers.push({ id, answer });
  }

  if (answers.length !== questions.length) {
    return { ok: false, error: 'Responde todas las preguntas para continuar.' };
  }

  return { ok: true, answers };
}

/**
 * Envío de respuestas desde el enlace del correo: vuelve a evaluar y avisa.
 *
 * El token es la única credencial que tiene la persona. Si no existe, no es de
 * esta ronda o venció, el resultado es el mismo mensaje: no se distingue «no
 * existe» de «vencido» porque los dos casos significan «pide un enlace nuevo».
 */
export async function submitSolicitudAnswers(
  token: unknown,
  input: readonly { id?: unknown; answer?: unknown }[]
): Promise<AutopilotResult> {
  if (!isKybTokenShape(token)) {
    return { ok: false, code: 'invalid', error: 'El enlace no es válido. Solicita uno nuevo.' };
  }

  const solicitud = await findSolicitudByAnswerToken(hashKybToken(token));
  if (!solicitud) {
    return { ok: false, code: 'not_found', error: 'El enlace no es válido o ya se usó. Solicita uno nuevo.' };
  }
  if (solicitud.status !== 'Pendiente_Informacion') {
    return {
      ok: false,
      code: 'conflict',
      error: 'Esta solicitud ya no espera respuestas. Si necesitas corregir algo, responde el último correo.',
    };
  }

  const expiresAt = solicitud.payload[REVIEW_KEYS.tokenExpiresAt];
  if (typeof expiresAt === 'string' && Date.parse(expiresAt) < Date.now()) {
    return { ok: false, code: 'conflict', error: 'El enlace venció. Responde el correo para pedir uno nuevo.' };
  }

  const evaluation = solicitud.payload[REVIEW_KEYS.evaluation] as SolicitudEvaluation | undefined;
  const questions = Array.isArray(evaluation?.questions) ? evaluation.questions : [];
  if (questions.length === 0) {
    return { ok: false, code: 'conflict', error: 'Este registro no tiene preguntas pendientes.' };
  }

  const normalized = normalizeAnswers(questions, input);
  if (!normalized.ok) return { ok: false, code: 'invalid', error: normalized.error };

  // El informe de deudas se responde con el id del PDF subido con este token, no
  // con texto: sin esa comprobación la ronda se cerraría apuntando a un archivo
  // que no existe.
  const report = normalized.answers.find((answer) => answer.id === DEBT_REPORT_QUESTION_ID);
  if (report && !(await isDebtReportFromOwner('solicitud', solicitud.id, report.answer))) {
    return {
      ok: false,
      code: 'invalid',
      error: 'El informe de deudas no se terminó de subir. Súbelo de nuevo desde el enlace.',
    };
  }

  const stored = await updateSolicitudReview(solicitud.id, { answers: normalized.answers });
  if (!stored.ok || !stored.solicitud) {
    return { ok: false, code: 'store', error: stored.error ?? 'No se pudieron guardar las respuestas.' };
  }

  // Se vuelve a evaluar con las respuestas ya guardadas: `clarificationsFromAnswers`
  // las toma del `payload`, así que no hay dos caminos de lectura.
  return autopilotSolicitud(stored.solicitud, { email: true });
}

/**
 * Reenvía el enlace del paso en el que está detenida la solicitud.
 *
 * El token en claro no se guarda —solo su hash—, así que «reenviar el mismo
 * enlace» es imposible por diseño: lo que se emite es un enlace nuevo para el
 * mismo paso, y el anterior deja de servir. Eso es lo que espera quien lo pide
 * («no me llegó / me venció») y además cierra la ronda abierta, que es lo que
 * hace el servidor al responder.
 *
 * Sirve para los dos caminos: si el registro ya se convirtió en alta, delega en
 * el reenvío del alta (propuesta, plan o preguntas, según su estado).
 */
export async function resendSolicitudLink(id: string): Promise<AutopilotResult> {
  const solicitud = await getSolicitud(id);
  if (!solicitud) return { ok: false, code: 'not_found', error: 'No encontramos esa solicitud.' };
  if (!isSocioRegistro(solicitud.kind)) {
    return { ok: false, code: 'invalid', error: 'Esta solicitud no es un registro de socio.' };
  }

  const altaId = solicitudAltaId(solicitud);
  if (altaId) {
    const resent = await resendKybLink(altaId);
    return {
      ok: resent.ok,
      ...(resent.status ? { status: resent.status } : {}),
      ...(resent.email ? { email: resent.email } : {}),
      ...(resent.error ? { error: resent.error } : {}),
      ...(resent.code ? { code: resent.code } : {}),
    };
  }

  const currentStatus: KybStatus = isKybStatus(solicitud.status) ? solicitud.status : 'Recibida';
  if (currentStatus !== 'Pendiente_Informacion') {
    return {
      ok: false,
      code: 'conflict',
      status: currentStatus,
      error: `La solicitud está en «${currentStatus}» y no tiene un enlace pendiente para reenviar.`,
    };
  }

  const evaluation = solicitud.payload[REVIEW_KEYS.evaluation] as SolicitudEvaluation | undefined;
  const questions = Array.isArray(evaluation?.questions) ? evaluation.questions : [];
  if (questions.length === 0) {
    return {
      ok: false,
      code: 'conflict',
      error: 'Esta solicitud no tiene preguntas guardadas: pedile información al equipo.',
    };
  }

  const token = generateKybToken();
  const stored = await updateSolicitudReview(solicitud.id, {
    answerTokenHash: token.hash,
    answerTokenExpiresAt: kybTokenExpiry(),
  });
  if (!stored.ok) {
    return { ok: false, code: 'store', error: stored.error ?? 'No se pudo emitir el enlace.' };
  }

  const email = await notify(
    solicitud.email,
    buildSolicitudPendingEmail({
      name: solicitud.name,
      offerLabel: solicitudOfferLabel(solicitud.kind),
      questions,
      link: solicitudAnswerUrl(SITE_URL, token.token),
      siteUrl: SITE_URL,
      reminder: true,
    })
  );

  return { ok: true, status: 'Pendiente_Informacion', questions, email };
}

/**
 * Aviso cuando el equipo mueve el estado a mano.
 *
 * El panel conserva el selector para casos puntuales (una excepción aprobada, un
 * registro que no debe seguir). Si esa decisión humana no manda correo, el
 * solicitante vuelve a quedar sin saber qué pasó, que es justo lo que este
 * cambio viene a cerrar. Aprobar y rechazar avisan; los estados intermedios, no.
 */
export async function notifyManualDecision(
  solicitud: Solicitud,
  status: KybStatus,
  note?: string
): Promise<AutopilotEmailOutcome | null> {
  if (!isSocioRegistro(solicitud.kind)) return null;

  const offerLabel = solicitudOfferLabel(solicitud.kind);
  if (status === 'Aceptada' || status === 'Calificado') {
    return notify(
      solicitud.email,
      buildSolicitudAcceptedEmail({ name: solicitud.name, offerLabel, siteUrl: SITE_URL })
    );
  }

  if (status === 'Rechazada') {
    return notify(
      solicitud.email,
      buildSolicitudRejectedEmail({
        name: solicitud.name,
        offerLabel,
        reason:
          note?.trim() ||
          'La revisión del equipo no permitió continuar con el registro. Si tienes antecedentes que no consideramos, responde este correo.',
        siteUrl: SITE_URL,
      })
    );
  }

  return null;
}
