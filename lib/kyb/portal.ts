/**
 * Lógica de presentación de la pantalla de alta (`/empresas/onboarding`).
 *
 * Vive fuera del componente por dos razones: el componente queda ocupado en la
 * interacción y no en decidir qué mostrar, y estas funciones se prueban solas
 * en la suite (que corre en Node, sin DOM). Nada de acá toca red ni estado.
 *
 * El token del correo identifica la solicitud y **rota en cada cambio de
 * estado**: cuando la empresa responde, el enlace que abrió deja de servir y el
 * siguiente paso viaja en un correo nuevo. Por eso la pantalla no vuelve a
 * consultar el estado con el token viejo después de responder.
 */

import { getKybPlan, isKybPlanId } from './plans';
import type { AltaPlanSummary } from './proposal';
import type { KybQuestion, KybStatus } from './status';
import type { CcaExample } from './cca';

/** Lo que devuelve `POST /api/kyb/access`. */
export interface KybAccessView {
  status: KybStatus;
  legalName: string;
  questions: KybQuestion[];
  plan: string | null;
  panelEnabled: boolean;
  /** Solo en `Alta` (propuesta aceptada) con el panel aún sin habilitar. */
  canChoosePlan: boolean;
  /**
   * El plan y los montos que se confirman en el paso de plan. Vienen de la
   * propuesta aceptada —cuyo valor inicial es el de **Planes**— o, sin
   * propuesta, de los precios configurados para el perfil del registro.
   */
  planSummary?: AltaPlanSummary | null;
  /**
   * Ejemplo del CCA en pesos, calculado con la UF y el %CCA vigentes. No es un
   * monto contratado: es una ilustración que sale de la misma fórmula que la
   * factura, para que el socio vea un número y no solo un símbolo.
   */
  ccaExample?: CcaExample | null;
  /** El trámite es de un profesional independiente, no de una empresa. */
  isProfessional?: boolean;
}

export type KybPortalStage = 'questions' | 'proposal' | 'plans' | 'active' | 'evaluating';

/** Color del distintivo de estado, compartido por la página pública y el panel. */
export const KYB_STATUS_TONES: Record<KybStatus, string> = {
  Recibida: 'border-amber-100 bg-amber-50 text-amber-700',
  En_Evaluacion: 'border-amber-100 bg-amber-50 text-amber-700',
  Pendiente_Informacion: 'border-orange-100 bg-orange-50 text-orange-700',
  Aceptada: 'border-emerald-100 bg-emerald-50 text-emerald-700',
  Calificado: 'border-sky-100 bg-sky-50 text-sky-700',
  Propuesta_Comercial: 'border-indigo-100 bg-indigo-50 text-indigo-700',
  Alta: 'border-emerald-100 bg-emerald-50 text-emerald-700',
  Operando: 'border-teal-100 bg-teal-50 text-teal-700',
  Rechazada: 'border-red-100 bg-red-50 text-red-700',
};

/**
 * Qué bloque mostrar. El panel habilitado gana sobre todo lo demás: una
 * solicitud ya activada no vuelve a pedir plan ni respuestas aunque el token
 * siga vivo para tolerar reintentos.
 */
export function portalStage(view: KybAccessView): KybPortalStage {
  if (view.panelEnabled) return 'active';
  if (view.status === 'Pendiente_Informacion') {
    return view.questions.length > 0 ? 'questions' : 'evaluating';
  }
  // La propuesta comercial tiene su propia pantalla: acá solo se dice que está
  // enviada y que la decisión es del candidato.
  if (view.status === 'Propuesta_Comercial') return 'proposal';
  if (view.status === 'Alta' && view.canChoosePlan) return 'plans';
  return 'evaluating';
}

export interface StageCopy {
  title: string;
  body: string;
}

/**
 * Texto del bloque de espera. Depende del estado porque «recibida» y «en
 * evaluación» no significan lo mismo para quien espera: una acaba de entrar y
 * la otra ya está corriendo.
 */
export function evaluatingCopy(status: KybStatus, isProfessional = false): StageCopy {
  switch (status) {
    case 'Recibida':
      return {
        title: 'Recibimos tu solicitud',
        body: 'La verificación es automática y arranca en unos instantes. Te escribimos al correo de contacto con el resultado.',
      };
    case 'En_Evaluacion':
      return {
        title: isProfessional ? 'Estamos verificando tu registro' : 'Estamos verificando tu empresa',
        body: isProfessional
          ? 'Revisamos tu RUT, tu correo, tu sitio web si lo tienes, el alcance geográfico y tu teléfono. Un correo personal como Gmail es válido: no necesitas dominio propio. No necesitas hacer nada por ahora.'
          : 'Revisamos el RUT y el registro comercial, la reputación pública, el sitio web, la coherencia del correo corporativo y el tamaño de la empresa. No necesitas hacer nada por ahora.',
      };
    case 'Pendiente_Informacion':
      return {
        title: 'Estamos preparando las preguntas',
        body: 'Te enviamos un correo con los datos que faltan y el enlace para responderlos. Cuando lo envíes, la evaluación se repite sola.',
      };
    case 'Aceptada':
    case 'Calificado':
      return {
        title: isProfessional ? 'Tu registro quedó calificado' : 'Tu empresa quedó calificada',
        body: 'La verificación salió bien. Te enviamos al correo de contacto el enlace para elegir tu plan —básico, profesional o premium— con los precios a la vista; con esa elección armamos la propuesta comercial.',
      };
    case 'Propuesta_Comercial':
      return {
        title: 'Te enviamos la propuesta',
        body: 'Tienes el plan y el precio en el correo de contacto. El enlace de ese correo es el que abre la propuesta para aceptarla.',
      };
    case 'Alta':
      return {
        title: 'Propuesta aceptada: sigue el alta',
        body: 'Te enviamos al correo de contacto el enlace para elegir el plan, autorizar el CCA y habilitar el panel. Al terminar, tu cuenta queda operando.',
      };
    case 'Operando':
      return {
        title: isProfessional ? 'Tu cuenta está operando' : 'Tu empresa está operando',
        body: 'El plan quedó registrado y el panel de publicaciones está habilitado. Entra con el correo con el que te registraste.',
      };
    case 'Rechazada':
      return {
        title: 'El alta no prosperó',
        body: 'Te escribimos al correo de contacto con el motivo de la decisión. Si crees que hay un error, responde ese correo y lo revisamos.',
      };
  }
}

/** Preguntas sin responder: el servidor exige al menos dos caracteres. */
export function missingAnswers(
  questions: KybQuestion[],
  values: Record<string, string>
): string[] {
  return questions
    .filter((question) => (values[question.id] ?? '').trim().length < 2)
    .map((question) => question.id);
}

/**
 * Cuerpo de `POST /api/kyb/answers`.
 *
 * Se arma desde las preguntas y no desde el estado del formulario: lo que no
 * corresponde a la ronda abierta no viaja, aunque haya quedado en memoria.
 */
export function answersPayload(
  questions: KybQuestion[],
  values: Record<string, string>
): { id: string; answer: string }[] {
  return questions.map((question) => ({
    id: question.id,
    answer: (values[question.id] ?? '').trim(),
  }));
}

/**
 * Errores de la API traducidos a lo que le sirve a la empresa.
 *
 * El servidor enumera ids faltantes («Faltan respuestas: reputation») y, cuando
 * el fallo es de infraestructura, nombra la variable que falta. Ninguna de las
 * dos cosas le dice nada a quien está completando el alta: la primera se
 * resuelve marcando los campos, la segunda escribiendo al equipo.
 */
export function friendlyAnswersError(message: string | undefined): string {
  if (!message) return 'No pudimos enviar tus respuestas. Intenta de nuevo.';
  if (/^Faltan respuestas/.test(message)) return 'Responde todas las preguntas para continuar.';
  return message;
}

export function friendlyActivationError(message: string | undefined): string {
  if (!message) return 'No pudimos habilitar el panel. Intenta de nuevo.';
  if (/SUPABASE_SERVICE_ROLE_KEY|service_role|service role/i.test(message)) {
    return 'No pudimos habilitar el panel en este momento. Responde el correo del alta y lo resolvemos.';
  }
  return message;
}

/** Nombre legible del plan guardado; `null` si no hay o no se reconoce. */
export function planName(plan: string | null | undefined): string | null {
  return isKybPlanId(plan) ? getKybPlan(plan).name : null;
}
