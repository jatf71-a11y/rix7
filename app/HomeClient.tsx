'use client';

import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Property, PropertyFilterState, PropertyType } from '@/lib/types/property';
import { PropertyMap } from '@/components/map/PropertyMap';
import { PropertyFilters } from '@/components/properties/PropertyFilters';
import { PropertyGrid } from '@/components/properties/PropertyGrid';
import { FeaturedCarousel } from '@/components/properties/FeaturedCarousel';
import { PartnerLogosCarousel } from '@/components/properties/PartnerLogosCarousel';
import { SaveSearchButton } from '@/components/properties/SaveSearchButton';
import { PoiSearchInput, SelectedPoiLocation } from '@/components/properties/PoiSearchInput';
import { findNearestChileLocation } from '@/lib/data/chileLocations';
import { useRegistration } from '@/components/auth/RegistrationProvider';
import { firstNameOf } from '@/lib/utils/registration';
import { DEFAULT_CATEGORY_COUNTS } from '@/lib/utils/propertyCounts';
import { Map, List, Loader2 } from 'lucide-react';

// ═══ HAVERSINE: Distancia en km entre dos coordenadas ═══
function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Esqueleto del bloque destacado: replica el alto exacto del carrusel
// (título + tarjeta 21/9 + barra de progreso). Antes, mientras cargaba el
// catálogo se pintaba el esqueleto de la grilla y al llegar los datos el
// carrusel lo reemplazaba cambiando el alto del bloque: todo lo que venía
// debajo (el carrusel de socios) saltaba ~357 px (CLS +0,03).
function FeaturedSkeleton() {
  return (
    <div className="mb-5" aria-hidden="true">
      <div className="flex items-center gap-2 mb-3 px-1">
        <div className="h-px flex-1 bg-gradient-to-r from-blue-200 to-transparent" />
        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
          Propiedades Nuevas y Destacadas
        </span>
        <div className="h-px flex-1 bg-gradient-to-l from-blue-200 to-transparent" />
      </div>
      <div className="relative aspect-[21/9] rounded-2xl border border-slate-200 bg-slate-100 animate-pulse" />
      <div className="flex items-center gap-3 mt-3 px-1">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex-1 h-1 rounded-full bg-slate-200" />
        ))}
      </div>
    </div>
  );
}

// Sincroniza `?operation=rent` de la URL con los filtros. Va en su propio
// Suspense para que la página siga siendo estática y el hero salga en el HTML.
function OperationParamSync({ onOperation }: { onOperation: (op: 'for_sale' | 'for_rent') => void }) {
  const searchParams = useSearchParams();
  const operation = searchParams.get('operation') === 'rent' ? 'for_rent' : 'for_sale';
  useEffect(() => {
    onOperation(operation);
  }, [operation, onOperation]);
  return null;
}

interface HomeClientProps {
  /** Operación del HTML servido (venta); la URL se sincroniza en el cliente. */
  initialOperation: 'for_sale' | 'for_rent';
  /** Primeras 6 tarjetas del carrusel, ya resueltas en el servidor. */
  initialFeatured: Property[];
  /** Contadores de operación del estado inicial, para que la barra no cambie de ancho. */
  initialOperationCounts: { for_sale: number; for_rent: number };
  /** Contadores por categoría del estado inicial. */
  initialCategoryCounts: Record<PropertyType, number>;
  /** Contador del botón «Nuevas» del estado inicial. */
  initialNewPropertiesCount: number;
}

export default function HomeClient({
  initialOperation,
  initialFeatured,
  initialOperationCounts,
  initialCategoryCounts,
  initialNewPropertiesCount,
}: HomeClientProps) {
  // Reconocimiento del usuario que vuelve: el mismo que ve en el Navbar.
  const { registration, isChecking } = useRegistration();

  // ═══════════════════════════════════════════════════════════════════════════
  // ESTADO GLOBAL
  // ═══════════════════════════════════════════════════════════════════════════
  const [serverProperties, setServerProperties] = useState<Property[]>([]);
  // Arrancan con lo que pintó el servidor: el fetch inicial trae los mismos
  // valores y la barra de filtros no cambia de ancho al hidratar.
  const [serverCategoryCounts, setServerCategoryCounts] = useState<Record<PropertyType, number>>(initialCategoryCounts ?? DEFAULT_CATEGORY_COUNTS);
  const [serverOperationCounts, setServerOperationCounts] = useState(initialOperationCounts ?? { for_sale: 0, for_rent: 0 });
  // Conteo por comuna calculado en el servidor SIN el filtro de ubicación:
  // así el dropdown del selector muestra el stock real de cada comuna aunque
  // ya haya una elegida (si se calculara sobre `serverProperties`, que ya
  // viene filtrado por la comuna elegida, todas las demás quedarian en 0).
  const [serverCommuneCounts, setServerCommuneCounts] = useState<Record<string, number>>({});
  // El servidor ya pintó el carrusel: solo hay carga si no trajo nada.
  const [isLoading, setIsLoading] = useState(initialFeatured.length === 0);
  const [hasLoadedProperties, setHasLoadedProperties] = useState(false);
  // El pedido inicial trae solo los campos del mapa (`fields=map`). La fila
  // completa (imágenes, features…) se pide cuando la grilla la necesita.
  const [hasFullProperties, setHasFullProperties] = useState(false);

  const syncOperationFromUrl = useCallback((operation: 'for_sale' | 'for_rent') => {
    setFilters((prev) => (prev.operationType === operation ? prev : { ...prev, operationType: operation }));
  }, []);

  // Filtros UI
  const [filters, setFilters] = useState<PropertyFilterState>({
    operationType: initialOperation,
    minPrice: null,
    maxPrice: null,
    minBedrooms: null,
    minBathrooms: null,
    minPrivates: null,
    propertyType: 'all',
    searchQuery: '',
    newPropertyType: null,
  });

  // Ubicación GIS
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const [selectedCommune, setSelectedCommune] = useState<string | null>(null);
  const [targetLocation, setTargetLocation] = useState<{ lat: number; lng: number; zoom: number } | null>(null);

  // Centro del mapa: Plaza de Armas de la ciudad del usuario (se detecta al montar)
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number }>({ lat: -33.4425, lng: -70.6530 }); // Santiago por defecto

  // Ciudad detectada automáticamente al visitar la web
  const [detectedCity, setDetectedCity] = useState<{
    name: string;
    regionName?: string;
    lat: number;
    lng: number;
    isGps?: boolean;
  } | null>(null);

  // Ubicación del usuario (pin en el mapa) — se setea en la primera visita vía GPS
  // o cuando presiona "Mi Ubicación". nearbyActive (filtro 5km) solo se activa con el botón.
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [nearbyActive, setNearbyActive] = useState(false);
  // Búsqueda alrededor de un punto de interés / dirección aproximada (POI)
  const [activePoi, setActivePoi] = useState<SelectedPoiLocation | null>(null);
  const NEARBY_RADIUS_KM = 5;

  // Hover / Select en mapa
  const [hoveredPropertyId, setHoveredPropertyId] = useState<string | null>(null);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'map'>('map');
  // Señal para montar el mapa cuando una acción de la página lo necesita.
  const [mapActivation, setMapActivation] = useState(0);

  // Al montar, detectar la ciudad del usuario mediante /api/geo (headers Vercel / IP)
  // y afinar con GPS de navegador si está disponible.
  useEffect(() => {
    let cancelled = false;

    // 1. Detección rápida vía endpoint interno /api/geo (sin problemas de CSP ni CORS)
    fetch('/api/geo')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data) => {
        if (cancelled || !data?.success) return;
        const cityData = {
          name: data.city || data.communeName || 'Santiago',
          regionName: data.regionName,
          lat: data.lat,
          lng: data.lng,
          isGps: false,
        };
        setDetectedCity((prev) => (prev?.isGps ? prev : cityData));
        setMapCenter({ lat: data.lat, lng: data.lng });
      })
      .catch(() => {
        // Fallback: Santiago centro (ya es el default de mapCenter)
      });

    // 2. Si el navegador soporta Geolocation API, consultar de forma no intrusiva.
    //    Si el usuario ya denegó el permiso, no insistimos: pedirlo igual solo
    //    genera ruido de errores del proveedor de ubicación de Chrome (403) sin
    //    ninguna posibilidad de éxito. La detección por /api/geo se mantiene.
    if (typeof window !== 'undefined' && 'geolocation' in navigator) {
      const requestGpsPosition = () => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return;
            const nearest = findNearestChileLocation(pos.coords.latitude, pos.coords.longitude);
            setDetectedCity({
              name: nearest.communeName,
              regionName: nearest.regionName,
              lat: nearest.lat,
              lng: nearest.lng,
              isGps: true,
            });
            setMapCenter({ lat: nearest.lat, lng: nearest.lng });
            // Primera visita: mostrar la ubicación real del usuario en el mapa
            // (MapContainerInner centra el mapa y dibuja el pin rojo).
            setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          },
          () => {
            // Si el usuario no otorga permisos o falla, se mantiene la detección por /api/geo
          },
          { enableHighAccuracy: false, timeout: 4000, maximumAge: 300000 }
        );
      };

      if ('permissions' in navigator && typeof navigator.permissions.query === 'function') {
        navigator.permissions
          .query({ name: 'geolocation' as PermissionName })
          .then((status) => {
            if (!cancelled && status.state !== 'denied') requestGpsPosition();
          })
          .catch(() => {
            if (!cancelled) requestGpsPosition();
          });
      } else {
        requestGpsPosition();
      }
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════
  // FETCH: Server-side filtering con debounce
  // ═══════════════════════════════════════════════════════════════════════════
  const abortRef = useRef<AbortController | null>(null);
  // Hay un pedido en curso: `handleMapActivate` lo mira para no repetir el
  // mismo pedido cuando el mapa se activa mientras la respuesta viaja.
  const fetchingRef = useRef(false);

  const fetchProperties = useCallback((filterState: PropertyFilterState, region: string | null, commune: string | null, fields?: 'map') => {
    // Cancelar request anterior
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    fetchingRef.current = true;

    const params = new URLSearchParams();
    params.set('operation', filterState.operationType);
    params.set('propertyType', filterState.propertyType);
    params.set('page', '1');
    params.set('limit', '2000');
    if (filterState.minPrice) params.set('minPrice', String(filterState.minPrice));
    if (filterState.maxPrice) params.set('maxPrice', String(filterState.maxPrice));
    if (filterState.minBedrooms !== null) params.set('minBedrooms', String(filterState.minBedrooms));
    if (filterState.minBathrooms !== null) params.set('minBathrooms', String(filterState.minBathrooms));
    if (filterState.minPrivates !== null) params.set('minPrivates', String(filterState.minPrivates));
    if (filterState.searchQuery) params.set('search', filterState.searchQuery);
    if (filterState.newPropertyType) params.set('newPropertyType', filterState.newPropertyType);
    if (region) params.set('region', region);
    if (commune) params.set('commune', commune);
    if (fields) params.set('fields', fields);

    setIsLoading(true);

    fetch(`/api/properties?${params.toString()}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((result) => {
        if (result.success) {
          setServerProperties(result.data);
          setServerCategoryCounts(result.categoryCounts || DEFAULT_CATEGORY_COUNTS);
          setServerOperationCounts(result.operationCounts || { for_sale: 0, for_rent: 0 });
          setServerCommuneCounts(result.communeCounts || {});
          setHasLoadedProperties(true);
          setHasFullProperties(fields !== 'map');
        }
      })
      .catch((err) => {
        if (err.name !== 'AbortError') console.error('Error loading properties:', err);
      })
      .finally(() => {
        // Un pedido cancelado no apaga el estado del que lo reemplazó.
        if (abortRef.current !== controller) return;
        fetchingRef.current = false;
        setIsLoading(false);
      });
  }, []);

  // Debounced fetch: dispara request 300ms después de que el usuario deja de cambiar filtros
  const debounceRef = useRef<NodeJS.Timeout | null>(null);

  const debouncedFetch = useCallback((filterState: PropertyFilterState, region: string | null, commune: string | null) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      fetchProperties(filterState, region, commune);
    }, 300);
  }, [fetchProperties]);

  // El primer pedido del catálogo se aplaza hasta que el navegador esté libre
  // (ver el efecto de abajo). El handle se guarda para cancelarlo si el
  // visitante cambia un filtro o abre el mapa antes.
  const idleHandleRef = useRef<number | ReturnType<typeof setTimeout> | null>(null);
  const initialFetchDoneRef = useRef(false);
  // Con el carrusel ya pintado por el servidor, el primer pedido puede llevar
  // solo los campos de los pines. Si no hubo destacadas, la portada cae al
  // carrusel del cliente y necesita la fila completa.
  const initialFields: 'map' | undefined = initialFeatured.length > 0 ? 'map' : undefined;

  const cancelIdleFetch = useCallback(() => {
    if (idleHandleRef.current === null) return;
    if ('cancelIdleCallback' in window) {
      window.cancelIdleCallback(idleHandleRef.current as number);
    } else {
      clearTimeout(idleHandleRef.current as ReturnType<typeof setTimeout>);
    }
    idleHandleRef.current = null;
  }, []);

  // Re-fetch cuando cambian los filtros relevantes (NO nearby — eso es client-side).
  // El primer pedido del catálogo (1,5 MB) espera a que el navegador quede libre:
  // el HTML ya trae el hero y los contadores, así que no compite con el LCP.
  // Un cambio de filtro o la activación del mapa lo adelantan.
  useEffect(() => {
    if (!initialFetchDoneRef.current) {
      initialFetchDoneRef.current = true;
      const run = () => {
        idleHandleRef.current = null;
        fetchProperties(filters, selectedRegion, selectedCommune, initialFields);
      };
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        idleHandleRef.current = window.requestIdleCallback(run, { timeout: 2500 });
      } else {
        idleHandleRef.current = setTimeout(run, 1200);
      }
      return cancelIdleFetch;
    }

    debouncedFetch(filters, selectedRegion, selectedCommune);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [filters.operationType, filters.propertyType, filters.minPrice, filters.maxPrice, filters.minBedrooms, filters.minBathrooms, filters.minPrivates, filters.searchQuery, filters.newPropertyType, selectedRegion, selectedCommune, debouncedFetch, cancelIdleFetch, fetchProperties, initialFields]);

  // «Mi Ubicación» y la búsqueda por POI filtran en el cliente y muestran la
  // grilla, que necesita la fila completa: si el pedido inicial vino recortado
  // a los campos del mapa, se pide ahora el catálogo completo. Sin esto,
  // activar nearby con los filtros ya en su estado inicial no dispara el efecto
  // de filtros y la grilla quedaría con pines sin imágenes.
  useEffect(() => {
    if (hasFullProperties) return;
    if (!nearbyActive && !activePoi) return;
    cancelIdleFetch();
    // Comparte el debounce con el efecto de filtros: un solo pedido aunque
    // activar nearby/POI también reinicie los filtros.
    debouncedFetch(filters, selectedRegion, selectedCommune);
  }, [hasFullProperties, nearbyActive, activePoi, cancelIdleFetch, debouncedFetch, filters, selectedRegion, selectedCommune]);

  // ═══════════════════════════════════════════════════════════════════════════
  // FILTRADO CLIENT-SIDE: Solo nearby mode (necesita GPS del usuario)
  // ═══════════════════════════════════════════════════════════════════════════
  const propertiesFiltered = useMemo(() => {
    // Modo POI: filtrar alrededor del punto de interés / dirección seleccionado
    if (activePoi) {
      return serverProperties.filter((p) => {
        const dist = haversineDistance(activePoi.lat, activePoi.lng, p.lat, p.lng);
        return dist <= activePoi.radiusKm;
      });
    }
    if (!nearbyActive || !userLocation) return serverProperties;
    return serverProperties.filter((p) => {
      const dist = haversineDistance(userLocation.lat, userLocation.lng, p.lat, p.lng);
      return dist <= NEARBY_RADIUS_KM;
    });
  }, [serverProperties, nearbyActive, userLocation, activePoi]);

  // 2. Contadores de categorías — server-side o client-side (nearby / POI)
  const categoryCounts = useMemo(() => {
    if (!activePoi && (!nearbyActive || !userLocation)) return serverCategoryCounts;
    // Recalcular contadores desde el set filtrado (nearby o alrededor del POI)
    const counts: Record<PropertyType, number> = { ...DEFAULT_CATEGORY_COUNTS, all: propertiesFiltered.length };
    for (const p of propertiesFiltered) {
      if (counts[p.property_type] !== undefined) counts[p.property_type]++;
    }
    return counts;
  }, [serverCategoryCounts, propertiesFiltered, nearbyActive, userLocation, activePoi]);

  // 3. Conteo por operación — server-side o client-side (nearby / POI)
  const operationCounts = useMemo(() => {
    if (!activePoi && (!nearbyActive || !userLocation)) return serverOperationCounts;
    let for_sale = 0;
    let for_rent = 0;
    for (const p of propertiesFiltered) {
      if (p.status === 'for_sale') for_sale++;
      else if (p.status === 'for_rent') for_rent++;
    }
    return { for_sale, for_rent };
  }, [serverOperationCounts, propertiesFiltered, nearbyActive, userLocation, activePoi]);

  // 4. Conteo por comuna (para LocationSelector dropdown)
  // El servidor lo manda ya descontando la ubicación seleccionada; si la
  // respuesta no lo trae (caché de una versión anterior) se recalcula como
  // antes, desde el set filtrado.
  const communeCounts = useMemo(() => {
    if (Object.keys(serverCommuneCounts).length > 0) return serverCommuneCounts;
    const counts: Record<string, number> = {};
    for (const p of serverProperties) {
      if (p.city) counts[p.city] = (counts[p.city] || 0) + 1;
    }
    return counts;
  }, [serverCommuneCounts, serverProperties]);

  // 5. Conteo de propiedades nuevas (year_built > currentYear)
  const currentYear = new Date().getFullYear();
  // Mientras no llega el primer fetch manda el valor del servidor: el botón
  // «Nuevas» no cambia de ancho y no se parte a otra fila (CLS +0,21 en móvil).
  const newPropertiesCount = useMemo(() => {
    if (!hasLoadedProperties) return initialNewPropertiesCount;
    return serverProperties.filter((p) => p.year_built != null && p.year_built > currentYear).length;
  }, [hasLoadedProperties, initialNewPropertiesCount, serverProperties, currentYear]);

  // 6. Conteo por socio (partner_id) para el carrusel de socios
  const partnerCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of serverProperties) {
      if (p.partner_id) {
        counts[p.partner_id] = (counts[p.partner_id] || 0) + 1;
      }
    }
    return counts;
  }, [serverProperties]);

  // ═══════════════════════════════════════════════════════════════════════════
  // HANDLERS
  // ═══════════════════════════════════════════════════════════════════════════

  const handleSelectLocation = useCallback((loc: {
    regionName: string;
    communeName: string | null;
    lat: number;
    lng: number;
    zoom: number;
  }) => {
    const effectiveRegion = loc.regionName || null;
    setSelectedRegion(effectiveRegion);
    setSelectedCommune(loc.communeName);
    setTargetLocation({ lat: loc.lat, lng: loc.lng, zoom: loc.zoom });
    setNearbyActive(false);
    setActivePoi(null);
    setMapActivation((n) => n + 1);
  }, []);

  // Seleccionar un punto de interés / dirección para buscar alrededor
  const handleSelectPoi = useCallback((poi: SelectedPoiLocation | null) => {
    if (!poi) {
      setActivePoi(null);
      setTargetLocation(null);
      return;
    }
    setActivePoi(poi);
    setNearbyActive(false);
    setSelectedRegion(null);
    setSelectedCommune(null);
    setTargetLocation({ lat: poi.lat, lng: poi.lng, zoom: poi.zoom || 14.5 });
    setMapActivation((n) => n + 1);
    // Resetear filtros de búsqueda para traer todo y filtrar alrededor del punto
    setFilters((prev) => ({
      ...prev,
      searchQuery: '',
      propertyType: 'all',
      minPrice: null,
      maxPrice: null,
      minBedrooms: null,
      minBathrooms: null,
      minPrivates: null,
      newPropertyType: null,
    }));
  }, []);

  // Ajustar el radio de la búsqueda alrededor del POI (1/2/3/5 km)
  const handlePoiRadiusChange = useCallback((km: number) => {
    setActivePoi((prev) => (prev ? { ...prev, radiusKm: km } : prev));
  }, []);

  const handleFilterChange = useCallback((newFilters: PropertyFilterState) => {
    setFilters(newFilters);
  }, []);

  // Callbacks de mapa/tarjetas con identidad estable: evitan que el grid y los
  // pines se re-rendericen en cada cambio de estado de la página.
  const handleHoverProperty = useCallback((id: string | null) => {
    setHoveredPropertyId(id);
    setSelectedPropertyId(id);
  }, []);

  const handlePropertySelect = useCallback((id: string | null) => {
    setSelectedPropertyId(id);
    setHoveredPropertyId(id);
  }, []);

  // Activar nearby: limpiar filtros geográficos y buscar por GPS
  const activateNearby = useCallback((lat: number, lng: number) => {
    setUserLocation({ lat, lng });
    setNearbyActive(true);
    setSelectedRegion(null);
    setSelectedCommune(null);
    setTargetLocation({ lat, lng, zoom: 13 });
    setMapActivation((n) => n + 1);
    // Resetear filtros de búsqueda y geográficos para traer todo desde el server
    setFilters((prev) => ({
      ...prev,
      searchQuery: '',
      propertyType: 'all',
      minPrice: null,
      maxPrice: null,
      minBedrooms: null,
      minBathrooms: null,
      minPrivates: null,
      newPropertyType: null,
    }));
  }, []);

  // Toggle nearby — si no hay ubicación, solicitar GPS
  const DEV_FALLBACK = { lat: -33.4489, lng: -70.6693 }; // Santiago centro
  const toggleNearby = useCallback(() => {
    if (nearbyActive) {
      // Desactivar nearby
      setNearbyActive(false);
      setUserLocation(null);
      return;
    }
    // El modo "cerca de mí" reemplaza la búsqueda alrededor de un POI
    setActivePoi(null);
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let resolved = false;
    const resolve = (lat: number, lng: number) => {
      if (resolved) return;
      resolved = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      activateNearby(lat, lng);
    };
    // Timeout de seguridad: si GPS no responde en 3s, usar fallback
    fallbackTimer = setTimeout(() => {
      resolve(DEV_FALLBACK.lat, DEV_FALLBACK.lng);
    }, 3000);
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        resolve(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        resolve(DEV_FALLBACK.lat, DEV_FALLBACK.lng);
      },
      { enableHighAccuracy: false, timeout: 2500 }
    );
  }, [nearbyActive, activateNearby]);

  // El mapa se monta bajo demanda: al activarse, si el catálogo aún no llegó,
  // se pide en ese momento en vez de esperar al ocio del navegador.
  const handleMapActivate = useCallback(() => {
    if (hasLoadedProperties || fetchingRef.current) return;
    cancelIdleFetch();
    fetchProperties(filters, selectedRegion, selectedCommune, initialFields);
  }, [hasLoadedProperties, cancelIdleFetch, fetchProperties, filters, selectedRegion, selectedCommune, initialFields]);

  // Limpiar TODO: filtros, ubicación, nearby, búsqueda
  // Devuelve el portal a su estado inicial, mapa incluido: sin esto el mapa
  // quedaba ajustado a todo Chile al cambiar el set de propiedades.
  const handleResetAll = useCallback(() => {
    setSelectedRegion(null);
    setSelectedCommune(null);
    setNearbyActive(false);
    setActivePoi(null);
    setUserLocation(null);
    setFilters({
      operationType: 'for_sale',
      minPrice: null,
      maxPrice: null,
      minBedrooms: null,
      minBathrooms: null,
      minPrivates: null,
      propertyType: 'all',
      searchQuery: '',
      newPropertyType: null,
    });
    // Recentrar en la ciudad detectada al abrir el portal (Plaza de Armas).
    const home = detectedCity ?? mapCenter;
    setTargetLocation({ lat: home.lat, lng: home.lng, zoom: 13 });
  }, [detectedCity, mapCenter]);

  // ═══════════════════════════════════════════════════════════════════════════
  // UI HELPERS
  // ═══════════════════════════════════════════════════════════════════════════
  const locationTitle = activePoi
    ? `Cerca de ${activePoi.name}`
    : nearbyActive && userLocation
      ? `Cerca de ti (${NEARBY_RADIUS_KM}km)`
      : selectedCommune || selectedRegion || 'Chile';
  const operationText = filters.operationType === 'for_rent' ? 'Arriendo' : 'Venta';
  const totalAllProperties = operationCounts.for_sale + operationCounts.for_rent;

  // ¿Estamos en estado por defecto? (sin filtros aplicados)
  const isDefaultState = !nearbyActive && !activePoi && !selectedRegion && !selectedCommune &&
    filters.propertyType === 'all' && filters.minPrice === null && filters.maxPrice === null &&
    filters.minBedrooms === null && filters.minBathrooms === null && filters.minPrivates === null &&
    filters.searchQuery === '' && filters.newPropertyType === null;

  // El carrusel del servidor solo sirve mientras el usuario no cambie la
  // operación ni aplique filtros: en ese momento manda `propertiesFiltered`.
  const showServerFeatured =
    isDefaultState && filters.operationType === initialOperation && initialFeatured.length > 0;
  const showCarousel = isDefaultState && (showServerFeatured || isLoading || propertiesFiltered.length > 0);

  return (
    <div className="flex flex-col h-[calc(100vh-64px)] overflow-hidden">
      <Suspense fallback={null}>
        <OperationParamSync onOperation={syncOperationFromUrl} />
      </Suspense>
      {/* Barra Superior de Filtros */}
      <PropertyFilters
        filters={filters}
        onFilterChange={handleFilterChange}
        categoryCounts={categoryCounts}
        selectedRegion={selectedRegion}
        selectedCommune={selectedCommune}
        onSelectLocation={handleSelectLocation}
        communeCounts={communeCounts}
        totalAllProperties={totalAllProperties}
        operationCounts={operationCounts}
        nearbyActive={nearbyActive}
        onToggleNearby={toggleNearby}
        nearbyCount={nearbyActive ? propertiesFiltered.length : undefined}
        newPropertyType={filters.newPropertyType}
        newPropertiesCount={newPropertiesCount}
        onResetAll={handleResetAll}
        /* Buscador de POIs / direcciones: va a la derecha del buscador por comuna */
        poiSearchSlot={
          <PoiSearchInput
            activePoi={activePoi}
            onSelectPoi={handleSelectPoi}
            onRadiusChange={handlePoiRadiusChange}
            totalResultsInRadius={activePoi ? propertiesFiltered.length : undefined}
          />
        }
      />

      {/* Botón Flotante Móviles */}
      <div className="md:hidden fixed bottom-6 left-1/2 -translate-x-1/2 z-50">
        <button
          onClick={() => {
            const next = mobileView === 'list' ? 'map' : 'list';
            if (next === 'map') setMapActivation((n) => n + 1);
            setMobileView(next);
          }}
          className="flex items-center gap-2 px-5 py-3 bg-slate-900 text-white font-bold text-sm rounded-full shadow-2xl hover:bg-blue-600 transition-all scale-105 active:scale-95"
        >
          {mobileView === 'list' ? (
            <>
              <Map className="w-4 h-4 text-blue-400" />
              <span>Ver Mapa ({propertiesFiltered.length})</span>
            </>
          ) : (
            <>
              <List className="w-4 h-4 text-blue-400" />
              <span>Ver Lista de Propiedades</span>
            </>
          )}
        </button>
      </div>

      {/*
        Título de la página, siempre presente.

        El `h1` visible vive dentro del panel de listado, y en mobile ese panel
        se oculta (`hidden md:block`) cuando la vista activa es el mapa: el
        documento quedaba sin ningún `h1` (axe: `page-has-heading-one`). Este va
        fuera del panel y cubre ese estado; se oculta en `md` para no duplicar
        el encabezado cuando el panel —y su `h1`— ya está en pantalla.
      */}
      <h1 className="sr-only md:hidden">
        Propiedades en {operationText} en {locationTitle}
      </h1>

      {/* Split Layout: Grid | Mapa */}
      <div className="flex-1 grid grid-rows-[1fr] grid-cols-1 md:grid-cols-12 overflow-hidden relative min-h-0">
        {/* Grid de Propiedades */}
        <section
          className={`md:col-span-6 lg:col-span-7 h-full min-h-0 p-2 pt-3 md:px-4 md:pt-[52px] md:pb-4 ${
            mobileView === 'map' ? 'hidden md:block' : 'block'
          }`}
        >
          <div className="p-4 pb-20 md:pb-6 h-full rounded-2xl border border-slate-200 overflow-y-auto shadow-sm bg-white">
            <div className="flex items-baseline justify-between mb-2">
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-black text-slate-900">
                  Propiedades en {operationText} en {locationTitle}
                </h1>
                {isLoading && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Cargando...
                  </span>
                )}
              </div>
              {/* El saludo va dentro de este grupo alineado a la derecha: al
                  aparecer crece hacia la izquierda y no desplaza ni al título
                  ni al contador (nada salta de sitio después de hidratar). */}
              <div className="flex items-center gap-2 shrink-0">
                {!isChecking && registration && (
                  <span
                    className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-md"
                    title={`Sesión de ${registration.email}`}
                  >
                    Hola, {firstNameOf(registration.name)}
                  </span>
                )}
                <span className="text-xs font-semibold text-slate-500" suppressHydrationWarning>
                  {hasLoadedProperties
                    ? propertiesFiltered.length
                    : filters.operationType === 'for_rent'
                      ? operationCounts.for_rent
                      : operationCounts.for_sale}{' '}
                  resultados
                </span>
                {/* Guardar la búsqueda: es lo que le da un motivo real a la
                    cuenta. Va en este grupo alineado a la derecha para que al
                    aparecer no desplace el título ni el contador. */}
                <SaveSearchButton
                  filters={{
                    operationType: filters.operationType,
                    propertyType: filters.propertyType,
                    newPropertyType: filters.newPropertyType,
                    searchQuery: filters.searchQuery,
                    minPrice: filters.minPrice,
                    maxPrice: filters.maxPrice,
                    minBedrooms: filters.minBedrooms,
                    minBathrooms: filters.minBathrooms,
                    minPrivates: filters.minPrivates,
                  }}
                  commune={selectedCommune}
                  region={selectedRegion}
                />
              </div>
            </div>

            {/* Vista: Carrusel destacado (sin filtros) o Grid de propiedades (con filtros).
                En estado por defecto el hueco del carrusel se reserva desde el
                primer render (esqueleto con el mismo alto), también mientras el
                catálogo carga: así el salto esqueleto→destacadas no empuja nada. */}
            {showCarousel ? (
              showServerFeatured ? (
                <FeaturedCarousel
                  properties={initialFeatured}
                  preserveOrder
                />
              ) : !isLoading && hasFullProperties && propertiesFiltered.length > 0 ? (
                <FeaturedCarousel
                  properties={propertiesFiltered}
                />
              ) : (
                <FeaturedSkeleton />
              )
            ) : (
              <PropertyGrid
                properties={propertiesFiltered}
                loading={isLoading || !hasFullProperties}
                hoveredPropertyId={hoveredPropertyId}
                onHoverProperty={handleHoverProperty}
                onResetFilters={handleResetAll}
              />
            )}

            {/* Socios estratégicos — debajo de las propiedades nuevas y destacadas,
                y solo en la vista por defecto para no competir con la grilla */}
            {isDefaultState && !isLoading && propertiesFiltered.length > 0 && (
              <PartnerLogosCarousel partnerCounts={partnerCounts} />
            )}
          </div>
        </section>

        {/* Mapa GIS */}
        <section
          className={`md:col-span-6 lg:col-span-5 h-full min-h-0 relative p-2 pt-3 md:px-4 md:pt-[52px] md:pb-4 ${
            mobileView === 'list' ? 'hidden md:block' : 'block'
          }`}
        >
          <div className="h-full rounded-2xl border border-slate-200 overflow-hidden shadow-sm relative bg-white">
          <PropertyMap
            properties={propertiesFiltered}
            selectedPropertyId={hoveredPropertyId || selectedPropertyId}
            targetLocation={targetLocation}
            nearbyActive={nearbyActive}
            externalUserLocation={userLocation}
            mapCenter={mapCenter}
            detectedCity={detectedCity}
            activePoi={activePoi}
            onPropertySelect={handlePropertySelect}
            activationSignal={mapActivation}
            onActivate={handleMapActivate}
          />
          </div>
        </section>
      </div>
    </div>
  );
}
