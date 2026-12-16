import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { catalogRows, loadCatalog } from './cargar-catalogo.mjs';
import { catalogPropertyUuid } from '../lib/data/propertyRows';

const ROOT = path.resolve(__dirname, '..');
const SEED = readFileSync(path.join(ROOT, 'supabase', 'seed.sql'), 'utf8');

/** Uuids v5 de las fichas del catálogo que trae `seed.sql`. */
function seedCatalogUuids(): string[] {
  const re = /\('([0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})'/g;
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(SEED))) out.push(match[1]);
  return out;
}

describe('cargar-catalogo · coherencia con seed.sql', () => {
  it('deriva el mismo uuid que la primera ficha del seed', () => {
    expect(catalogPropertyUuid('scl-casa-la-reina')).toBe('4f732c01-ff9b-5627-80ea-039d2c2aace5');
  });

  it('los 35 uuids del seed son exactamente las fichas con corredora del catálogo', () => {
    const rows = catalogRows(loadCatalog().properties);
    const expected = new Set(
      rows.filter((row: { partner_id?: string | null }) => row.partner_id).map((row: { id: string }) => row.id)
    );
    const seed = seedCatalogUuids();

    expect(seed).toHaveLength(35);
    expect(new Set(seed)).toEqual(expected);
  });

  it('cada ficha del catálogo tiene uuid v5 único y fecha de creación', () => {
    const rows = catalogRows(loadCatalog().properties);
    const uuids = new Set(rows.map((row: { id: string }) => row.id));

    expect(rows).toHaveLength(4186);
    expect(uuids.size).toBe(rows.length);
    expect(
      rows.every((row: { created_at?: unknown }) => typeof row.created_at === 'string' && row.created_at.length > 0)
    ).toBe(true);
  });
});
