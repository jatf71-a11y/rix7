import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * El alta se crea con `createApplication`: acá se intercepta esa llamada para
 * revisar qué opciones recibe, sin base ni Supabase.
 */
const createApplication = vi.fn();

vi.mock('@/lib/kyb/store', () => ({
  createApplication: (...args: unknown[]) => createApplication(...args),
  findApplicationBySolicitudOrigen: vi.fn(async () => ({ ok: true, data: null })),
  getApplication: vi.fn(async () => ({ ok: true, data: null })),
}));

vi.mock('./solicitudesStore', () => ({
  updateSolicitudReview: vi.fn(async () => ({ ok: true })),
}));

import { ensureAltaForSolicitud, highFromSolicitud, needsAlta } from './socioAltaBridge';
import { solicitudAltaId, solicitudScore } from './socios';
import { SOLICITUD_REVIEW_KEYS } from './solicitudEvaluation';
import type { Solicitud } from './solicitudes';

/**
 * El puente es lo que evita que un registro aprobado se quede sin panel. Lo que
 * se prueba acá es la traducción de la fila de «Publicar» a la solicitud de
 * alta: el nombre que se usa, el perfil, y que un dato faltante dé un error
 * legible en vez de una fila a medias.
 */

const solicitud = (overrides: Partial<Solicitud> = {}): Solicitud => ({
  id: 'sol-1',
  kind: 'agente',
  name: 'Ana Pérez',
  email: 'ana@perez.cl',
  phone: '+56911111111',
  company: null,
  message: null,
  payload: {
    rut: '12.345.678-5',
    website: 'https://perez.cl',
    coverage: 'nacional',
    regions: [],
    role: 'Corredora independiente',
  },
  status: 'Aceptada',
  createdAt: '2026-10-01T12:00:00.000Z',
  ...overrides,
});

describe('highFromSolicitud', () => {
  it('un profesional independiente usa su nombre y su perfil', () => {
    const result = highFromSolicitud(solicitud());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.application.legalName).toBe('Ana Pérez');
    expect(result.application.registrationKind).toBe('agente');
    expect(result.application.domain).toBe('perez.cl');
    expect(result.application.contactRole).toBe('Corredora independiente');
  });

  it('una empresa usa la razón social y conserva el sitio', () => {
    const result = highFromSolicitud(
      solicitud({
        kind: 'corredora',
        name: 'Ana Pérez',
        company: 'Catedral Propiedades SpA',
        payload: { rut: '12.345.678-5', website: 'https://catedral.cl', coverage: 'regional', regions: ['Valparaíso'] },
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.application.legalName).toBe('Catedral Propiedades SpA');
    expect(result.application.registrationKind).toBe('corredora');
    expect(result.application.regions).toEqual(['Valparaíso']);
  });

  it('el alta hereda las declaraciones del registro', () => {
    const result = highFromSolicitud(
      solicitud({
        kind: 'corredora',
        company: 'Catedral Propiedades SpA',
        payload: {
          rut: '12.345.678-5',
          coverage: 'nacional',
          regions: [],
          hasWebsite: false,
          hasCompanyEmail: false,
        },
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Si el alta las pierde, el panel vuelve a pedir un sitio que la empresa
    // acaba de negar.
    expect(result.application.hasWebsite).toBe(false);
    expect(result.application.hasCompanyEmail).toBe(false);
  });

  it('un profesional con Gmail y «correo de empresa» queda como correo personal', () => {
    const result = highFromSolicitud(
      solicitud({
        email: 'ana@gmail.com',
        payload: {
          rut: '12.345.678-5',
          coverage: 'nacional',
          regions: [],
          hasCompanyEmail: true,
        },
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.application.hasCompanyEmail).toBe(false);
    expect(result.application.registrationKind).toBe('agente');
  });

  it('un profesional con dominio propio conserva su correo corporativo', () => {
    const result = highFromSolicitud(
      solicitud({
        email: 'ana@perez.cl',
        payload: {
          rut: '12.345.678-5',
          coverage: 'nacional',
          regions: [],
          hasCompanyEmail: true,
        },
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.application.hasCompanyEmail).toBe(true);
  });

  it('sin RUT no inventa un alta: explica qué falta', () => {
    const result = highFromSolicitud(solicitud({ payload: { coverage: 'nacional' } }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/RUT/i);
  });

  it('un RUT con dígito verificador inválido se rechaza', () => {
    const result = highFromSolicitud(solicitud({ payload: { rut: '12.345.678-9' } }));

    expect(result.ok).toBe(false);
  });
});

describe('solicitudScore', () => {
  const evaluada = (score: unknown) =>
    solicitud({
      payload: {
        rut: '12.345.678-5',
        coverage: 'nacional',
        regions: [],
        [SOLICITUD_REVIEW_KEYS.evaluation]: { score, decision: 'Aceptada' },
      },
    });

  it('lee el puntaje guardado en el registro', () => {
    expect(solicitudScore(evaluada(94))).toBe(94);
    expect(solicitudScore(evaluada(0))).toBe(0);
  });

  it('sin evaluación, o con un valor que no es número, no hay puntaje', () => {
    expect(solicitudScore(solicitud())).toBeNull();
    expect(solicitudScore(evaluada('94'))).toBeNull();
    expect(solicitudScore(evaluada(Number.NaN))).toBeNull();
    expect(
      solicitudScore(
        solicitud({ payload: { [SOLICITUD_REVIEW_KEYS.evaluation]: ['no', 'es', 'objeto'] } })
      )
    ).toBeNull();
  });
});

describe('ensureAltaForSolicitud', () => {
  beforeEach(() => {
    createApplication.mockReset();
  });

  it('el alta nace en Calificado con el puntaje del registro', async () => {
    createApplication.mockResolvedValue({ ok: true, data: { id: 'alta-1' } });

    await ensureAltaForSolicitud(
      solicitud({
        payload: {
          rut: '12.345.678-5',
          coverage: 'nacional',
          regions: [],
          [SOLICITUD_REVIEW_KEYS.evaluation]: { score: 94, decision: 'Aceptada' },
        },
      })
    );

    expect(createApplication).toHaveBeenCalledTimes(1);
    const [, options] = createApplication.mock.calls[0] as [unknown, { status?: string; score?: number | null }];
    expect(options.status).toBe('Calificado');
    // Sin esto la tarjeta del tablero decía «Sin puntaje» aunque el registro
    // tuviera el suyo.
    expect(options.score).toBe(94);
  });

  it('un registro sin evaluar crea el alta sin puntaje, sin inventar un cero', async () => {
    createApplication.mockResolvedValue({ ok: true, data: { id: 'alta-2' } });

    await ensureAltaForSolicitud(solicitud());

    const [, options] = createApplication.mock.calls[0] as [unknown, { score?: number | null }];
    expect(options.score).toBeNull();
  });
});

describe('needsAlta', () => {
  it('un registro aprobado sin vínculo necesita su alta', () => {
    expect(needsAlta(solicitud({ status: 'Aceptada' }))).toBe(true);
    expect(needsAlta(solicitud({ status: 'Calificado' }))).toBe(true);
  });

  it('no lo necesita antes de aprobarse, ni si ya tiene alta', () => {
    expect(needsAlta(solicitud({ status: 'Pendiente_Informacion' }))).toBe(false);
    expect(needsAlta(solicitud({ status: 'Recibida' }))).toBe(false);
    expect(
      needsAlta(
        solicitud({
          status: 'Calificado',
          payload: { rut: '12.345.678-5', [SOLICITUD_REVIEW_KEYS.alta]: 'alta-1' },
        })
      )
    ).toBe(false);
  });

  it('lee el vínculo del payload y descarta lo que no es un id', () => {
    expect(solicitudAltaId(solicitud())).toBeNull();
    expect(
      solicitudAltaId(solicitud({ payload: { [SOLICITUD_REVIEW_KEYS.alta]: 'alta-9' } }))
    ).toBe('alta-9');
    expect(
      solicitudAltaId(solicitud({ payload: { [SOLICITUD_REVIEW_KEYS.alta]: 42 } }))
    ).toBeNull();
  });
});
