import { Property } from '@/lib/types/property';
import { isSupabaseConfigured } from '@/lib/supabase/config';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PropertyDetailSource = 'supabase' | 'national_catalog';

export interface PropertyDetailResult {
  property: Property;
  source: PropertyDetailSource;
}

/**
 * Obtiene el detalle de una propiedad por id.
 *
 * Vive en un módulo de servidor neutral para que lo compartan tanto la route
 * `/api/properties/[id]` como la ficha (`app/properties/[id]/page.tsx`), que
 * ahora lo usa directamente en el render y así evita el viaje extra del
 * navegador hacia la API.
 *
 * Orden de resolución:
 *  1. Supabase (RPC `get_property_by_id`) si está configurado.
 *  2. Fallback: catálogo nacional en memoria.
 *  3. `null` si no existe en ninguna fuente.
 */
export async function getPropertyById(id: string): Promise<PropertyDetailResult | null> {
  if (!id) return null;

  // ═══ Intentar Supabase primero ═══
  try {
    if (isSupabaseConfigured()) {
      // Cliente sin cookies: al no usar una API dinámica, la ficha puede
      // generarse de forma estática y revalidarse (ISR) en vez de ejecutarse
      // en cada visita. La RPC es SECURITY DEFINER y la tabla tiene lectura
      // pública, así que el resultado es el mismo que con sesión.
      const { createPublicClient } = await import('@/lib/supabase/server');
      const supabase = createPublicClient();
      const { data, error } = await supabase.rpc('get_property_by_id', {
        property_id: id,
      });

      if (!error && data && data.length > 0) {
        return { property: data[0] as Property, source: 'supabase' };
      }
    }
  } catch {
    // Supabase no disponible — usar catálogo en memoria
  }

  // ═══ Fallback: catálogo nacional en memoria ═══
  const { getCatalogPropertyById } = await import('@/lib/data/propertyCatalog');
  const local = getCatalogPropertyById(id);
  if (local) {
    return { property: local, source: 'national_catalog' };
  }

  return null;
}

/**
 * Id canónico de una ficha del catálogo: si la ficha ya está cargada en
 * `public.properties` con su uuid v5, la URL legible redirige a la del uuid.
 *
 * Así una misma ficha tiene una sola dirección (SEO, analítica y vistas); si
 * la base todavía no tiene esa fila, la URL legible se sirve como siempre.
 */
export async function canonicalPropertyId(id: string): Promise<string> {
  if (!id || UUID_RE.test(id) || !isSupabaseConfigured()) return id;

  const { getCatalogPropertyById } = await import('@/lib/data/propertyCatalog');
  if (!getCatalogPropertyById(id)) return id;

  const { catalogPropertyUuid } = await import('@/lib/data/propertyRows');
  const uuid = catalogPropertyUuid(id);

  try {
    const { createPublicClient } = await import('@/lib/supabase/server');
    const supabase = createPublicClient();
    const { data, error } = await supabase.rpc('get_property_by_id', { property_id: uuid });
    if (!error && data?.length) return uuid;
  } catch {
    // Si la base no responde, la URL legible sigue resolviendo al catálogo.
  }

  return id;
}
