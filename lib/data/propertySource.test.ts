import { describe, it, expect } from 'vitest';
import { CHILE_BOUNDS } from './propertySource';
import { ALL_PROPERTIES } from './propertyCatalog';

const inside = (p: { lat: number; lng: number }) =>
  p.lng >= CHILE_BOUNDS.min_lng &&
  p.lng <= CHILE_BOUNDS.max_lng &&
  p.lat >= CHILE_BOUNDS.min_lat &&
  p.lat <= CHILE_BOUNDS.max_lat;

describe('propertySource · recuadro de Chile completo', () => {
  it('incluye las 36 fichas fuera del Chile continental (islas y Antártica)', () => {
    const outsideContinental = ALL_PROPERTIES.filter(
      (p) => !(p.lng >= -76 && p.lng <= -66 && p.lat >= -56 && p.lat <= -17)
    );

    expect(outsideContinental.length).toBe(36);
    expect(outsideContinental.every(inside)).toBe(true);
    expect(ALL_PROPERTIES.every(inside)).toBe(true);
  });
});
