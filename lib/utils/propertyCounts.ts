import type { PropertyType } from '@/lib/types/property';

/**
 * Contadores por categoría en cero: la base de los contadores del buscador
 * cuando todavía no hay datos. Vive en un módulo propio (sin catálogo ni React)
 * para compartirlo la portada (servidor y cliente) sin duplicar la lista.
 */
export const DEFAULT_CATEGORY_COUNTS: Record<PropertyType, number> = {
  all: 0,
  apartment: 0,
  house: 0,
  premium: 0,
  parcel: 0,
  office: 0,
  land: 0,
  parking: 0,
  local: 0,
  warehouse: 0,
};
