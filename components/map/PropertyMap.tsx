'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Property } from '@/lib/types/property';
import { Loader2, MapPin } from 'lucide-react';

interface PropertyMapProps {
  properties: Property[];
  selectedPropertyId?: string | null;
  targetLocation?: { lat: number; lng: number; zoom: number } | null;
  nearbyActive?: boolean;
  onPropertySelect?: (id: string | null) => void;
  externalUserLocation?: { lat: number; lng: number } | null;
  mapCenter?: { lat: number; lng: number } | null;
  detectedCity?: { name: string; regionName?: string; lat: number; lng: number; isGps?: boolean } | null;
  activePoi?: { id: string; name: string; subtitle?: string; category?: string; categoryLabel?: string; lat: number; lng: number; zoom?: number; radiusKm: number } | null;
  /** Cambia cuando una acción de la página necesita el mapa (ciudad, POI, «Mi Ubicación», vista mapa en móvil). */
  activationSignal?: number;
  /** Se llama una sola vez, al montar el mapa real. */
  onActivate?: () => void;
}

const DynamicMapContainer = dynamic(
  () => import('./MapContainerInner'),
  {
    ssr: false,
    loading: () => (
      /* `slate-600` sobre `slate-100` pasa 4,5:1; con `slate-400` el texto de
         carga quedaba por debajo (hallazgo serio de la auditoría axe). */
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-600 gap-2">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        <span className="text-xs font-semibold">Cargando mapa geoespacial de Chile...</span>
      </div>
    ),
  }
);

/**
 * Mapa de la portada, montado bajo demanda.
 *
 * Antes el chunk de maplibre (~481 KB) se descargaba en cada visita aunque
 * nadie moviera el mapa, y competía por ancho de banda con la imagen del LCP.
 * Ahora el contenedor reserva el mismo alto y solo monta el mapa cuando hay
 * intención: un clic, un toque, la rueda o una acción explícita de la página
 * (`activationSignal`). El hueco es idéntico, así que no hay salto de layout.
 */
export function PropertyMap({
  mapCenter,
  activationSignal = 0,
  onActivate,
  ...mapProps
}: PropertyMapProps) {
  const [activated, setActivated] = useState(false);
  const activatedRef = useRef(false);

  const activate = useCallback(() => {
    if (activatedRef.current) return;
    activatedRef.current = true;
    setActivated(true);
    onActivate?.();
  }, [onActivate]);

  // Acciones explícitas de la página: montan el mapa sin esperar a que el
  // visitante lo toque. Se compara con la señal anterior para no montarlo al
  // montar el componente si la página ya venía con una señal.
  const lastSignalRef = useRef(activationSignal);
  useEffect(() => {
    if (activationSignal === lastSignalRef.current) return;
    lastSignalRef.current = activationSignal;
    activate();
  }, [activationSignal, activate]);

  if (!activated) {
    return (
      <div
        className="w-full h-full relative overflow-hidden rounded-2xl bg-slate-100 flex flex-col items-center justify-center gap-3 px-6 text-center"
        onPointerDown={activate}
        onWheel={activate}
        role="group"
        aria-label="Mapa de propiedades"
      >
        <MapPin className="w-8 h-8 text-blue-600" aria-hidden="true" />
        <p className="text-sm font-bold text-slate-800">Mapa de propiedades</p>
        <p className="text-xs text-slate-600 max-w-xs">
          Se carga solo cuando lo usas, para que la página abra más rápido.
        </p>
        <button
          type="button"
          onClick={activate}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
        >
          Ver mapa
        </button>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative overflow-hidden rounded-2xl">
      <DynamicMapContainer
        {...mapProps}
        center={mapCenter ? [mapCenter.lng, mapCenter.lat] : undefined}
        zoom={mapCenter ? 13 : undefined}
      />
    </div>
  );
}
