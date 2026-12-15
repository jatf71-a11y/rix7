import type { Metadata } from 'next';

import type { Property, PropertyType } from '@/lib/types/property';
import { normalizeProperties } from '@/lib/data/propertyNormalize';
import { ALL_PROPERTIES } from '@/lib/data/propertyCatalog';
import {
  countByCategory,
  countOperations,
  filterProperties,
} from '@/lib/data/propertyFilters';
import { fetchCatalogPage } from '@/lib/data/catalogPage';
import { DEFAULT_CATEGORY_COUNTS } from '@/lib/utils/propertyCounts';
import HomeClient from './HomeClient';

/**
 * La home era un componente de cliente sin metadata propia: heredaba el title
 * genérico del layout y no tenía canonical ni Open Graph propios (hallazgo #8).
 *
 * El componente interactivo vive en `HomeClient` y este wrapper de servidor
 * carga la metadata: es el patrón de Next para páginas cliente que necesitan
 * SEO.
 *
 * Además, este wrapper trae del servidor las 6 tarjetas del carrusel destacado
 * para que la primera imagen del hero salga pintada en el HTML y no espere al
 * fetch del cliente. El catálogo completo (hasta 2000 filas) lo pide el cliente
 * cuando el navegador queda libre.
 *
 * Leer `searchParams` vuelve la ruta dinámica: el servidor no puede responder
 * `?operation=rent` desde una página estática. El coste es la caché estática
 * de `/`; a cambio el HTML trae el hero con el contenido correcto.
 */
export const metadata: Metadata = {
  title: 'Rix7 | Propiedades en venta y arriendo en todo Chile',
  description:
    'Busca casas, departamentos, oficinas y proyectos en venta y arriendo en todo Chile. Mapa interactivo, precios en $, UF y US$, calculadora de dividendo y catálogo actualizado en tiempo real.',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'es_CL',
    siteName: 'Rix7',
    title: 'Rix7 | Propiedades en venta y arriendo en todo Chile',
    description:
      'Casas, departamentos y proyectos en venta y arriendo en todo Chile, con mapa interactivo y precios en $, UF y US$.',
    url: '/',
  },
  twitter: {
    card: 'summary',
    title: 'Rix7 | Propiedades en venta y arriendo en todo Chile',
    description:
      'Casas, departamentos y proyectos en venta y arriendo en todo Chile, con mapa interactivo.',
  },
};

type Operation = 'for_sale' | 'for_rent';

interface InitialCarousel {
  featured: Property[];
  operationCounts: { for_sale: number; for_rent: number };
  categoryCounts: Record<PropertyType, number>;
  newPropertiesCount: number;
}

/**
 * Primeras 6 propiedades del catálogo más los contadores del estado inicial,
 * con las mismas dos fuentes que `/api/properties`:
 *
 * 1. El RPC `search_properties_catalog` (`p_limit: 6`) vía `fetchCatalogPage`.
 * 2. Si la base está vacía (hoy la tabla `properties` no tiene filas y la ruta
 *    responde `source: national_catalog`), el catálogo compilado con las
 *    mismas reglas (`filterProperties`).
 *
 * Los contadores salen en el HTML para que la barra de filtros no cambie de
 * ancho cuando llega el fetch del cliente (en móvil eso agregaba una fila de
 * 50 px y movía todo el contenido: CLS +0,2456).
 */
async function fetchInitialCarousel(operation: Operation): Promise<InitialCarousel> {
  const baseParams = {
    operation,
    propertyType: 'all',
    searchQuery: '',
    region: '',
    commune: '',
    minPrice: null,
    maxPrice: null,
    minBedrooms: null,
    minBathrooms: null,
    minPrivates: null,
    partnerId: null,
    page: 1,
  };
  // Las dos consultas son independientes: en paralelo la home no paga dos
  // viajes a la base uno detrás del otro.
  const [page, proyectos] = await Promise.all([
    fetchCatalogPage({ ...baseParams, newPropertyType: null, limit: 6 }),
    // Contador de «Nuevas»: el RPC cuenta con el mismo filtro que usa la UI
    // (proyectos = año de construcción mayor al actual).
    fetchCatalogPage({ ...baseParams, newPropertyType: 'proyectos', limit: 1 }),
  ]);
  if (page && page.catalog_size > 0) {
    return {
      featured: normalizeProperties(page.data),
      operationCounts: page.operation_counts,
      categoryCounts: { ...DEFAULT_CATEGORY_COUNTS, ...page.category_counts },
      newPropertiesCount: proyectos?.total ?? 0,
    };
  }
  const base = filterProperties(ALL_PROPERTIES, { operation, propertyType: 'all' });
  const currentYear = new Date().getFullYear();
  return {
    featured: base.slice(0, 6),
    operationCounts: countOperations({}),
    categoryCounts: { ...DEFAULT_CATEGORY_COUNTS, ...countByCategory(base) },
    newPropertiesCount: base.filter((p) => p.year_built != null && p.year_built > currentYear).length,
  };
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: { operation?: string };
}) {
  const initialOperation: Operation = searchParams.operation === 'rent' ? 'for_rent' : 'for_sale';
  const { featured, operationCounts, categoryCounts, newPropertiesCount } =
    await fetchInitialCarousel(initialOperation);

  return (
    <HomeClient
      initialOperation={initialOperation}
      initialFeatured={featured}
      initialOperationCounts={operationCounts}
      initialCategoryCounts={categoryCounts}
      initialNewPropertiesCount={newPropertiesCount}
    />
  );
}
