import { describe, expect, it } from 'vitest';

import {
  buildSolicitudAcceptedEmail,
  buildSolicitudEvaluatingEmail,
  buildSolicitudPendingEmail,
  buildSolicitudReceivedEmail,
  buildSolicitudRejectedEmail,
} from './solicitudApplicantEmail';

/**
 * Los correos del solicitante son lo único que la persona ve del proceso
 * automático, así que acá se revisa lo que lee: el asunto y el membrete.
 *
 * El membrete decía «Registro de socios» y sobrevivía al renombre del sitio, con
 * lo cual el mismo trámite se llamaba distinto según se mirara la web o la
 * bandeja de entrada. Lo que se fija es el nombre nuevo, no la frase exacta.
 */
const SITE = 'https://rix7.cl';

const emails = () => [
  buildSolicitudReceivedEmail({
    name: 'María Soto',
    offerLabel: 'tu registro de Corredora',
    siteUrl: SITE,
  }),
  buildSolicitudEvaluatingEmail({
    name: 'María Soto',
    offerLabel: 'tu registro de Corredora',
    siteUrl: SITE,
  }),
  buildSolicitudPendingEmail({
    name: 'María Soto',
    offerLabel: 'tu registro de Corredora',
    questions: [{ id: 'email', question: '¿Cuál es el correo corporativo de la empresa?' }],
    link: 'https://rix7.cl/socios/responder/token-abc',
    siteUrl: SITE,
  }),
  buildSolicitudAcceptedEmail({
    name: 'María Soto',
    offerLabel: 'tu registro de Corredora',
    siteUrl: SITE,
  }),
  buildSolicitudRejectedEmail({
    name: 'María Soto',
    offerLabel: 'tu registro de Corredora',
    reason: 'El RUT no coincide con el nombre de la empresa.',
    siteUrl: SITE,
  }),
];

describe('correos del registro profesional', () => {
  it('membrete y firma dicen «Registro profesional»', () => {
    for (const email of emails()) {
      expect(email.html).toContain('Registro profesional');
      expect(email.text).toContain('Rix7 — Registro profesional');
    }
  });

  it('no queda ninguna mención a «socio» en asunto, texto ni HTML', () => {
    // Las URLs quedan fuera: `/socios/responder/...` es la ruta publicada y
    // cambiarla rompería los enlaces ya enviados. Lo que se revisa es lo que se
    // lee, no por dónde pasa.
    const visible = (value: string) => value.replace(/https?:\/\/\S+/g, ' ');
    for (const email of emails()) {
      expect(visible(`${email.subject}\n${email.text}\n${email.html}`)).not.toMatch(/soci[oa]s?\b/i);
    }
  });

  it('el pie explica por qué se recibe con el nombre nuevo', () => {
    for (const email of emails()) {
      expect(email.html).toContain('dejaste tus datos en el registro profesional de Rix7');
    }
  });

  it('el acuse informa solo la recepción, sin adelantar la evaluación', () => {
    const received = buildSolicitudReceivedEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      siteUrl: SITE,
    });

    expect(received.subject).toBe('Recibimos tu registro en Rix7');
    expect(received.text).toMatch(/etapa «Recibida»/);
    // El detalle de lo que se mira es del paso siguiente, no de este.
    expect(received.text).not.toMatch(/datos que nos entregaste/);
    expect(received.text).not.toMatch(/conseguimos por nuestra cuenta/);
    // Saluda por el nombre y no menciona «socio».
    expect(received.text).toContain('Hola María,');
    expect(`${received.subject}\n${received.text}`).not.toMatch(/soci[oa]s?\b/i);
  });

  it('la evaluación tiene su propio correo, con el detalle de lo que se mira', () => {
    const evaluating = buildSolicitudEvaluatingEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      siteUrl: SITE,
    });

    expect(evaluating.subject).toBe('Estamos evaluando tu registro en Rix7');
    expect(evaluating.text).toMatch(/etapa «Evaluando»/);
    expect(evaluating.text).toMatch(/datos que nos entregaste/);
    expect(evaluating.text).toMatch(/conseguimos por nuestra cuenta/);
    expect(evaluating.text).toContain('Hola María,');
    expect(`${evaluating.subject}\n${evaluating.text}`).not.toMatch(/soci[oa]s?\b/i);
  });

  it('el registro recibido no usa «aceptado», que es el nombre de una etapa', () => {
    const accepted = buildSolicitudAcceptedEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      siteUrl: SITE,
    });

    // `Aceptada` es una etapa del flujo: en la bandeja la misma palabra se lee
    // como si el proceso hubiera terminado, así que el asunto habla de recepción.
    // El marcador sí la nombra —«Etapa 4 de 7 · Aceptada»— porque es el nombre
    // del paso; lo que se revisa es la prosa, sin esa línea.
    expect(accepted.subject).toBe('Hemos recibido tu solicitud');
    expect(accepted.html).toContain('¡Registro recibido!');
    expect(accepted.text).toMatch(/Etapa 4 de 7 · Aceptada/);
    const prose = `${accepted.subject}\n${accepted.text.replace(/^.*Etapa 4 de 7.*$/m, '')}\n${accepted.html.replace(/Etapa 4 de 7[^<]*/, '')}`;
    expect(prose).not.toMatch(/aceptad/i);
  });

  it('la evaluación de un profesional aclara que Gmail es válido y no pide dominio', () => {
    const evaluating = buildSolicitudEvaluatingEmail({
      name: 'Ana Pérez',
      offerLabel: 'tu registro de profesional independiente',
      siteUrl: SITE,
      professional: true,
    });

    expect(evaluating.text).toContain('Gmail');
    expect(evaluating.text).toMatch(/no necesitas dominio propio/i);
    expect(evaluating.text).not.toContain('tamaño de la empresa');
    expect(evaluating.html).toMatch(/dominio propio/i);
    expect(evaluating.html).not.toContain('Con los datos que conseguimos por nuestra cuenta');
  });

  it('el pedido de información sigue llevando sus preguntas y su enlace', () => {
    const pending = buildSolicitudPendingEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      questions: [{ id: 'email', question: '¿Cuál es el correo corporativo de la empresa?' }],
      link: 'https://rix7.cl/socios/responder/token-abc',
      siteUrl: SITE,
    });
    expect(pending.subject).toBe('Falta un dato para tu registro en Rix7');
    expect(pending.text).toContain('¿Cuál es el correo corporativo de la empresa?');
    expect(pending.html).toContain('https://rix7.cl/socios/responder/token-abc');
    expect(pending.subject).toMatch(/Falta un dato/);
  });

  it('el pedido de informe dice que tiene que ser de los últimos 30 días', () => {
    const pending = buildSolicitudPendingEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      questions: [{ id: 'debt_report', question: 'Adjunta tu informe de deudas' }],
      link: 'https://rix7.cl/socios/responder/token-abc',
      siteUrl: SITE,
    });
    expect(pending.text).toContain('emitido dentro de los últimos 30 días');
    expect(pending.html).toContain('30 días');
  });

  it('cada correo dice en qué etapa de las siete está el registro', () => {
    const received = buildSolicitudReceivedEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      siteUrl: SITE,
    });
    const evaluating = buildSolicitudEvaluatingEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      siteUrl: SITE,
    });
    const pending = buildSolicitudPendingEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      questions: [{ id: 'email', question: '¿Cuál es el correo corporativo?' }],
      link: 'https://rix7.cl/socios/responder/token-abc',
      siteUrl: SITE,
    });
    const accepted = buildSolicitudAcceptedEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      siteUrl: SITE,
    });
    const rejected = buildSolicitudRejectedEmail({
      name: 'María Soto',
      offerLabel: 'tu registro de Corredora',
      reason: 'El RUT no coincide con el nombre de la empresa.',
      siteUrl: SITE,
    });

    expect(received.text).toMatch(/Etapa 1 de 7 · Recibida/);
    expect(received.html).toContain('Etapa 1 de 7 · Recibida');
    expect(evaluating.text).toMatch(/Etapa 2 de 7 · Evaluando/);
    expect(evaluating.html).toContain('Etapa 2 de 7 · Evaluando');
    expect(pending.text).toMatch(/Etapa 3 de 7 · Pendiente de información/);
    expect(pending.html).toContain('Etapa 3 de 7 · Pendiente de información');
    expect(accepted.text).toMatch(/Etapa 4 de 7 · Aceptada/);
    expect(accepted.html).toContain('Etapa 4 de 7 · Aceptada');

    // El rechazo sale del trámite: no hay paso de los siete que marcar.
    expect(rejected.text).not.toMatch(/Etapa \d de 7/);
    expect(rejected.html).not.toMatch(/Etapa \d de 7/);
  });
});
