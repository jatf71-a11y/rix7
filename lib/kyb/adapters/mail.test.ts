import { describe, expect, it } from 'vitest';
import { createDnsMailDomainAdapter, simulatedMailDomainAdapter } from './mail';

describe('adaptador de correo (MX/DNS)', () => {
  it('con registros MX responde que el dominio recibe correo', async () => {
    const adapter = createDnsMailDomainAdapter({
      resolveMxImpl: async () => [{ exchange: 'mx1.empresa.cl', priority: 10 }],
      resolve4Impl: async () => [],
    });

    const result = await adapter.check('Empresa.cl');
    expect(result).toMatchObject({
      source: 'dns',
      domain: 'empresa.cl',
      hasMx: true,
      hasA: false,
      records: ['mx1.empresa.cl'],
    });
  });

  it('sin MX pero con registro A también puede recibir correo', async () => {
    const adapter = createDnsMailDomainAdapter({
      resolveMxImpl: async () => {
        const error = new Error('no data') as NodeJS.ErrnoException;
        error.code = 'ENODATA';
        throw error;
      },
      resolve4Impl: async () => ['200.1.2.3'],
    });

    const result = await adapter.check('empresa.cl');
    expect(result).toMatchObject({ hasMx: false, hasA: true, records: ['200.1.2.3'] });
  });

  it('un dominio inexistente responde sin MX ni A', async () => {
    const adapter = createDnsMailDomainAdapter({
      resolveMxImpl: async () => {
        const error = new Error('not found') as NodeJS.ErrnoException;
        error.code = 'ENOTFOUND';
        throw error;
      },
      resolve4Impl: async () => {
        const error = new Error('not found') as NodeJS.ErrnoException;
        error.code = 'ENOTFOUND';
        throw error;
      },
    });

    const result = await adapter.check('no-existe.cl');
    expect(result).toMatchObject({ hasMx: false, hasA: false, records: [] });
  });

  it('un fallo de red distinto de «no existe» se propaga', async () => {
    const adapter = createDnsMailDomainAdapter({
      resolveMxImpl: async () => {
        const error = new Error('timeout') as NodeJS.ErrnoException;
        error.code = 'ETIMEOUT';
        throw error;
      },
    });

    await expect(adapter.check('empresa.cl')).rejects.toThrow(/timeout/);
  });

  it('la simulación asume correo válido salvo el TLD reservado .invalid', async () => {
    expect((await simulatedMailDomainAdapter.check('empresa.cl')).hasMx).toBe(true);
    expect((await simulatedMailDomainAdapter.check('empresa.invalid')).hasMx).toBe(false);
  });
});
