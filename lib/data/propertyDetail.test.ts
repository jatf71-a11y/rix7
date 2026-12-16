import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/server', () => ({
  createPublicClient: () => ({ rpc }),
}));

import { canonicalPropertyId, getPropertyById } from './propertyDetail';
import { catalogPropertyUuid } from './propertyRows';

beforeEach(() => {
  rpc.mockReset();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('canonicalPropertyId', () => {
  it('deja el uuid v5 tal cual, sin consultar la base', async () => {
    const uuid = catalogPropertyUuid('scl-casa-la-reina');
    expect(await canonicalPropertyId(uuid)).toBe(uuid);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('redirige el id legible al uuid si la ficha ya está en la base', async () => {
    const uuid = catalogPropertyUuid('scl-casa-la-reina');
    rpc.mockResolvedValue({ data: [{ id: uuid }], error: null });

    expect(await canonicalPropertyId('scl-casa-la-reina')).toBe(uuid);
    expect(rpc).toHaveBeenCalledWith('get_property_by_id', { property_id: uuid });
  });

  it('si la base no tiene la ficha, mantiene el id legible', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await canonicalPropertyId('scl-casa-la-reina')).toBe('scl-casa-la-reina');
  });

  it('un id que no es del catálogo no cambia', async () => {
    expect(await canonicalPropertyId('id-desconocido')).toBe('id-desconocido');
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('getPropertyById', () => {
  it('sigue resolviendo las fichas por uuid', async () => {
    const uuid = catalogPropertyUuid('scl-casa-la-reina');
    rpc.mockResolvedValue({ data: [{ id: uuid, title: 'Casa' }], error: null });
    const result = await getPropertyById(uuid);
    expect(result?.source).toBe('supabase');
    expect(result?.property.id).toBe(uuid);
  });
});
