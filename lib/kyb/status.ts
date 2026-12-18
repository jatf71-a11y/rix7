/**
 * Tipos y máquina de estados del onboarding KYB.
 *
 * El motor de evaluación decide si una solicitud avanza a `Aceptada` o vuelve a
 * la empresa con preguntas, y el equipo puede decidir a mano sobre una solicitud
 * ya evaluada. Después de aprobada, el camino comercial es explícito:
 *
 *   Aceptada → Calificado → Propuesta_Comercial → Alta → Operando
 *
 * - **Calificado** — la empresa pasó la verificación y el equipo todavía no le
 *   mandó números. Antes esta etapa se llamaba «Alta», que era un nombre
 *   mentiroso: nadie estaba dado de alta todavía.
 * - **Propuesta_Comercial** — hay una propuesta enviada (plan y precios) y la
 *   pelota la tiene el candidato, que la acepta o la rechaza desde su enlace.
 * - **Alta** — el candidato aceptó: se ejecuta el alta en el sistema (cuenta,
 *   panel) y elige plan. Todavía no es cliente activo.
 * - **Operando** — el alta terminó: plan confirmado, CCA autorizado y panel
 *   habilitado. Es el cliente que puede publicar; el pago del período se
 *   controla aparte en Cobranza y la morosidad es lo que lo suspende.
 *
 * `Rechazada` es terminal por el otro lado: el alta no prosperó —ni el equipo
 * la rechazó ni el candidato aceptó la propuesta— y no se vuelve a evaluar.
 *
 * Este módulo es puro (sin Supabase, sin red): la tabla de transiciones se
 * prueba sola y es la que impide que una ruta mueva una solicitud a un estado
 * imposible.
 */

export const KYB_STATUSES = [
  'Recibida',
  'En_Evaluacion',
  'Pendiente_Informacion',
  'Aceptada',
  'Calificado',
  'Propuesta_Comercial',
  'Alta',
  'Operando',
  'Rechazada',
] as const;

export type KybStatus = (typeof KYB_STATUSES)[number];

export const KYB_STATUS_LABELS: Record<KybStatus, string> = {
  Recibida: 'Recibida',
  En_Evaluacion: 'Evaluando',
  Pendiente_Informacion: 'Pendiente de información',
  Aceptada: 'Aceptada',
  Calificado: 'Calificado',
  Propuesta_Comercial: 'Propuesta comercial',
  Alta: 'Alta',
  Operando: 'Operando',
  Rechazada: 'Rechazada',
};

const TRANSITIONS: Record<KybStatus, readonly KybStatus[]> = {
  Recibida: ['En_Evaluacion'],
  // `Rechazada` es una decisión, no un resultado del motor: la toma el equipo
  // sobre una solicitud que ya tiene evaluación, para que nunca se rechace algo
  // que nadie miró.
  En_Evaluacion: ['Aceptada', 'Pendiente_Informacion', 'Rechazada'],
  // Volver a evaluar después de las respuestas es el camino normal. Aprobar y
  // rechazar siguen disponibles: el equipo puede haber recibido el dato por
  // otra vía, o la empresa puede no responder nunca. Volver a pedir información
  // queda fuera de la tabla porque no cambia de estado: lo resuelve
  // `canDecideManually`.
  Pendiente_Informacion: ['En_Evaluacion', 'Aceptada', 'Rechazada'],
  // Aprobada no es lo mismo que calificada para vender: el paso siguiente es
  // que el equipo arme la propuesta comercial con el plan y los precios.
  Aceptada: ['Calificado'],
  // De acá sale la propuesta (y se puede rechazar sin proponer nada).
  Calificado: ['Propuesta_Comercial', 'Rechazada'],
  // El candidato acepta → `Alta`. Si dice que no, `Rechazada`. Y si pide otros
  // números, vuelve a `Calificado` para armar otra propuesta: renegociar no
  // tiene por qué cerrar la puerta.
  Propuesta_Comercial: ['Alta', 'Calificado', 'Rechazada'],
  // El alta termina cuando el candidato confirma plan y CCA: queda operando.
  Alta: ['Operando'],
  Operando: [],
  Rechazada: [],
};

/** Decisiones que puede tomar una persona del equipo desde el panel. */
export const KYB_MANUAL_DECISIONS = ['Aceptada', 'Pendiente_Informacion', 'Rechazada'] as const;

export type KybManualDecision = (typeof KYB_MANUAL_DECISIONS)[number];

export function isKybManualDecision(value: unknown): value is KybManualDecision {
  return typeof value === 'string' && (KYB_MANUAL_DECISIONS as readonly string[]).includes(value);
}

export function isKybStatus(value: unknown): value is KybStatus {
  return typeof value === 'string' && (KYB_STATUSES as readonly string[]).includes(value);
}

export function canTransition(from: KybStatus, to: KybStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/**
 * ¿La decisión del equipo se puede aplicar sobre este estado?
 *
 * Pedir información sobre una solicitud que **ya** está en
 * «Pendiente_Informacion» no es una transición: la solicitud no se mueve de
 * estado, se abre una ronda nueva con las preguntas del equipo y un token
 * fresco. Sin esta excepción la decisión manual quedaba inalcanzable en la
 * práctica, porque el motor decide en la misma corrida del alta y nunca deja
 * una solicitud detenida en «En_Evaluacion». Aprobar y rechazar siguen
 * exigiendo un paso real: el mismo estado solo se admite para volver a
 * preguntar.
 */
export function canDecideManually(from: KybStatus, decision: KybManualDecision): boolean {
  if (from === 'Pendiente_Informacion' && decision === 'Pendiente_Informacion') return true;
  return canTransition(from, decision);
}

/**
 * Valida una transición y devuelve el motivo cuando no corresponde.
 *
 * Se devuelve un mensaje y no un booleano porque quien llama lo muestra en la
 * API: «no se puede pasar de Aceptada a En_Evaluacion» es accionable; `false`,
 * no.
 */
export function assertTransition(
  from: KybStatus,
  to: KybStatus
): { ok: true } | { ok: false; error: string } {
  if (from === to) {
    return { ok: false, error: `La solicitud ya está en «${KYB_STATUS_LABELS[from]}».` };
  }
  if (!canTransition(from, to)) {
    return {
      ok: false,
      error: `No se puede pasar de «${KYB_STATUS_LABELS[from]}» a «${KYB_STATUS_LABELS[to]}».`,
    };
  }
  return { ok: true };
}

/** Decisión del candidato sobre la propuesta comercial. */
export type KybProposalDecision = 'aceptada' | 'rechazada';

export function isKybProposalDecision(value: unknown): value is KybProposalDecision {
  return value === 'aceptada' || value === 'rechazada';
}

/** ¿La solicitud admite una nueva corrida del motor? */
export function canEvaluate(status: KybStatus): boolean {
  return (
    status === 'Recibida' ||
    status === 'En_Evaluacion' ||
    status === 'Pendiente_Informacion'
  );
}

/**
 * Para qué sirve el enlace que lleva un token.
 *
 * `plan` es el del correo de calificación: abre la pantalla donde la empresa
 * elige básico, profesional o premium. Con esa elección se arma la propuesta
 * (`proposal`), que es la que se acepta o se rechaza.
 */
export type KybTokenPurpose = 'answers' | 'plan' | 'proposal' | 'activation';

export function isKybTokenPurpose(value: unknown): value is KybTokenPurpose {
  return value === 'answers' || value === 'plan' || value === 'proposal' || value === 'activation';
}

/**
 * De dónde salió el dato de una verificación.
 *
 * El motor no decide distinto por el origen, pero el panel sí: «3 reseñas
 * negativas públicas» no significa lo mismo salido de una búsqueda real que de
 * la simulación local, y una verificación que solo relee la solicitud no es una
 * comprobación externa. Va dentro de la verificación para que la ficha pueda
 * decirlo sin volver a consultar nada; la columna `checks` es JSONB, así que no
 * hay migración de por medio.
 */
export type KybEvidenceSource = 'declared' | 'sii' | 'search' | 'dns' | 'simulated';

export interface KybCheckEvidence {
  source: KybEvidenceSource;
  /** Páginas concretas que sustentan la verificación (solo búsqueda real). */
  mentions?: { title: string; url: string }[];
}

/**
 * Un dato concreto que la verificación miró.
 *
 * Es el sustento de la verificación: `detail` dice qué concluyó («3 reseñas
 * negativas») y el hecho dice con qué («reseñas negativas: 3», «umbral: 3 o
 * más»). El equipo revisa advertencias, y una advertencia sin sus datos no se
 * puede discutir con la empresa.
 */
export interface KybCheckFact {
  label: string;
  value: string;
}

/** Verificación individual del motor. */
export interface KybCheck {
  /** Identificador estable: es la clave con la que llega la respuesta. */
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  /** Peso en el puntaje; los pesos del motor suman 100. */
  weight: number;
  /**
   * Puntos que aporta una advertencia cuando no basta con la mitad del peso.
   * Lo usa la ausencia declarada por el profesional: es una respuesta, no un
   * dato faltante, así que deja menos puntaje que no responder.
   */
  earned?: number;
  /** Pregunta concreta para la empresa cuando no pasa. */
  question?: string;
  /** Origen del dato, para que el panel explique la advertencia. */
  evidence?: KybCheckEvidence;
  /** Datos concretos que la verificación usó, para que el panel los muestre. */
  facts?: KybCheckFact[];
}

export interface KybQuestion {
  id: string;
  question: string;
  /**
   * Qué respuesta espera. `document` es el informe de deudas de la CMF: la
   * ronda muestra un campo de archivo y la respuesta guarda el id del PDF
   * (`lib/kyb/debtReport.ts`). Sin `kind` es texto libre.
   */
  kind?: 'text' | 'document';
}

export type KybDecision = Extract<KybStatus, 'Aceptada' | 'Pendiente_Informacion'>;

export interface KybEvaluation {
  score: number;
  decision: KybDecision;
  checks: KybCheck[];
  questions: KybQuestion[];
  /** Motivos de la decisión, en el orden en que se evaluaron. */
  reasons: string[];
  createdAt: string;
}
