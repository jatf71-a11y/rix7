import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * El autómata de los registros de socios.
 *
 * Se mockean el store y el envío de correo: lo que se prueba es **la decisión y
 * sus efectos** —en qué estado queda la solicitud, qué correo sale y a quién—,
 * no la base ni Resend. Las reglas del motor tienen su propio test.
 */

const {
  updateSolicitudReview,
  getSolicitud,
  listSolicitudesForReview,
  findSolicitudByAnswerToken,
  sendEmail,
} = vi.hoisted(() => ({
  updateSolicitudReview: vi.fn(),
  getSolicitud: vi.fn(),
  listSolicitudesForReview: vi.fn(),
  findSolicitudByAnswerToken: vi.fn(),
  sendEmail: vi.fn(),
}));

const REVIEW_KEYS = {
  evaluation: 'solicitud_evaluation',
  answers: 'solicitud_answers',
  tokenHash: 'answer_token_hash',
  tokenExpiresAt: 'answer_token_expires_at',
} as const;

vi.mock('./solicitudesStore', () => ({
  updateSolicitudReview,
  getSolicitud,
  listSolicitudesForReview,
  findSolicitudByAnswerToken,
}));

vi.mock('@/lib/email/sendEmail', () => ({ sendEmail }));

// El informe de deudas es obligatorio desde la primera ronda: sin un análisis
// cargado la evaluación no se cierra. Acá se entrega uno limpio —la subida y la
// lectura del PDF tienen sus propios tests— para poder probar la decisión.
const { cleanReport } = vi.hoisted(() => ({
  cleanReport: {
    read: true,
    issuedAt: new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10),
    rut: '76123456-0',
    debtor: 'CATEDRAL PROPIEDADES SPA',
    totalDebtClp: 0,
    creditors: 0,
    currentClp: 0,
    overdueClp: 0,
    writtenOffClp: 0,
    summary: 'Informe leído',
    notes: [],
  },
}));

// El informe se puede cambiar por caso: el limpio es el default y `debtDocs.report`
// permite probar un informe con riesgo de crédito en el mismo archivo.
const { debtDocs } = vi.hoisted(() => ({ debtDocs: { report: null as unknown } }));

vi.mock('@/lib/kyb/documents', () => ({
  findDebtReportAnalysis: async () => debtDocs.report ?? cleanReport,
  isDebtReportFromOwner: async () => true,
}));

import {
  autopilotSolicitud,
  normalizeAnswers,
  notifyManualDecision,
  submitSolicitudAnswers,
} from './solicitudAutopilot';
import type { Solicitud } from './solicitudes';

const TOKEN = 'a'.repeat(43);

function base(overrides: Partial<Solicitud> = {}, payload: Solicitud['payload'] = {}): Solicitud {
  return {
    id: 'sol-1',
    kind: 'corredora',
    name: 'Camila Rojas',
    email: 'camila@gmail.com',
    phone: '+56 9 1234 5678',
    company: 'Catedral Propiedades',
    message: null,
    payload: {
      rut: '76123456-0',
      coverage: 'nacional',
      regions: [],
      website: null,
      ...payload,
    },
    status: 'Recibida',
    createdAt: '2026-10-29T10:00:00.000Z',
    ...overrides,
  };
}

const COMPLETA = base(
  { email: 'camila@catedralpropiedades.cl' },
  { website: 'https://catedralpropiedades.cl' }
);

beforeEach(() => {
  updateSolicitudReview.mockReset();
  getSolicitud.mockReset();
  listSolicitudesForReview.mockReset();
  findSolicitudByAnswerToken.mockReset();
  sendEmail.mockReset();

  sendEmail.mockResolvedValue({ sent: true, skipped: false });
  listSolicitudesForReview.mockResolvedValue([]);

  // El store falso refleja lo que el autómata escribe, para que la segunda
  // lectura (la de las respuestas) vea lo mismo que vería la base.
  updateSolicitudReview.mockImplementation(async (id: string, patch: Record<string, unknown>) => {
    const payload: Solicitud['payload'] = { ...COMPLETA.payload };
    if (patch.evaluation) payload[REVIEW_KEYS.evaluation] = patch.evaluation;
    if (Array.isArray(patch.answers)) payload[REVIEW_KEYS.answers] = patch.answers;
    if (patch.answerTokenHash === null) delete payload[REVIEW_KEYS.tokenHash];
    else if (typeof patch.answerTokenHash === 'string') {
      payload[REVIEW_KEYS.tokenHash] = patch.answerTokenHash;
    }
    if (typeof patch.answerTokenExpiresAt === 'string') {
      payload[REVIEW_KEYS.tokenExpiresAt] = patch.answerTokenExpiresAt;
    }
    return {
      ok: true,
      found: true,
      persisted: true,
      solicitud: {
        ...COMPLETA,
        id,
        status: (patch.status as Solicitud['status']) ?? COMPLETA.status,
        payload,
      },
    };
  });
});

describe('autopilotSolicitud', () => {
  it('acepta sola y avisa al solicitante, sin emitir token de respuestas', async () => {
    const result = await autopilotSolicitud({
      ...COMPLETA,
      payload: {
        ...COMPLETA.payload,
        [REVIEW_KEYS.answers]: [{ id: 'debt_report', answer: 'informe-1' }],
      },
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('Aceptada');
    // Tres correos, uno por paso: el de la evaluación, el de la aprobación y el
    // de las condiciones del alta que nace en Calificado, con perfil y precios.
    expect(sendEmail).toHaveBeenCalledTimes(3);

    const [evaluating, mail, qualified] = sendEmail.mock.calls.map(([sent]) => sent);
    expect(evaluating.subject).toMatch(/Estamos evaluando/);
    expect(mail.to).toBe('camila@catedralpropiedades.cl');
    // El resultado se anuncia como «recibido» y no como «aceptado»: `Aceptada`
    // es el nombre de una etapa y en la bandeja se lee como el final del trámite.
    expect(mail.subject).toContain('recibido');
    expect(qualified.subject).toMatch(/calificada/);
    expect(result.evaluatingEmail?.sent).toBe(true);
    expect(qualified.text).toContain('Perfil de socio:');
    expect(qualified.text).toMatch(/· \d+ usuarios?/);

    // Dos movimientos de estado: el paso por En_Evaluacion y el estado final. El
    // token se borra al aceptar para que un enlace viejo no siga abriendo el
    // formulario. Después hay una escritura más, sin estado, que anota el alta
    // creada a partir del registro.
    const statuses = updateSolicitudReview.mock.calls
      .map(([, patch]) => patch.status)
      .filter(Boolean);
    expect(statuses).toEqual(['En_Evaluacion', 'Aceptada']);
    expect(updateSolicitudReview.mock.calls[1][1].answerTokenHash).toBeNull();
    expect(result.alta?.id).toBeTruthy();
  });

  it('un profesional con Gmail se acepta y recibe sus correos como profesional', async () => {
    // El mock general devuelve siempre la ficha de corredora; acá se refleja la
    // ficha del profesional para poder revisar sus correos.
    const agente = base(
      { id: 'sol-agente-1', kind: 'agente', name: 'Ana Pérez', company: null, email: 'ana@gmail.com' },
      {
        website: null,
        hasWebsite: false,
        hasCompanyEmail: false,
        [REVIEW_KEYS.answers]: [{ id: 'debt_report', answer: 'informe-1' }],
      }
    );
    updateSolicitudReview.mockImplementation(async (id: string, patch: Record<string, unknown>) => {
      const payload: Solicitud['payload'] = { ...agente.payload };
      if (patch.evaluation) payload[REVIEW_KEYS.evaluation] = patch.evaluation;
      return {
        ok: true,
        found: true,
        persisted: true,
        solicitud: {
          ...agente,
          id,
          status: (patch.status as Solicitud['status']) ?? agente.status,
          payload,
        },
      };
    });

    const result = await autopilotSolicitud(agente);

    expect(result.ok).toBe(true);
    expect(result.status).toBe('Aceptada');
    expect(sendEmail).toHaveBeenCalledTimes(3);
    const [evaluating, accepted, qualified] = sendEmail.mock.calls.map(([sent]) => sent);
    // La evaluación le dice que Gmail es válido y no le pide dominio propio.
    expect(evaluating.text).toMatch(/Gmail es válido/i);
    expect(evaluating.text).toMatch(/no necesitas dominio propio/i);
    expect(evaluating.text).not.toContain('tamaño de la empresa');
    // La aprobación y la calificación usan el mismo lenguaje de profesional.
    expect(accepted.subject).toBe('Hemos recibido tu solicitud');
    expect(qualified.subject).toMatch(/Tu registro quedó calificado/);
    expect(qualified.text).toContain('Perfil de socio: Profesional');
    expect(qualified.html).toContain('Alta profesional');
    expect(qualified.html).not.toContain('Alta de empresas');
    expect(qualified.text).toMatch(/Sugerido para tu perfil: Básico/);
  });

  it('pide información con las preguntas y un enlace nuevo', async () => {
    const result = await autopilotSolicitud(base());

    expect(result.status).toBe('Pendiente_Informacion');
    const [, patch] = updateSolicitudReview.mock.calls[1];
    expect(patch.answerTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(typeof patch.answerTokenExpiresAt).toBe('string');

    // Primero el paso Evaluando, después el pedido de información.
    const [evaluating, mail] = sendEmail.mock.calls.map(([sent]) => sent);
    expect(evaluating.subject).toMatch(/Estamos evaluando/);
    expect(mail.text).toContain('/socios/responder/');
    expect(mail.text).toContain('sitio web');
    expect(mail.text).toContain('proveedor gratuito');
  });

  it('no evalúa una solicitud que ya está en un estado terminal', async () => {
    const result = await autopilotSolicitud(base({ status: 'Calificado' }));

    expect(result.ok).toBe(false);
    expect(result.code).toBe('conflict');
    expect(updateSolicitudReview).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('una solicitud de propietario no entra al autómata', async () => {
    const result = await autopilotSolicitud(base({ kind: 'propuestas' }));

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid');
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('submitSolicitudAnswers', () => {
  const evaluation = {
    score: 77,
    decision: 'Pendiente_Informacion',
    checks: [],
    questions: [
      { id: 'sitio', question: '¿Cuál es el sitio de la empresa?' },
      { id: 'correo', question: '¿Cuál es el correo corporativo?' },
      { id: 'debt_report', question: 'Adjunta el informe de deudas de la CMF.' },
    ],
    reasons: [],
    createdAt: '2026-10-29T10:00:00.000Z',
  };

  const pendiente = base(
    { status: 'Pendiente_Informacion' },
    {
      [REVIEW_KEYS.evaluation]: evaluation,
      [REVIEW_KEYS.tokenExpiresAt]: new Date(Date.now() + 86_400_000).toISOString(),
    }
  );

  it('vuelve a evaluar con lo aclarado y avisa el resultado', async () => {
    findSolicitudByAnswerToken.mockResolvedValue(pendiente);

    const result = await submitSolicitudAnswers(TOKEN, [
      { id: 'sitio', answer: 'https://catedralpropiedades.cl' },
      { id: 'correo', answer: 'camila@catedralpropiedades.cl' },
      { id: 'debt_report', answer: 'informe-1' },
    ]);

    expect(result.ok).toBe(true);
    expect(result.status).toBe('Aceptada');
    // La re-evaluación también anuncia el paso y después el resultado.
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail.mock.calls[0][0].subject).toMatch(/Estamos evaluando/);
    expect(sendEmail.mock.calls[1][0].subject).toContain('recibido');
  });

  it('un token con forma inválida no llega a la base', async () => {
    const result = await submitSolicitudAnswers('corto', []);

    expect(result.code).toBe('invalid');
    expect(findSolicitudByAnswerToken).not.toHaveBeenCalled();
  });

  it('un enlace vencido no se acepta', async () => {
    findSolicitudByAnswerToken.mockResolvedValue(
      base(
        { status: 'Pendiente_Informacion' },
        {
          [REVIEW_KEYS.evaluation]: evaluation,
          [REVIEW_KEYS.tokenExpiresAt]: '2026-10-01T00:00:00.000Z',
        }
      )
    );

    const result = await submitSolicitudAnswers(TOKEN, [
      { id: 'sitio', answer: 'https://catedralpropiedades.cl' },
      { id: 'correo', answer: 'camila@catedralpropiedades.cl' },
    ]);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('conflict');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('una respuesta vacía no se guarda a medias', async () => {
    findSolicitudByAnswerToken.mockResolvedValue(pendiente);

    const result = await submitSolicitudAnswers(TOKEN, [
      { id: 'sitio', answer: 'https://catedralpropiedades.cl' },
      { id: 'correo', answer: '' },
    ]);

    expect(result.code).toBe('invalid');
    expect(updateSolicitudReview).not.toHaveBeenCalled();
  });
});

describe('normalizeAnswers', () => {
  const questions = [
    { id: 'sitio', question: '¿Sitio?' },
    { id: 'correo', question: '¿Correo?' },
  ];

  it('descarta una respuesta que no corresponde a una pregunta de la ronda', () => {
    const result = normalizeAnswers(questions, [
      { id: 'sitio', answer: 'https://x.cl' },
      { id: 'otra', answer: 'texto libre' },
    ]);

    expect(result.ok).toBe(false);
  });

  it('exige que estén todas', () => {
    const result = normalizeAnswers(questions, [{ id: 'sitio', answer: 'https://x.cl' }]);

    expect(result.ok).toBe(false);
  });
});

describe('notifyManualDecision', () => {
  it('avisa el rechazo cuando lo decide una persona del equipo', async () => {
    await notifyManualDecision(base({ status: 'Rechazada' }), 'Rechazada');

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0].subject).toContain('registro');
  });

  it('no manda nada por un estado intermedio', async () => {
    const result = await notifyManualDecision(base(), 'En_Evaluacion');

    expect(result).toBeNull();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
