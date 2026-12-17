/**
 * Solicitudes del botón «Publicar».
 *
 * Cuatro caminos, una misma fila:
 *
 * - `propuestas`: un propietario sin corredora pide recibir propuestas de
 *   corredoras verificadas, que compiten por publicar su propiedad. La clave
 *   interna dice lo mismo que la pantalla («recibir propuestas») desde la
 *   migración `0021`, que renombró el antiguo `licitacion`.
 * - `corredora` / `inmobiliaria`: una empresa pide su registro.
 * - `agente`: un corredor que opera por cuenta propia, sin empresa. No se le
 *   pide razón social ni cargo porque no factura: emite boleta de honorarios
 *   con su RUT de persona natural.
 *
 * Lo común —contacto, consentimiento, estado— vive en columnas; lo propio de
 * cada camino vive en `payload`. Así los formularios de empresa pueden crecer
 * sin una migración por campo, que es justo lo que se está definiendo todavía.
 *
 * Este módulo es puro: lo usan el formulario, la API y el panel, y se prueba sin
 * Supabase ni React. La API vuelve a validar aunque el navegador ya lo haya
 * hecho; el cliente se puede saltar.
 */

import { CHILE_REGIONS } from '@/lib/data/chileLocations';
import {
  KYB_STATUSES,
  KYB_STATUS_LABELS,
  isKybStatus,
  type KybStatus,
} from '@/lib/kyb/status';
import { isValidRol, ROL_MAX_LENGTH } from '@/lib/utils/rol';
import { normalizeRut } from '@/lib/utils/rut';

export type SolicitudKind = 'propuestas' | 'corredora' | 'inmobiliaria' | 'agente';

/**
 * Los cuatro caminos de «Publicar».
 *
 * Es la misma lista que acepta el CHECK de `solicitudes.kind` (migración
 * `0021`) y la política de INSERT, que la vuelve a validar en el servidor. Si
 * se agrega o renombra un camino hay que mover los tres lugares en la misma
 * migración —el CHECK, la política y esta lista— o la API aceptaría un `kind`
 * que la tabla rechaza.
 */
export const SOLICITUD_KINDS: readonly SolicitudKind[] = [
  'propuestas',
  'corredora',
  'inmobiliaria',
  'agente',
];

/**
 * Alcance geográfico del registro: en todo Chile o en regiones concretas.
 *
 * Reemplaza a la pareja región/comuna del registro de empresas y agentes. Lo
 * que el equipo necesita para asignar trabajo no es la comuna de una oficina,
 * sino dónde opera la corredora: si es nacional, o en qué regiones trabaja.
 */
export type SolicitudCoverage = 'nacional' | 'regional';

export const SOLICITUD_COVERAGES: readonly SolicitudCoverage[] = ['nacional', 'regional'];

export const SOLICITUD_COVERAGE_LABELS: Record<SolicitudCoverage, string> = {
  nacional: 'Nacional',
  regional: 'Regional',
};

/** Nombres válidos de región, los mismos del selector del formulario. */
const SOLICITUD_REGION_NAMES = new Set(CHILE_REGIONS.map((region) => region.name));

/** Minúsculas, sin tildes y sin espacios dobles, para comparar nombres de lugar. */
function normalizePlaceName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Regiones y sus comunas, con nombre tal como lo muestra la ficha y su forma
 * normalizada para comparar lo que escribió la persona.
 */
const REGION_CATALOG = CHILE_REGIONS.map((region) => ({
  name: region.name,
  key: normalizePlaceName(region.name),
  communes: region.communes.map((commune) => ({
    name: commune.name,
    key: normalizePlaceName(commune.name),
  })),
}));

/**
 * Estado de las solicitudes de socios (corredora, inmobiliaria, profesional).
 *
 * Es el del alta de empresas: `lib/kyb/status.ts` es la única fuente y este
 * módulo no la copia. La bandeja de socios mueve el estado a mano y sin
 * reglas; el alta es la que las exige porque cada movimiento suyo dispara
 * correos y tokens.
 */
export type SolicitudStatus = KybStatus;

export const SOLICITUD_STATUSES: readonly SolicitudStatus[] = KYB_STATUSES;

/**
 * Estados propios del propietario que pide propuestas.
 *
 * Un pedido de propietario no es el alta de un socio: no se evalúa con el
 * motor KYB ni pasa por «Calificado», «Propuesta comercial» ni «Alta». Su
 * recorrido es el de un lead de captación: entró, se revisa, se publica a las
 * corredoras (cuando exista el flujo de licitación), recibe propuestas, se
 * adjudica o se cierra.
 */
export type PropuestaStatus =
  | 'Recibida'
  | 'En_Revision'
  | 'Publicada'
  | 'Con_Propuestas'
  | 'Adjudicada'
  | 'Cerrada'
  | 'Rechazada';

export const PROPUESTA_STATUSES: readonly PropuestaStatus[] = [
  'Recibida',
  'En_Revision',
  'Publicada',
  'Con_Propuestas',
  'Adjudicada',
  'Cerrada',
  'Rechazada',
];

export const PROPUESTA_STATUS_LABELS: Record<PropuestaStatus, string> = {
  Recibida: 'Recibida',
  En_Revision: 'En revisión',
  Publicada: 'Publicada',
  Con_Propuestas: 'Con propuestas',
  Adjudicada: 'Adjudicada',
  Cerrada: 'Cerrada',
  Rechazada: 'Rechazada',
};

/** Estados en los que una solicitud de propietario sigue viva (no duplicar). */
export const PROPUESTA_ACTIVE_STATUSES: readonly PropuestaStatus[] = [
  'Recibida',
  'En_Revision',
  'Publicada',
  'Con_Propuestas',
];

export function isPropuestaStatus(value: unknown): value is PropuestaStatus {
  return typeof value === 'string' && (PROPUESTA_STATUSES as readonly string[]).includes(value);
}

/** Estado de cualquier solicitud de «Publicar» (socio o propietario). */
export type AnySolicitudStatus = SolicitudStatus | PropuestaStatus;

export function isAnySolicitudStatus(value: unknown): value is AnySolicitudStatus {
  return isKybStatus(value) || isPropuestaStatus(value);
}

/** Operación de la propiedad que se ofrece a las corredoras. */
export type SolicitudOperation = 'sale' | 'rent';

export const SOLICITUD_OPERATIONS: readonly SolicitudOperation[] = ['sale', 'rent'];

/**
 * Tipos de propiedad que acepta la solicitud de propietario. Es el mismo
 * vocabulario de las publicaciones (`PropertyType`), sin `all`: acá se describe
 * una propiedad real.
 */
export type SolicitudPropertyType =
  | 'apartment'
  | 'house'
  | 'office'
  | 'local'
  | 'land'
  | 'parcel'
  | 'warehouse'
  | 'parking';

export const SOLICITUD_PROPERTY_TYPES: readonly SolicitudPropertyType[] = [
  'apartment',
  'house',
  'office',
  'local',
  'land',
  'parcel',
  'warehouse',
  'parking',
];

export const SOLICITUD_PROPERTY_TYPE_LABELS: Record<SolicitudPropertyType, string> = {
  apartment: 'Departamento',
  house: 'Casa',
  office: 'Oficina',
  local: 'Local comercial',
  land: 'Terreno',
  parcel: 'Parcela',
  warehouse: 'Bodega',
  parking: 'Estacionamiento',
};

export const SOLICITUD_STATUS_LABELS: Record<SolicitudStatus, string> = KYB_STATUS_LABELS;

/** Urgencia declarada por el propietario para vender o arrendar. */
export type SolicitudUrgency = 'inmediata' | '3_meses' | '6_meses' | 'sin_apuro';

export const SOLICITUD_URGENCIES: readonly SolicitudUrgency[] = [
  'inmediata',
  '3_meses',
  '6_meses',
  'sin_apuro',
];

export const SOLICITUD_URGENCY_LABELS: Record<SolicitudUrgency, string> = {
  inmediata: 'Inmediata',
  '3_meses': 'Dentro de 3 meses',
  '6_meses': 'Dentro de 6 meses',
  sin_apuro: 'Sin apuro',
};

/** Campos que llegan del navegador. Todos son `unknown` hasta validarlos. */
export interface SolicitudInput {
  kind?: unknown;
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  company?: unknown;
  message?: unknown;
  consent?: unknown;
  // Propietario que busca propuestas
  operation?: unknown;
  property_type?: unknown;
  region?: unknown;
  commune?: unknown;
  expected_price?: unknown;
  address?: unknown;
  /** ROL de propiedad (SII): identifica el inmueble de la solicitud. */
  rol?: unknown;
  /** Urgencia declarada: inmediata, 3 meses, 6 meses o sin apuro. */
  urgency?: unknown;
  /** Características opcionales de la propiedad, útiles para las propuestas. */
  bedrooms?: unknown;
  bathrooms?: unknown;
  built_area?: unknown;
  parking?: unknown;
  /** Enlace a fotos de la propiedad (opcional). */
  photos_url?: unknown;
  /** Autorización explícita para compartir los datos con corredoras verificadas. */
  shareConsent?: unknown;
  // Registro de empresa o agente
  rut?: unknown;
  role?: unknown;
  website?: unknown;
  /** Declaración opcional del profesional independiente: «no tengo sitio». */
  hasWebsite?: unknown;
  /** Declaración opcional: «el correo es personal, no de la empresa». */
  hasCompanyEmail?: unknown;
  /** `nacional` o `regional`; obligatorio en corredora, inmobiliaria y agente. */
  coverage?: unknown;
  /** Nombres de región cuando el alcance es regional. */
  regions?: unknown;
}

/**
 * Valores JSON-safe que se guardan en `payload`.
 *
 * Además de los campos de cada camino —texto, monto y listas— acá vive el
 * resultado de la evaluación automática (`solicitud_evaluation`), las
 * respuestas de cada ronda y el hash del token con el que se responden. Son
 * objetos y listas de objetos, por eso el tipo es `unknown`: la forma concreta
 * la fijan quien escribe y quien lee, no la columna.
 */
export type SolicitudPayload = Record<string, unknown>;

export interface NormalizedSolicitud {
  kind: SolicitudKind;
  name: string;
  email: string;
  phone: string;
  company: string | null;
  message: string | null;
  payload: SolicitudPayload;
  consent: true;
}

export interface SolicitudRow {
  id: string;
  kind: string;
  name: string;
  email: string;
  phone: string;
  company: string | null;
  message: string | null;
  payload: unknown;
  consent: boolean;
  status: string;
  created_at: string;
}

export interface Solicitud {
  id: string;
  kind: SolicitudKind;
  name: string;
  email: string;
  phone: string;
  company: string | null;
  message: string | null;
  payload: SolicitudPayload;
  status: AnySolicitudStatus;
  createdAt: string;
}

export const SOLICITUD_COLUMNS =
  'id, kind, name, email, phone, company, message, payload, consent, status, created_at';

export const SOLICITUD_LIMITS = {
  name: 120,
  email: 200,
  phone: 40,
  company: 160,
  message: 1200,
  region: 80,
  commune: 80,
  address: 300,
  rol: ROL_MAX_LENGTH,
  photos_url: 500,
  website: 300,
  rut: 20,
  role: 80,
} as const;

export type SolicitudValidation =
  | { ok: true; solicitud: NormalizedSolicitud }
  | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** ¿Es uno de los cuatro caminos de «Publicar»? */
export function isSolicitudKind(value: unknown): value is SolicitudKind {
  return typeof value === 'string' && (SOLICITUD_KINDS as readonly string[]).includes(value);
}

/** ¿Es uno de los cuatro estados del ciclo de revisión? */
export function isSolicitudStatus(value: unknown): value is SolicitudStatus {
  return typeof value === 'string' && (SOLICITUD_STATUSES as readonly string[]).includes(value);
}

/** ¿Es un alcance geográfico válido? */
export function isSolicitudCoverage(value: unknown): value is SolicitudCoverage {
  return typeof value === 'string' && (SOLICITUD_COVERAGES as readonly string[]).includes(value);
}

/**
 * Tope de longitud del id de una solicitud.
 *
 * En producción es un uuid (36 caracteres); en desarrollo sin Supabase los ids
 * son `memoria-1`, `memoria-2`… El alfabeto es el mismo de los ids del catálogo,
 * así que un valor raro no llega a la consulta.
 */
export const SOLICITUD_ID_MAX_LENGTH = 120;

const SOLICITUD_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Valida el cambio que manda el panel: estado, nota o responsable.
 *
 * Es la puerta de la API, no del formulario: el estado solo puede ser uno de
 * los del `CHECK` de la tabla (el tipo de solicitud decide cuál lista aplica) y
 * el id solo puede tener forma de id. La nota y el responsable son del lead de
 * propietario; se validan acá para no guardar texto sin tope en el `payload`.
 */
export interface NormalizedSolicitudPatch {
  id: string;
  status?: AnySolicitudStatus;
  /** Nota interna del equipo (nunca se muestra al propietario). */
  note?: string;
  /** Responsable del equipo asignado; `null` limpia la asignación. */
  assignedTo?: string | null;
}

export const SOLICITUD_NOTE_MAX_LENGTH = 2000;
export const SOLICITUD_ASSIGNEE_MAX_LENGTH = 120;

export function normalizeSolicitudPatch(input: {
  id?: unknown;
  status?: unknown;
  note?: unknown;
  assignedTo?: unknown;
}): ({ ok: true } & NormalizedSolicitudPatch) | { ok: false; error: string } {
  const id = text(input.id);
  if (!id) return { ok: false, error: 'Falta la solicitud que se quiere actualizar.' };
  if (id.length > SOLICITUD_ID_MAX_LENGTH || !SOLICITUD_ID_PATTERN.test(id)) {
    return { ok: false, error: 'La solicitud indicada no es válida.' };
  }

  let status: AnySolicitudStatus | undefined;
  if (input.status !== undefined && input.status !== null && input.status !== '') {
    if (!isAnySolicitudStatus(input.status)) {
      return { ok: false, error: 'El estado indicado no es válido.' };
    }
    status = input.status;
  }

  let note: string | undefined;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') {
      return { ok: false, error: 'La nota no es válida.' };
    }
    const trimmed = input.note.trim();
    if (trimmed) {
      if (trimmed.length > SOLICITUD_NOTE_MAX_LENGTH) {
        return { ok: false, error: `La nota es demasiado larga (máximo ${SOLICITUD_NOTE_MAX_LENGTH} caracteres).` };
      }
      note = trimmed;
    }
  }

  let assignedTo: string | null | undefined;
  if (input.assignedTo !== undefined && input.assignedTo !== null) {
    if (typeof input.assignedTo !== 'string') {
      return { ok: false, error: 'El responsable no es válido.' };
    }
    const trimmed = input.assignedTo.trim();
    if (trimmed.length > SOLICITUD_ASSIGNEE_MAX_LENGTH) {
      return { ok: false, error: 'El responsable es demasiado largo.' };
    }
    assignedTo = trimmed || null;
  } else if (input.assignedTo === null) {
    assignedTo = null;
  }

  if (status === undefined && note === undefined && assignedTo === undefined) {
    return { ok: false, error: 'Indica el estado o el cambio que quieres guardar.' };
  }

  return {
    ok: true,
    id,
    ...(status !== undefined ? { status } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(assignedTo !== undefined ? { assignedTo } : {}),
  };
}

/** Texto recortado; cualquier cosa que no sea string queda vacía. */
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Texto opcional: vacío o demasiado largo se rechaza con un mensaje concreto. */
function optionalText(
  value: unknown,
  limit: number,
  label: string
): { ok: true; value: string | null } | { ok: false; error: string } {
  const valueText = text(value);
  if (!valueText) return { ok: true, value: null };
  if (valueText.length > limit) return { ok: false, error: `${label} es demasiado largo.` };
  return { ok: true, value: valueText };
}

function requiredText(
  value: unknown,
  limit: number,
  label: string,
  min = 1
): { ok: true; value: string } | { ok: false; error: string } {
  const valueText = text(value);
  if (valueText.length < min) return { ok: false, error: `${label} es obligatorio.` };
  if (valueText.length > limit) return { ok: false, error: `${label} es demasiado largo.` };
  return { ok: true, value: valueText };
}

/** Número opcional de una propiedad: vacío es `null`, fuera de rango es error. */
function optionalNumber(
  value: unknown,
  options: { min: number; max: number; integer?: boolean; label: string }
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string' && typeof value !== 'number') {
    return { ok: false, error: `${options.label} no es válido.` };
  }
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '') return { ok: true, value: null };
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < options.min || parsed > options.max) {
    return { ok: false, error: `${options.label} no es válido.` };
  }
  if (options.integer && !Number.isInteger(parsed)) {
    return { ok: false, error: `${options.label} debe ser un número entero.` };
  }
  return { ok: true, value: parsed };
}

/**
 * Valida y normaliza una solicitud.
 *
 * El `kind` decide qué campos son obligatorios: una solicitud de propietario
 * sin comuna no sirve para asignar corredoras, y una empresa sin nombre no se
 * puede verificar.
 * Los campos opcionales vacíos se guardan como `null`, no como `''`, para que el
 * panel distinga «no lo dejó» de «lo dejó en blanco».
 */
export function normalizeSolicitud(input: SolicitudInput): SolicitudValidation {
  if (!isSolicitudKind(input.kind)) {
    return { ok: false, error: 'Tipo de solicitud inválido.' };
  }
  const kind = input.kind;

  const name = requiredText(input.name, SOLICITUD_LIMITS.name, 'El nombre', 2);
  if (!name.ok) return name;

  const email = requiredText(input.email, SOLICITUD_LIMITS.email, 'El correo', 5);
  if (!email.ok) return email;
  if (!EMAIL_RE.test(email.value)) {
    return { ok: false, error: 'El correo no tiene un formato válido.' };
  }

  const phone = requiredText(input.phone, SOLICITUD_LIMITS.phone, 'El teléfono', 6);
  if (!phone.ok) return phone;
  // Un teléfono con seis letras no es un teléfono: se exigen dígitos y se
  // admiten los separadores habituales (+56 9 1234 5678).
  const digits = phone.value.replace(/\D/g, '');
  if (digits.length < 6 || !/^[+()\d\s.-]+$/.test(phone.value)) {
    return { ok: false, error: 'El teléfono no tiene un formato válido.' };
  }

  // En una solicitud de propietario el detalle también es obligatorio: el equipo necesita
  // saber el estado y la urgencia para preparar la invitación a corredoras.
  // En un registro de empresa sigue siendo un comentario libre.
  const message =
    kind === 'propuestas'
      ? requiredText(input.message, SOLICITUD_LIMITS.message, 'El mensaje', 10)
      : optionalText(input.message, SOLICITUD_LIMITS.message, 'El mensaje');
  if (!message.ok) return message;

  if (input.consent !== true) {
    return { ok: false, error: 'Debes aceptar la política de privacidad.' };
  }

  if (kind === 'propuestas') {
    const operation = text(input.operation);
    if (!(SOLICITUD_OPERATIONS as readonly string[]).includes(operation)) {
      return { ok: false, error: 'Indica si la propiedad es para venta o arriendo.' };
    }

    const propertyType = text(input.property_type);
    if (!(SOLICITUD_PROPERTY_TYPES as readonly string[]).includes(propertyType)) {
      return { ok: false, error: 'Selecciona el tipo de propiedad.' };
    }

    const region = requiredText(input.region, SOLICITUD_LIMITS.region, 'La región', 2);
    if (!region.ok) return region;

    // La región tiene que ser una de las de Chile y la comuna tiene que
    // pertenecer a esa región. Antes bastaba con dos letras: «Marte» y
    // «Providencia, Magallanes» pasaban y el panel quedaba con leads sin zona
    // válida para asignar corredoras.
    const regionEntry = REGION_CATALOG.find(
      (entry) => entry.key === normalizePlaceName(region.value)
    );
    if (!regionEntry) {
      return { ok: false, error: 'Selecciona una región válida de Chile.' };
    }

    const commune = requiredText(input.commune, SOLICITUD_LIMITS.commune, 'La comuna', 2);
    if (!commune.ok) return commune;
    const communeEntry = regionEntry.communes.find(
      (entry) => entry.key === normalizePlaceName(commune.value)
    );
    if (!communeEntry) {
      return {
        ok: false,
        error: 'La comuna no pertenece a la región seleccionada.',
      };
    }

    // La dirección es obligatoria y exacta: es lo que permite ubicar el
    // inmueble y asignarle una zona, y sin ella la solicitud no se puede
    // preparar. Ya no se acepta «sector» o una referencia vaga.
    const address = requiredText(input.address, SOLICITUD_LIMITS.address, 'La dirección', 1);
    if (!address.ok) return address;
    if (address.value.length < 5) {
      return { ok: false, error: 'La dirección debe incluir calle y número.' };
    }

    // El ROL es obligatorio: identifica el inmueble sin depender de la
    // dirección y es lo que permite preparar la solicitud.
    const rol = requiredText(input.rol, SOLICITUD_LIMITS.rol, 'El ROL', 1);
    if (!rol.ok) return rol;
    if (!isValidRol(rol.value)) {
      return { ok: false, error: 'ROL inválido (ej: 15234-67).' };
    }

    let expectedPrice: number | null = null;
    // El formulario puede mandar la cadena del input o un número ya convertido;
    // aceptar las dos evita que un precio válido se guarde como «a convenir».
    if (
      input.expected_price !== undefined &&
      input.expected_price !== null &&
      typeof input.expected_price !== 'string' &&
      typeof input.expected_price !== 'number'
    ) {
      return { ok: false, error: 'El precio esperado no es válido.' };
    }
    const rawPrice =
      typeof input.expected_price === 'number'
        ? String(input.expected_price)
        : text(input.expected_price);
    if (!rawPrice) {
      return { ok: false, error: 'El precio esperado es obligatorio.' };
    }
    const parsed = Number(rawPrice);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1_000_000_000_000) {
      return { ok: false, error: 'El precio esperado no es válido.' };
    }
    expectedPrice = Math.round(parsed);

    // Datos que ayudan a una corredora a evaluar el inmueble y a preparar una
    // propuesta seria. Los numéricos son opcionales: un propietario puede no
    // saber los metros exactos y no se le bloquea la solicitud por eso.
    const urgency = text(input.urgency);
    if (!(SOLICITUD_URGENCIES as readonly string[]).includes(urgency)) {
      return { ok: false, error: 'Indica cuándo quieres vender o arrendar la propiedad.' };
    }

    const bedrooms = optionalNumber(input.bedrooms, {
      min: 0,
      max: 50,
      integer: true,
      label: 'La cantidad de dormitorios',
    });
    if (!bedrooms.ok) return bedrooms;

    const bathrooms = optionalNumber(input.bathrooms, {
      min: 0,
      max: 50,
      label: 'La cantidad de baños',
    });
    if (!bathrooms.ok) return bathrooms;

    const builtArea = optionalNumber(input.built_area, {
      min: 1,
      max: 1_000_000,
      label: 'La superficie',
    });
    if (!builtArea.ok) return builtArea;

    const parking = optionalNumber(input.parking, {
      min: 0,
      max: 100,
      integer: true,
      label: 'La cantidad de estacionamientos',
    });
    if (!parking.ok) return parking;

    const photosUrl = optionalText(
      input.photos_url,
      SOLICITUD_LIMITS.photos_url,
      'El enlace a fotos'
    );
    if (!photosUrl.ok) return photosUrl;
    if (photosUrl.value && !/^https?:\/\/\S+$/i.test(photosUrl.value)) {
      return { ok: false, error: 'El enlace a fotos debe empezar con http:// o https://.' };
    }

    // La landing promete compartir la ficha con corredoras verificadas: eso
    // exige una autorización explícita, separada de la de Rix7 para contactar.
    if (input.shareConsent !== true) {
      return {
        ok: false,
        error: 'Debes autorizar que compartamos los datos de tu propiedad con corredoras verificadas.',
      };
    }

    return {
      ok: true,
      solicitud: {
        kind,
        name: name.value,
        email: email.value,
        phone: phone.value,
        company: null,
        message: message.value,
        payload: {
          operation,
          property_type: propertyType,
          region: regionEntry.name,
          commune: communeEntry.name,
          expected_price: expectedPrice,
          address: address.value,
          rol: rol.value,
          urgency,
          ...(bedrooms.value !== null ? { bedrooms: bedrooms.value } : {}),
          ...(bathrooms.value !== null ? { bathrooms: bathrooms.value } : {}),
          ...(builtArea.value !== null ? { built_area: builtArea.value } : {}),
          ...(parking.value !== null ? { parking: parking.value } : {}),
          ...(photosUrl.value ? { photos_url: photosUrl.value } : {}),
          shareConsent: true,
        },
        consent: true,
      },
    };
  }

  // El agente no tiene empresa que declarar: `company` es opcional y casi
  // siempre termina en `null`. No se le pide razón social ni boleta de
  // actividad porque no factura — emite boleta de honorarios con su RUT de
  // persona natural—; si igual deja un nombre comercial, se guarda tal cual.
  const company =
    kind === 'agente'
      ? optionalText(input.company, SOLICITUD_LIMITS.company, 'El nombre de la empresa')
      : requiredText(input.company, SOLICITUD_LIMITS.company, 'El nombre de la empresa', 2);
  if (!company.ok) return company;

  // El RUT dejó de ser opcional: identifica a la empresa —o a la persona, en
  // el caso del agente— y es lo que permite acreditar el registro. Se valida
  // con módulo 11 y se guarda en forma canónica, no como lo escribió cada uno.
  const rut = requiredText(input.rut, SOLICITUD_LIMITS.rut, 'El RUT', 8);
  if (!rut.ok) return rut;

  const normalizedRut = normalizeRut(rut.value);
  if (!normalizedRut) {
    return {
      ok: false,
      error: 'RUT inválido: revisa el dígito verificador (ej: 76.123.456-0).',
    };
  }

  const role = optionalText(input.role, SOLICITUD_LIMITS.role, 'El cargo');
  if (!role.ok) return role;

  // Alcance en vez de una comuna: lo que importa para asignar solicitudes es
  // si trabaja en todo Chile o solo en algunas regiones.
  if (!isSolicitudCoverage(input.coverage)) {
    return { ok: false, error: 'Indica si tu alcance es nacional o regional.' };
  }
  const coverage = input.coverage;

  let regions: string[] = [];
  if (coverage === 'regional') {
    if (!Array.isArray(input.regions)) {
      return { ok: false, error: 'Selecciona al menos una región donde trabajas.' };
    }

    const selected = new Set<string>();
    for (const value of input.regions) {
      const name = text(value);
      if (!SOLICITUD_REGION_NAMES.has(name)) {
        return { ok: false, error: 'Una de las regiones seleccionadas no es válida.' };
      }
      selected.add(name);
    }

    if (selected.size === 0) {
      return { ok: false, error: 'Selecciona al menos una región donde trabajas.' };
    }

    // Orden alfabético y sin repetidos: el panel y el correo muestran siempre
    // la misma lista, sin importar el orden en que se marcaron las casillas.
    regions = Array.from(selected).sort((a, b) => a.localeCompare(b, 'es-CL'));
  }

  const website = optionalText(input.website, SOLICITUD_LIMITS.website, 'El sitio web');
  if (!website.ok) return website;
  if (website.value && !/^https?:\/\/\S+$/i.test(website.value)) {
    return { ok: false, error: 'El sitio web debe empezar con http:// o https://.' };
  }

  // Declaraciones del profesional independiente. No son obligatorias —un agente
  // puede o no tener sitio y correo corporativo—, pero sí cuentan: el motor
  // distingue «no lo llenó» de «no lo tiene», y eso mueve el puntaje.
  const hasWebsite = input.hasWebsite === true ? true : input.hasWebsite === false ? false : null;
  const hasCompanyEmail =
    input.hasCompanyEmail === true ? true : input.hasCompanyEmail === false ? false : null;

  if (hasWebsite === false && website.value) {
    return { ok: false, error: 'Declaraste no tener sitio web, pero enviaste una dirección.' };
  }
  if (hasWebsite === true && !website.value) {
    return { ok: false, error: 'Indica el sitio web o marca que no tienes.' };
  }

  return {
    ok: true,
    solicitud: {
      kind,
      name: name.value,
      email: email.value,
      phone: phone.value,
      company: company.value,
      message: message.value,
      payload: {
        rut: normalizedRut,
        role: role.value,
        coverage,
        regions,
        website: website.value,
        // Solo se guarda lo que se respondió: `null` es «no se preguntó» y el
        // panel no debe mostrar una declaración que nadie hizo.
        ...(hasWebsite === null ? {} : { hasWebsite }),
        ...(hasCompanyEmail === null ? {} : { hasCompanyEmail }),
      },
      consent: true,
    },
  };
}

/** Fila de Supabase → objeto del panel. */
export function rowToSolicitud(row: SolicitudRow): Solicitud {
  const payload =
    row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? (row.payload as SolicitudPayload)
      : {};

  return {
    id: row.id,
    kind: isSolicitudKind(row.kind) ? row.kind : 'propuestas',
    name: row.name,
    email: row.email,
    phone: row.phone,
    company: row.company,
    message: row.message,
    payload,
    // Una fila con un estado que no está en la lista —de antes de la migración
    // `0028`, que tradujo los viejos— cae en el primero del alta, no en un
    // valor inventado. Los estados de propietario también son válidos.
    status: isAnySolicitudStatus(row.status) ? row.status : 'Recibida',
    createdAt: row.created_at,
  };
}

export function solicitudPropertyTypeLabel(value: unknown): string {
  const key = typeof value === 'string' ? value : '';
  return (SOLICITUD_PROPERTY_TYPE_LABELS as Record<string, string>)[key] ?? 'Propiedad';
}

export function solicitudOperationLabel(value: unknown): string {
  if (value === 'sale') return 'Venta';
  if (value === 'rent') return 'Arriendo';
  return '—';
}

/** Precio esperado en CLP, o `null` si no lo informó. */
export function solicitudPriceLabel(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return new Intl.NumberFormat('es-CL', {
    style: 'currency',
    currency: 'CLP',
    maximumFractionDigits: 0,
  }).format(value);
}

export interface SolicitudDetail {
  label: string;
  value: string;
}

/**
 * Detalle legible para el panel.
 *
 * Se arma desde `payload` y no desde columnas porque cada camino guarda cosas
 * distintas; así un campo nuevo aparece acá con un cambio pequeño y sin tocar
 * la tabla.
 */
export function solicitudDetails(solicitud: Solicitud): SolicitudDetail[] {
  const payload = solicitud.payload;

  if (solicitud.kind === 'propuestas') {
    const price = solicitudPriceLabel(payload.expected_price);
    const details: SolicitudDetail[] = [
      { label: 'Operación', value: solicitudOperationLabel(payload.operation) },
      { label: 'Tipo', value: solicitudPropertyTypeLabel(payload.property_type) },
      { label: 'ROL', value: payload.rol ? String(payload.rol) : '—' },
      {
        label: 'Ubicación',
        value: [payload.commune, payload.region].filter(Boolean).join(', ') || '—',
      },
      ...(payload.address ? [{ label: 'Dirección', value: String(payload.address) }] : []),
      { label: 'Precio esperado', value: price ?? 'A convenir' },
    ];

    if (typeof payload.urgency === 'string' && payload.urgency in SOLICITUD_URGENCY_LABELS) {
      details.push({
        label: 'Urgencia',
        value: SOLICITUD_URGENCY_LABELS[payload.urgency as SolicitudUrgency],
      });
    }
    if (typeof payload.bedrooms === 'number') {
      details.push({ label: 'Dormitorios', value: String(payload.bedrooms) });
    }
    if (typeof payload.bathrooms === 'number') {
      details.push({ label: 'Baños', value: String(payload.bathrooms) });
    }
    if (typeof payload.built_area === 'number') {
      details.push({ label: 'Superficie', value: `${payload.built_area} m²` });
    }
    if (typeof payload.parking === 'number') {
      details.push({ label: 'Estacionamientos', value: String(payload.parking) });
    }
    if (typeof payload.photos_url === 'string' && payload.photos_url) {
      details.push({ label: 'Fotos', value: payload.photos_url });
    }
    if (payload.shareConsent === true) {
      details.push({ label: 'Compartir con corredoras', value: 'Autorizado' });
    }

    return details;
  }

  // Los registros anteriores al alcance geográfico guardaron región y comuna;
  // se siguen mostrando para que una solicitud vieja no aparezca sin ubicación.
  const legacyLocation = [payload.commune, payload.region].filter(Boolean).join(', ');
  const coverageDetails: SolicitudDetail[] = isSolicitudCoverage(payload.coverage)
    ? [{ label: 'Alcance', value: SOLICITUD_COVERAGE_LABELS[payload.coverage] }]
    : legacyLocation
      ? [{ label: 'Ubicación', value: legacyLocation }]
      : [{ label: 'Alcance', value: '—' }];

  if (payload.coverage === 'regional' && Array.isArray(payload.regions)) {
    const regions = payload.regions.filter(
      (region): region is string => typeof region === 'string'
    );
    if (regions.length > 0) coverageDetails.push({ label: 'Regiones', value: regions.join(', ') });
  }

  // Un agente es una persona, no una empresa: sin «Empresa» ni «Cargo», que en
  // su caso serían campos vacíos permanentes. El RUT es lo que lo identifica y
  // con lo que emite la boleta de honorarios.
  if (solicitud.kind === 'agente') {
    return [
      { label: 'RUT', value: payload.rut ? String(payload.rut) : '—' },
      ...coverageDetails,
      ...(payload.website ? [{ label: 'Sitio web', value: String(payload.website) }] : []),
    ];
  }

  return [
    { label: 'Empresa', value: solicitud.company ?? '—' },
    { label: 'RUT', value: payload.rut ? String(payload.rut) : '—' },
    { label: 'Cargo', value: payload.role ? String(payload.role) : '—' },
    ...coverageDetails,
    ...(payload.website ? [{ label: 'Sitio web', value: String(payload.website) }] : []),
  ];
}
