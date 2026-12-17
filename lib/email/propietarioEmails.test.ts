import { describe, expect, it } from 'vitest';

import {
  buildPropietarioReceivedEmail,
  buildPropietarioStatusEmail,
  propietarioStatusUrl,
} from './propietarioEmails';
import { PROPUESTA_STATUS_LABELS, PROPUESTA_STATUSES } from '@/lib/data/solicitudes';

const SITE = 'https://rix7.cl';

describe('propietarioStatusUrl', () => {
  it('arma el enlace público de estado con el token codificado', () => {
    expect(propietarioStatusUrl('https://rix7.cl/', 'abc_123')).toBe(
      'https://rix7.cl/propietario/estado/abc_123'
    );
  });
});

describe('correo de recepción al propietario', () => {
  it('incluye referencia, resumen de la propiedad y enlace de estado', () => {
    const email = buildPropietarioReceivedEmail({
      name: 'Ana Pérez',
      propertySummary: 'Departamento en venta en Providencia',
      reference: 'sol-1',
      statusUrl: 'https://rix7.cl/propietario/estado/token',
      siteUrl: SITE,
    });

    expect(email.subject).toBe('Recibimos tu propiedad en Rix7');
    expect(email.text).toContain('Hola Ana,');
    expect(email.text).toContain('Referencia: sol-1');
    expect(email.text).toContain('Departamento en venta en Providencia');
    expect(email.text).toContain('https://rix7.cl/propietario/estado/token');
    expect(email.html).toContain('https://rix7.cl/propietario/estado/token');
    expect(email.html).toContain('Propietario');
  });

  it('escapa lo que escribió la persona antes del HTML', () => {
    const email = buildPropietarioReceivedEmail({
      name: '<b>Ana</b> Pérez',
      propertySummary: 'Casa <i>en venta</i> & Providencia',
      reference: '<sol>',
      statusUrl: 'https://rix7.cl/propietario/estado/token',
      siteUrl: SITE,
    });

    expect(email.html).not.toContain('<b>Ana</b>');
    expect(email.html).not.toContain('<i>en venta</i>');
    expect(email.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(email.html).toContain('&lt;i&gt;en venta&lt;/i&gt; &amp; Providencia');
    expect(email.html).toContain('&lt;sol&gt;');
  });
});

describe('correo de cambio de etapa al propietario', () => {
  it('usa la etiqueta de la etapa y un mensaje acorde', () => {
    const email = buildPropietarioStatusEmail({
      name: 'Ana Pérez',
      status: 'En_Revision',
      reference: 'sol-1',
      statusUrl: 'https://rix7.cl/propietario/estado/token2',
      siteUrl: SITE,
    });

    expect(email.subject).toBe('Tu solicitud en Rix7: En revisión');
    expect(email.text).toContain('etapa «En revisión»');
    expect(email.text).toContain('revisando los datos');
    expect(email.text).toContain('https://rix7.cl/propietario/estado/token2');
    expect(email.html).toContain('En revisión');
  });

  it('cada estado tiene un correo con su etiqueta', () => {
    for (const status of PROPUESTA_STATUSES) {
      const email = buildPropietarioStatusEmail({
        name: 'Ana',
        status,
        reference: null,
        statusUrl: 'https://rix7.cl/propietario/estado/t',
        siteUrl: SITE,
      });
      expect(email.subject).toBe(`Tu solicitud en Rix7: ${PROPUESTA_STATUS_LABELS[status]}`);
      expect(email.text.length).toBeGreaterThan(40);
    }
  });
});
