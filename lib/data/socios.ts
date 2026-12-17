/**
 * Los socios en una sola lista.
 *
 * El panel tenía dos pantallas para la misma pregunta —«¿en qué quedó la
 * solicitud de esta corredora?»—: la bandeja de «Publicar» y el alta de
 * empresas. Ahora las dos se miran juntas, pero cada fila dice de dónde viene
 * porque el origen cambia lo que se puede hacer con ella:
 *
 * - `alta` es una solicitud de corredora o inmobiliaria que pasó por el motor de
 *   evaluación. Tiene puntaje, verificaciones y se mueve con decisiones, que
 *   disparan correos y tokens; el estado no se cambia a mano desde un selector.
 * - `registro` es una solicitud de «Publicar» que todavía no tiene alta: el
 *   formulario de socio (corredora, inmobiliaria o profesional independiente)
 *   mientras el autómata no la aprueba. Al aprobarse nace su alta y la fila del
 *   registro deja de listarse (`lib/data/socioAltaBridge.ts`).
 *
 * El `kind` que viaja en la base sigue siendo `agente`: el nombre visible para
 * el equipo y para quien se registra es «profesional independiente», pero
 * renombrar la columna obligaría a una migración de datos sin beneficio.
 *
 * Un propietario que busca propuestas no es un socio: entra por «Publicar»
 * pidiendo que le compitan por su propiedad y vive en la sección de leads.
 *
 * Este módulo es puro (sin React, sin red) porque es donde un `kind` mal mapeado
 * se traduce en una fila en la columna equivocada del tablero.
 */

import type { KybApplication } from '@/lib/kyb/types';
import { isKybStatus, type KybStatus } from '@/lib/kyb/status';
import { SOLICITUD_REVIEW_KEYS } from '@/lib/data/solicitudEvaluation';
import type { Solicitud, SolicitudKind } from '@/lib/data/solicitudes';

/**
 * Las tres categorías con las que el equipo reparte el trabajo —corredoras,
 * inmobiliarias y profesionales independientes— más `empresa`, que agrupa a
 * las altas que no
 * declararon cómo se registraron (las que llegan por la API directa). No se
 * mete en «corredora» para no inventar un dato que la solicitud no tiene.
 */
export type SocioCategory = 'corredora' | 'inmobiliaria' | 'agente' | 'empresa';

export const SOCIO_CATEGORY_LABELS: Record<SocioCategory, string> = {
  corredora: 'Corredora',
  inmobiliaria: 'Inmobiliaria',
  // Forma corta: la etiqueta va en chips y distintivos, donde el nombre
  // completo («profesional independiente») no cabe sin romper la fila.
  agente: 'Profesional',
  empresa: 'Empresa sin tipo',
};

/** De dónde salió la fila; decide qué acciones ofrece la tarjeta. */
export type SocioSource = 'alta' | 'registro';

export interface SocioSolicitud {
  id: string;
  source: SocioSource;
  category: SocioCategory;
  status: KybStatus;
  /** Razón social de la empresa, o el nombre de la persona si es independiente. */
  name: string;
  contactName: string;
  email: string;
  phone: string;
  /** Solo las altas lo traen; el registro independiente no pide RUT de empresa. */
  rut: string | null;
  website: string | null;
  coverage: string | null;
  regions: string[];
  message: string | null;
  /** Puntaje del motor; `null` mientras no haya evaluación del registro o del alta. */
  score: number | null;
  panelEnabled: boolean;
  createdAt: string;
}

/**
 * Los caminos de «Publicar» que son un socio.
 *
 * `propuestas` es el propietario que pide a los socios que le compitan por su
 * inmueble: no es un socio y vive en la sección de leads. Está en esta lista
 * —y no al revés— porque es la misma regla la que arma la bandeja y la que
 * cuenta el badge del menú: si el badge contara todo, «Solicitudes» avisaría
 * de propietarios que no están en la pantalla.
 */
export const SOCIO_SOLICITUD_KINDS = ['corredora', 'inmobiliaria', 'agente'] as const;

/** ¿Esta solicitud de «Publicar» es de un socio —o del propietario de un inmueble? */
export function isSocioKind(kind: SolicitudKind): kind is (typeof SOCIO_SOLICITUD_KINDS)[number] {
  return (SOCIO_SOLICITUD_KINDS as readonly string[]).includes(kind);
}

/** ¿Esta solicitud de «Publicar» va al panel de socios y no a los leads? */
export function isSocioSolicitud(solicitud: Solicitud): boolean {
  return isSocioKind(solicitud.kind);
}

/**
 * Id del alta creada desde este registro, si ya existe.
 *
 * Vive acá —y no en `socioAltaBridge`— porque el panel lo necesita en el
 * cliente: el puente importa el store, que usa `next/headers`, y un componente
 * de cliente no puede cargarlo. La lectura del `payload` es pura.
 */
export function solicitudAltaId(solicitud: Solicitud): string | null {
  const value = solicitud.payload?.[SOLICITUD_REVIEW_KEYS.alta];
  return typeof value === 'string' && value ? value : null;
}

/**
 * Puntaje con el que se evaluó el registro, si ya se evaluó.
 *
 * Vive en el `payload` porque la tabla de solicitudes no tiene columna de
 * puntaje. Se lee sin `as` a ciegas: un registro sin evaluar —o con un valor
 * raro de una versión anterior— devuelve `null`, que es «todavía no hay», no un
 * cero. Lo usan la tarjeta del tablero y el puente que crea el alta.
 */
export function solicitudScore(solicitud: Solicitud): number | null {
  const evaluation = solicitud.payload?.[SOLICITUD_REVIEW_KEYS.evaluation];
  if (!evaluation || typeof evaluation !== 'object' || Array.isArray(evaluation)) return null;
  const score = (evaluation as { score?: unknown }).score;
  return typeof score === 'number' && Number.isFinite(score) ? score : null;
}

/** Registros que el tablero debe mostrar como su alta (ya convertidos). */
export function convertedSolicitudIds(solicitudes: readonly Solicitud[]): Set<string> {
  return new Set(
    solicitudes
      .filter((solicitud) => solicitudAltaId(solicitud) !== null)
      .map((solicitud) => solicitud.id)
  );
}

function categoryFromRegistrationKind(kind: string | null): SocioCategory {
  // `agente` entra explícito: es la categoría que gana un alta creada desde el
  // registro de un profesional independiente. Sin este caso, la conversión lo
  // mostraría como «Empresa sin tipo».
  return kind === 'corredora' || kind === 'inmobiliaria' || kind === 'agente' ? kind : 'empresa';
}

export function socioFromApplication(application: KybApplication): SocioSolicitud {
  return {
    id: application.id,
    source: 'alta',
    category: categoryFromRegistrationKind(application.registrationKind),
    status: application.status,
    name: application.legalName,
    contactName: application.contactName,
    email: application.email,
    phone: application.phone,
    rut: application.rut,
    website: application.website,
    coverage: application.coverage,
    regions: application.regions,
    message: application.message,
    score: application.score,
    panelEnabled: application.panelEnabled,
    createdAt: application.createdAt,
  };
}

/**
 * Una solicitud de «Publicar» vista como socio.
 *
 * Solo se llama con un profesional independiente: los demás caminos no son socios y filtrarlos
 * acá evita que un propietario termine en el tablero si alguien cambia el
 * filtro de la página.
 */
export function socioFromSolicitud(solicitud: Solicitud): SocioSolicitud {
  return {
    id: solicitud.id,
    source: 'registro',
    // La categoría sale del camino y no de un valor fijo: una corredora que se
    // registró desde «Publicar» es una corredora, no un profesional.
    category: isSocioKind(solicitud.kind) ? solicitud.kind : 'agente',
    // Un registro de socio siempre está en un estado KYB; los estados de
    // propietario no llegan acá porque `buildSocios` filtra por `kind`.
    status: isKybStatus(solicitud.status) ? solicitud.status : 'Recibida',
    name: solicitud.name,
    contactName: solicitud.name,
    email: solicitud.email,
    phone: solicitud.phone,
    rut: null,
    website: null,
    coverage: typeof solicitud.payload?.coverage === 'string' ? solicitud.payload.coverage : null,
    regions: Array.isArray(solicitud.payload?.regions) ? (solicitud.payload.regions as string[]) : [],
    message: solicitud.message,
    // El registro sí se evalúa: sin esto el tablero mostraba «Sin puntaje» en
    // tarjetas que tenían su evaluación guardada en el payload.
    score: solicitudScore(solicitud),
    panelEnabled: false,
    createdAt: solicitud.createdAt,
  };
}

function timestamp(iso: string): number {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
}

/**
 * Días desde que se abrió la solicitud.
 *
 * El tablero mostraba la fecha, no la antigüedad: con veinte tarjetas nadie
 * resta fechas de cabeza, y lo que se quedó quieto no se veía. Un dato derivado
 * y no una columna: se calcula al leer y no puede quedar desactualizado.
 */
export function daysOpen(createdAt: string, now: Date = new Date()): number {
  const start = timestamp(createdAt);
  if (!start) return 0;
  return Math.max(0, Math.floor((now.getTime() - start) / (24 * 60 * 60 * 1000)));
}

/**
 * Las dos fuentes en una lista, de la más reciente a la más vieja.
 *
 * El desempate es el `id`: dos solicitudes creadas en el mismo segundo —lo que
 * pasa en una prueba— no pueden cambiar de orden entre dos renders, o React
 * vuelve a montar las tarjetas y el campo que se estaba escribiendo se pierde.
 */
export function buildSocios(
  applications: readonly KybApplication[],
  solicitudes: readonly Solicitud[]
): SocioSolicitud[] {
  const socios = [
    ...applications.map(socioFromApplication),
    ...solicitudes.filter(isSocioSolicitud).map(socioFromSolicitud),
  ];

  return socios.sort((a, b) => {
    const byDate = timestamp(b.createdAt) - timestamp(a.createdAt);
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
}

export type SocioFilter = 'todas' | SocioCategory;

/** Conteo por categoría, con los ceros incluidos: los chips siempre son los mismos. */
export function socioCounts(socios: readonly SocioSolicitud[]): Record<SocioFilter, number> {
  const counts: Record<SocioFilter, number> = {
    todas: socios.length,
    corredora: 0,
    inmobiliaria: 0,
    agente: 0,
    empresa: 0,
  };

  for (const socio of socios) counts[socio.category] += 1;

  return counts;
}
