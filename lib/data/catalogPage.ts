/**
 * Acceso al RPC `search_properties_catalog` (migración 0037): la página ya
 * filtrada y los contadores que muestra la UI, calculados en la base.
 *
 * Compartido por `/api/properties` (búsqueda completa) y `app/page.tsx`
 * (primeras 6 tarjetas del carrusel destacado) para que ambos pidan lo mismo
 * con los mismos parámetros.
 */

export interface CatalogPageParams {
  operation: string;
  propertyType: string;
  searchQuery: string;
  region: string;
  commune: string;
  minPrice: number | null;
  maxPrice: number | null;
  minBedrooms: number | null;
  minBathrooms: number | null;
  minPrivates: number | null;
  newPropertyType: string | null;
  partnerId: string | null;
  page: number;
  limit: number;
}

/** Respuesta del RPC: página filtrada + contadores. */
export interface CatalogPage {
  data: Record<string, unknown>[];
  total: number;
  /** Filas del recuadro chileno sin filtros: distingue «base vacía» de «sin resultados». */
  catalog_size: number;
  category_counts: Record<string, number>;
  operation_counts: { for_sale: number; for_rent: number };
  commune_counts: Record<string, number>;
}

/**
 * Valida la forma del JSON del RPC.
 *
 * La base puede tener la función vieja (o no tenerla): en ese caso llega un
 * error de PostgREST o un arreglo de filas, y esta comprobación manda la
 * petición al camino anterior en vez de romper. `catalog_size` es obligatorio
 * porque sin él no se puede distinguir una base vacía de una búsqueda sin
 * resultados.
 */
function asCatalogPage(value: unknown): CatalogPage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const page = value as Partial<CatalogPage>;
  if (
    !Array.isArray(page.data) ||
    typeof page.total !== 'number' ||
    typeof page.catalog_size !== 'number'
  ) {
    return null;
  }
  return {
    data: page.data,
    total: page.total,
    catalog_size: page.catalog_size,
    category_counts: page.category_counts ?? {},
    operation_counts: page.operation_counts ?? { for_sale: 0, for_rent: 0 },
    commune_counts: page.commune_counts ?? {},
  };
}

/**
 * Camino rápido: filtrado, contadores y paginación en la base.
 *
 * Devuelve `null` cuando el RPC no existe todavía o responde algo inesperado;
 * el llamador cae entonces al camino anterior. Ese fallback es deliberado: el
 * código puede desplegarse antes que la migración y el buscador sigue andando.
 */
export async function fetchCatalogPage(params: CatalogPageParams): Promise<CatalogPage | null> {
  try {
    const { createPublicClient } = await import('@/lib/supabase/server');
    const supabase = createPublicClient();
    const { data, error } = await supabase.rpc('search_properties_catalog', {
      p_operation: params.operation,
      p_property_type: params.propertyType,
      p_search: params.searchQuery,
      p_region: params.region,
      p_commune: params.commune,
      p_min_price: params.minPrice,
      p_max_price: params.maxPrice,
      p_min_bedrooms: params.minBedrooms,
      p_min_bathrooms: params.minBathrooms,
      p_min_privates: params.minPrivates,
      p_new_property_type: params.newPropertyType,
      p_partner_id: params.partnerId,
      p_page: params.page,
      p_limit: params.limit,
    });
    if (error) return null;
    return asCatalogPage(data);
  } catch {
    // Función ausente, red caída o respuesta rara: camino anterior.
    return null;
  }
}
