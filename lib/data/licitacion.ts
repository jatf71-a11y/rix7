/**
 * Licitación de propiedades: reglas puras.
 *
 * Un propietario pide propuestas y el equipo publica el pedido a corredoras
 * activas de su región durante una ronda con plazo (3 días) y cupo (5). Las
 * corredoras reciben solo datos generales del inmueble: nunca la dirección
 * exacta ni el ROL. Eso se controla acá, en `publicPropertyData`, para que la
 * API del socio no pueda filtrar un campo interno por descuido.
 *
 * Módulo puro: sin Supabase, sin React, sin red.
 */

import {
  SOLICITUD_URGENCY_LABELS,
  solicitudOperationLabel,
  solicitudPropertyTypeLabel,
  type SolicitudPayload,
  type SolicitudUrgency,
} from './solicitudes';

/** Días que dura la ronda de propuestas. */
export const LICITACION_PLAZO_DIAS = 3;
/** Máximo de corredoras invitadas por ronda. */
export const LICITACION_CUPO = 5;

export type InvitacionStatus = 'invitada' | 'propuesta' | 'adjudicada' | 'no_adjudicada';
export type PropuestaLicitacionStatus = 'recibida' | 'adjudicada' | 'no_adjudicada';

export interface LicitacionRound {
  publicadaAt: string;
  cierraAt: string;
  cupo: number;
  adjudicada?: {
    propuestaId: string;
    partnerId: string;
    at: string;
  };
}

/** Lee la ronda guardada en `payload.licitacion`, si es válida. */
export function readLicitacionRound(payload: SolicitudPayload | undefined): LicitacionRound | null {
  const raw = payload?.licitacion;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.publicadaAt !== 'string' || typeof value.cierraAt !== 'string') return null;
  if (Number.isNaN(Date.parse(value.publicadaAt)) || Number.isNaN(Date.parse(value.cierraAt))) {
    return null;
  }
  const cupo = typeof value.cupo === 'number' && Number.isFinite(value.cupo) ? value.cupo : LICITACION_CUPO;
  return {
    publicadaAt: value.publicadaAt,
    cierraAt: value.cierraAt,
    cupo,
    ...(value.adjudicada && typeof value.adjudicada === 'object'
      ? { adjudicada: value.adjudicada as LicitacionRound['adjudicada'] }
      : {}),
  };
}

/** Arma una ronda nueva: desde ahora, durante `plazoDias` y con `cupo` corredoras. */
export function createLicitacionRound(
  now: Date = new Date(),
  options: { plazoDias?: number; cupo?: number } = {}
): LicitacionRound {
  const plazoDias = options.plazoDias ?? LICITACION_PLAZO_DIAS;
  const cupo = options.cupo ?? LICITACION_CUPO;
  return {
    publicadaAt: now.toISOString(),
    cierraAt: new Date(now.getTime() + plazoDias * 24 * 60 * 60 * 1000).toISOString(),
    cupo,
  };
}

/** ¿La ronda sigue abierta para recibir propuestas? */
export function isRondaAbierta(
  round: LicitacionRound | null,
  status: string,
  now: Date = new Date()
): boolean {
  if (!round || round.adjudicada) return false;
  if (status !== 'Publicada' && status !== 'Con_Propuestas') return false;
  const cierra = Date.parse(round.cierraAt);
  return Number.isFinite(cierra) && now.getTime() <= cierra;
}

/** Normaliza un nombre de lugar para comparar región (minúsculas, sin tildes). */
export function normalizeRegionName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** ¿La corredora opera en la región de la propiedad? */
export function partnerOperatesInRegion(
  application: { coverage: string | null; regions: string[] | null | undefined },
  region: string
): boolean {
  if (application.coverage === 'nacional') return true;
  if (application.coverage !== 'regional') return false;
  const target = normalizeRegionName(region);
  if (!target) return false;
  return (application.regions ?? []).some((item) => normalizeRegionName(item) === target);
}

export interface CandidatePartner {
  partnerId: string;
  name: string;
  email: string;
  coverage: string | null;
  regions: string[] | null;
  status: string;
  panelEnabled: boolean;
}

/**
 * Elige corredoras invitables: activas (Operando, panel habilitado), no
 * morosas y que operen en la región. Deduplica por corredora conservando la
 * primera coincidencia.
 */
export function selectInvitablePartners(
  applications: readonly CandidatePartner[],
  options: { region: string; morosoIds?: ReadonlySet<string>; limit?: number }
): CandidatePartner[] {
  const seen = new Set<string>();
  const selected: CandidatePartner[] = [];
  for (const app of applications) {
    if (!app.partnerId) continue;
    if (app.status !== 'Operando' || !app.panelEnabled) continue;
    if (options.morosoIds?.has(app.partnerId)) continue;
    if (!partnerOperatesInRegion(app, options.region)) continue;
    if (seen.has(app.partnerId)) continue;
    seen.add(app.partnerId);
    selected.push(app);
    if (options.limit !== undefined && selected.length >= options.limit) break;
  }
  return selected;
}

/**
 * Datos generales del inmueble que ve una corredora invitada.
 *
 * Excluye a propósito nombre y contacto del propietario, dirección exacta, ROL,
 * fotos y mensaje libre (pueden identificar la dirección).
 */
export interface PublicPropertyData {
  operation: string;
  propertyType: string;
  region: string;
  commune: string;
  expectedPrice: number | null;
  urgency: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  builtArea: number | null;
  parking: number | null;
}

export function publicPropertyData(payload: SolicitudPayload): PublicPropertyData {
  const num = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  const str = (value: unknown): string => (typeof value === 'string' ? value : '');
  const urgency =
    typeof payload.urgency === 'string' && payload.urgency in SOLICITUD_URGENCY_LABELS
      ? payload.urgency
      : null;
  return {
    operation: str(payload.operation),
    propertyType: str(payload.property_type),
    region: str(payload.region),
    commune: str(payload.commune),
    expectedPrice: num(payload.expected_price),
    urgency,
    bedrooms: num(payload.bedrooms),
    bathrooms: num(payload.bathrooms),
    builtArea: num(payload.built_area),
    parking: num(payload.parking),
  };
}

export const PROPUESTA_LIMITS = {
  workPlanMin: 20,
  workPlanMax: 2000,
  noteMax: 1000,
} as const;

export interface NormalizedPropuestaInput {
  commissionPct: number;
  estimatedDays: number;
  suggestedPrice: number | null;
  workPlan: string;
  note: string | null;
}

export type PropuestaInputValidation =
  | { ok: true; propuesta: NormalizedPropuestaInput }
  | { ok: false; error: string };

/** Valida la oferta que envía una corredora. */
export function normalizePropuestaInput(input: {
  commission_pct?: unknown;
  estimated_days?: unknown;
  suggested_price?: unknown;
  work_plan?: unknown;
  note?: unknown;
}): PropuestaInputValidation {
  const toNumber = (value: unknown): number | null => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value.trim().replace(',', '.'));
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };

  const commission = toNumber(input.commission_pct);
  if (commission === null || commission < 0 || commission > 30) {
    return { ok: false, error: 'La comisión debe ser un porcentaje entre 0 y 30.' };
  }

  const days = toNumber(input.estimated_days);
  if (days === null || !Number.isInteger(days) || days < 1 || days > 730) {
    return { ok: false, error: 'El plazo estimado debe ser un número entero de días entre 1 y 730.' };
  }

  let suggestedPrice: number | null = null;
  if (input.suggested_price !== undefined && input.suggested_price !== null && input.suggested_price !== '') {
    const price = toNumber(input.suggested_price);
    if (price === null || price <= 0 || price > 1_000_000_000_000) {
      return { ok: false, error: 'El precio sugerido no es válido.' };
    }
    suggestedPrice = Math.round(price);
  }

  const workPlan = typeof input.work_plan === 'string' ? input.work_plan.trim() : '';
  if (workPlan.length < PROPUESTA_LIMITS.workPlanMin) {
    return {
      ok: false,
      error: `El plan de trabajo debe describir cómo trabajarás la propiedad (mínimo ${PROPUESTA_LIMITS.workPlanMin} caracteres).`,
    };
  }
  if (workPlan.length > PROPUESTA_LIMITS.workPlanMax) {
    return { ok: false, error: 'El plan de trabajo es demasiado largo.' };
  }

  const rawNote = typeof input.note === 'string' ? input.note.trim() : '';
  if (rawNote.length > PROPUESTA_LIMITS.noteMax) {
    return { ok: false, error: 'La nota es demasiado larga.' };
  }

  return {
    ok: true,
    propuesta: {
      commissionPct: Math.round(commission * 100) / 100,
      estimatedDays: days,
      suggestedPrice,
      workPlan,
      note: rawNote || null,
    },
  };
}

/** Texto corto del inmueble para correos: «Departamento en venta en Providencia». */
export function propertySummaryFromPayload(payload: SolicitudPayload): string {
  const type = solicitudPropertyTypeLabel(payload.property_type);
  const operation = solicitudOperationLabel(payload.operation) === 'Arriendo' ? 'arriendo' : 'venta';
  const commune = typeof payload.commune === 'string' ? payload.commune : '';
  return `${type} en ${operation}${commune ? ` en ${commune}` : ''}`;
}

/** Urgencia legible o cadena vacía. */
export function urgencyLabel(value: unknown): string {
  return typeof value === 'string' && value in SOLICITUD_URGENCY_LABELS
    ? SOLICITUD_URGENCY_LABELS[value as SolicitudUrgency]
    : '';
}
