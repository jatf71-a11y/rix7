import { describe, expect, it } from 'vitest';
import {
  createLicitacionRound,
  isRondaAbierta,
  normalizePropuestaInput,
  partnerOperatesInRegion,
  publicPropertyData,
  readLicitacionRound,
  selectInvitablePartners,
  type CandidatePartner,
} from './licitacion';

const app = (over: Partial<CandidatePartner>): CandidatePartner => ({
  partnerId: 'catedral',
  name: 'Catedral Propiedades',
  email: 'contacto@catedral.cl',
  coverage: 'regional',
  regions: ['Región Metropolitana de Santiago'],
  status: 'Operando',
  panelEnabled: true,
  ...over,
});

describe('ronda de licitación', () => {
  it('dura 3 días por defecto y se puede leer del payload', () => {
    const now = new Date('2026-12-17T12:00:00Z');
    const round = createLicitacionRound(now);
    expect(round.cierraAt).toBe('2026-12-20T12:00:00.000Z');
    expect(round.cupo).toBe(5);
    expect(readLicitacionRound({ licitacion: round })).toEqual(round);
    expect(readLicitacionRound({})).toBeNull();
  });

  it('solo está abierta mientras el estado y la fecha lo permiten', () => {
    const round = createLicitacionRound(new Date('2026-12-17T12:00:00Z'));
    expect(isRondaAbierta(round, 'Publicada', new Date('2026-12-18T12:00:00Z'))).toBe(true);
    expect(isRondaAbierta(round, 'Con_Propuestas', new Date('2026-12-18T12:00:00Z'))).toBe(true);
    expect(isRondaAbierta(round, 'Publicada', new Date('2026-12-21T12:00:00Z'))).toBe(false);
    expect(isRondaAbierta(round, 'Adjudicada', new Date('2026-12-18T12:00:00Z'))).toBe(false);
    expect(isRondaAbierta(null, 'Publicada')).toBe(false);
  });
});

describe('corredoras invitables', () => {
  it('compara región sin tildes ni mayúsculas', () => {
    expect(
      partnerOperatesInRegion({ coverage: 'regional', regions: ['Region Metropolitana de Santiago'] }, 'Región Metropolitana de Santiago')
    ).toBe(true);
    expect(partnerOperatesInRegion({ coverage: 'nacional', regions: [] }, 'Biobío')).toBe(true);
    expect(partnerOperatesInRegion({ coverage: 'regional', regions: ['Valparaíso'] }, 'Biobío')).toBe(false);
  });

  it('excluye inactivas, sin panel, morosas y de otra región, y deduplica', () => {
    const selected = selectInvitablePartners(
      [
        app({}),
        app({ partnerId: 'otra', coverage: 'nacional', regions: [] }),
        app({ partnerId: 'sin-panel', panelEnabled: false }),
        app({ partnerId: 'no-operando', status: 'Alta' }),
        app({ partnerId: 'morosa' }),
        app({ partnerId: 'fuera', regions: ['Biobío'] }),
        app({ partnerId: 'catedral', name: 'Duplicada' }),
      ],
      { region: 'Región Metropolitana de Santiago', morosoIds: new Set(['morosa']), limit: 2 }
    );
    expect(selected.map((p) => p.partnerId)).toEqual(['catedral', 'otra']);
  });
});

describe('datos generales para la corredora', () => {
  it('nunca entrega dirección, ROL, contacto, fotos ni mensaje', () => {
    const data = publicPropertyData({
      operation: 'sale',
      property_type: 'apartment',
      region: 'Región Metropolitana de Santiago',
      commune: 'Providencia',
      expected_price: 120000000,
      urgency: '3_meses',
      bedrooms: 3,
      address: 'Av. Providencia 1234',
      rol: '15234-67',
      photos_url: 'https://fotos.example.cl/p',
      shareConsent: true,
      propuestaStatusTokenHash: 'x',
    });
    expect(data).toEqual({
      operation: 'sale',
      propertyType: 'apartment',
      region: 'Región Metropolitana de Santiago',
      commune: 'Providencia',
      expectedPrice: 120000000,
      urgency: '3_meses',
      bedrooms: 3,
      bathrooms: null,
      builtArea: null,
      parking: null,
    });
    expect(JSON.stringify(data)).not.toContain('Providencia 1234');
    expect(JSON.stringify(data)).not.toContain('15234-67');
  });
});

describe('propuesta de una corredora', () => {
  const valida = {
    commission_pct: '3,5',
    estimated_days: 45,
    suggested_price: 115000000,
    work_plan: 'Publicación destacada, visitas coordinadas y seguimiento semanal.',
    note: 'Tenemos compradores en el sector.',
  };

  it('normaliza una propuesta válida', () => {
    const result = normalizePropuestaInput(valida);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.propuesta).toMatchObject({
        commissionPct: 3.5,
        estimatedDays: 45,
        suggestedPrice: 115000000,
      });
    }
  });

  it('rechaza comisión, plazo y plan fuera de rango', () => {
    expect(normalizePropuestaInput({ ...valida, commission_pct: 35 }).ok).toBe(false);
    expect(normalizePropuestaInput({ ...valida, estimated_days: 0 }).ok).toBe(false);
    expect(normalizePropuestaInput({ ...valida, estimated_days: 12.5 }).ok).toBe(false);
    expect(normalizePropuestaInput({ ...valida, work_plan: 'corto' }).ok).toBe(false);
    expect(normalizePropuestaInput({ ...valida, suggested_price: -1 }).ok).toBe(false);
  });
});
