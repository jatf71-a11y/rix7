/**
 * @vitest-environment node
 *
 * Tests de `/api/solicitudes`: el alta es pública y está limitada; el listado
 * es solo para el equipo y acepta el filtro de las pestañas.
 *
 * El store y el guard se mockean para ejercitar los caminos sin Supabase real;
 * la validación que se prueba es la de verdad (`normalizeSolicitud`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  createSolicitud,
  findActivePropuestaByRol,
  getSolicitud,
  listSolicitudes,
  updateSolicitudStatus,
  requireAdmin,
  sendEmail,
  autopilotSolicitud,
  notifyManualDecision,
  verifyRolSII,
} = vi.hoisted(() => ({
  createSolicitud: vi.fn(),
  findActivePropuestaByRol: vi.fn(),
  getSolicitud: vi.fn(),
  listSolicitudes: vi.fn(),
  updateSolicitudStatus: vi.fn(),
  requireAdmin: vi.fn(),
  sendEmail: vi.fn(),
  autopilotSolicitud: vi.fn(),
  notifyManualDecision: vi.fn(),
  verifyRolSII: vi.fn(),
}));

vi.mock('@/lib/data/solicitudesStore', () => ({
  createSolicitud,
  findActivePropuestaByRol,
  getSolicitud,
  listSolicitudes,
  updateSolicitudStatus,
}));
// El autómata se mockea: acá se prueba la ruta (que lo dispare y que no haga
// fallar el alta), no las reglas del motor, que tienen su propio test.
vi.mock('@/lib/data/solicitudAutopilot', () => ({
  autopilotSolicitud,
  notifyManualDecision,
  isSocioRegistro: (kind: string) => kind === 'corredora' || kind === 'inmobiliaria' || kind === 'agente',
}));
vi.mock('@/lib/data/siiRol', () => ({ verifyRolSII }));
vi.mock('@/lib/supabase/auth-guard', () => ({ requireAdmin }));
vi.mock('@/lib/email/sendEmail', () => ({
  sendEmail: (...args: unknown[]) => sendEmail(...args),
  isEmailConfigured: () => true,
}));

// El rate limit vive en estado de módulo: cada test arranca con el contador en
// cero (`vi.resetModules()` + import dinámico).
let route: typeof import('./route');

const registro = {
  kind: 'corredora',
  name: 'Camila Rojas',
  email: 'camila@example.cl',
  phone: '+56 2 2345 6789',
  consent: true,
  company: 'Catedral Propiedades',
  rut: '76.123.456-0',
  role: 'Gerente comercial',
  coverage: 'regional',
  regions: ['Valparaíso', 'Región Metropolitana de Santiago'],
};

const valida = {
  kind: 'propuestas',
  name: 'Ana Pérez',
  email: 'ana@example.cl',
  phone: '+56 9 1234 5678',
  consent: true,
  operation: 'sale',
  property_type: 'apartment',
  region: 'Región Metropolitana de Santiago',
  commune: 'Providencia',
  address: 'Av. Providencia 1234',
  expected_price: '120000000',
  rol: '15234-67',
  urgency: '3_meses',
  shareConsent: true,
  message: 'Departamento arrendado hasta marzo.',
};

const post = (body: unknown, ip = '1.2.3.4') =>
  new NextRequest('http://localhost/api/solicitudes', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
  });

const get = (query = '') => new NextRequest(`http://localhost/api/solicitudes${query}`);

const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/solicitudes', {
    method: 'PATCH',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

beforeEach(async () => {
  vi.resetModules();
  route = await import('./route');
  createSolicitud.mockReset();
  listSolicitudes.mockReset();
  updateSolicitudStatus.mockReset();
  requireAdmin.mockReset();
  createSolicitud.mockResolvedValue({ ok: true, id: 's1', persisted: true });
  findActivePropuestaByRol.mockReset();
  findActivePropuestaByRol.mockResolvedValue(null);
  getSolicitud.mockReset();
  getSolicitud.mockResolvedValue({
    id: 's1',
    kind: 'corredora',
    status: 'Recibida',
    name: 'Camila Rojas',
    email: 'camila@example.cl',
  });
  autopilotSolicitud.mockReset();
  autopilotSolicitud.mockResolvedValue({
    ok: true,
    status: 'Pendiente_Informacion',
    evaluation: { decision: 'Pendiente_Informacion' },
    questions: [{ id: 'sitio', question: '¿Cuál es el sitio?' }],
  });
  notifyManualDecision.mockReset();
  notifyManualDecision.mockResolvedValue({ sent: true, skipped: false });
  verifyRolSII.mockReset();
  verifyRolSII.mockResolvedValue({ status: 'verified' });
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ sent: true, skipped: false });
  vi.stubEnv('SOLICITUDES_EMAIL_TO', 'equipo@example.cl');
  listSolicitudes.mockResolvedValue({ solicitudes: [], source: 'supabase', persistent: true });
  updateSolicitudStatus.mockResolvedValue({
    ok: true,
    found: true,
    persisted: true,
    solicitud: { id: 's1', status: 'Pendiente_Informacion' },
  });
  requireAdmin.mockResolvedValue({ ok: true, role: 'admin', devBypass: false });
}, 60_000); // recarga la ruta en cada test: bajo carga supera los 15 s por defecto

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/solicitudes', () => {
  it('registra una solicitud de propuestas válida y devuelve el folio', async () => {
    const response = await route.POST(post(valida));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      id: 's1',
      persisted: true,
    });

    expect(createSolicitud).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'propuestas',
        name: 'Ana Pérez',
        payload: expect.objectContaining({
          commune: 'Providencia',
          expected_price: 120_000_000,
          rol: '15234-67',
        }),
      })
    );
  });

  it('no requiere sesión: quien publica todavía no tiene cuenta', async () => {
    await route.POST(post(valida));
    expect(requireAdmin).not.toHaveBeenCalled();
  });

  it('avisa por correo al equipo cuando entra un registro de empresa', async () => {
    const response = await route.POST(post(registro));

    expect(response.status).toBe(201);

    const mails = sendEmail.mock.calls.map(([mail]) => mail as { to: string; subject: string; text: string });
    // Dos destinatarios distintos: el equipo que revisa y la persona que se
    // registró. Antes solo existía el primero.
    const team = mails.find((mail) => mail.to === 'equipo@example.cl');
    expect(team).toBeDefined();
    expect(team?.subject).toContain('Corredora');
    expect(team?.text).toContain('RUT: 76.123.456-0');
    expect(team?.text).toContain('Valparaíso');
  });

  it('acusa recibo al solicitante con el paso Recibida', async () => {
    await route.POST(post(registro));

    const mails = sendEmail.mock.calls.map(([mail]) => mail as { to: string; subject: string; text: string });
    const applicant = mails.find((mail) => mail.to === 'camila@example.cl');

    expect(applicant).toBeDefined();
    expect(applicant?.subject).toBe('Recibimos tu registro en Rix7');
    expect(applicant?.text).toMatch(/etapa «Recibida»/);
    // El detalle de la evaluación lo manda el autómata al entrar en ese estado.
    expect(applicant?.text).not.toMatch(/datos que nos entregaste/);
  });

  it('evalúa y mueve solo un registro de socio, y devuelve en qué quedó', async () => {
    const response = await route.POST(post(registro));
    const body = await response.json();

    expect(autopilotSolicitud).toHaveBeenCalledTimes(1);
    expect(body.autopilot).toMatchObject({
      status: 'Pendiente_Informacion',
      decision: 'Pendiente_Informacion',
    });
  });

  it('un propietario no pasa por el autómata: su solicitud no es un registro', async () => {
    await route.POST(post(valida));

    expect(autopilotSolicitud).not.toHaveBeenCalled();
  });

  it('si el autómata falla, el alta igual queda guardada', async () => {
    autopilotSolicitud.mockRejectedValue(new Error('motor caído'));

    const response = await route.POST(post(registro));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ success: true, id: 's1' });
  });

  it('una solicitud de propietario avisa al equipo y le acusa recibo con enlace de estado', async () => {
    const response = await route.POST(post(valida));
    expect(response.status).toBe(201);

    const mails = sendEmail.mock.calls.map(([mail]) => mail as { to: string; subject: string; text: string });
    const team = mails.find((mail) => mail.to === 'equipo@example.cl');
    expect(team?.subject).toContain('Propietario');
    expect(team?.text).toContain('ROL: 15234-67');
    expect(team?.text).toContain('/admin/leads/propietarios');

    const owner = mails.find((mail) => mail.to === 'ana@example.cl');
    expect(owner?.subject).toBe('Recibimos tu propiedad en Rix7');
    expect(owner?.text).toMatch(/\/propietario\/estado\/[A-Za-z0-9_-]+/);
    expect(owner?.text).toContain('Referencia: s1');

    // En la base queda solo el hash del token, nunca el token en claro.
    const saved = createSolicitud.mock.calls[0][0] as { payload: Record<string, unknown> };
    expect(typeof saved.payload.propuestaStatusTokenHash).toBe('string');
    expect(String(saved.payload.propuestaStatusTokenHash)).toHaveLength(64);
  });

  it('rechaza un segundo pedido activo para el mismo ROL', async () => {
    findActivePropuestaByRol.mockResolvedValue({ id: 'existente', kind: 'propuestas' });

    const response = await route.POST(post(valida));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ success: false, duplicate: true });
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('rechaza una región inventada o una comuna de otra región', async () => {
    const region = await route.POST(post({ ...valida, region: 'Marte' }));
    const comuna = await route.POST(
      post({
        ...valida,
        region: 'Magallanes y de la Antártica Chilena',
        commune: 'Providencia',
      })
    );

    expect(region.status).toBe(400);
    expect(comuna.status).toBe(400);
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('exige la autorización para compartir con corredoras', async () => {
    const response = await route.POST(post({ ...valida, shareConsent: false }));

    expect(response.status).toBe(400);
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('sin destinatario configurado guarda igual y no inventa el envío', async () => {
    vi.stubEnv('SOLICITUDES_EMAIL_TO', '');

    const response = await route.POST(post(registro));

    expect(response.status).toBe(201);
    expect(createSolicitud).toHaveBeenCalled();
    // Sin destinatario del equipo no sale el aviso interno, pero el acuse al
    // solicitante no depende de esa variable: es su único aviso.
    const mails = sendEmail.mock.calls.map(([mail]) => mail as { to: string });
    expect(mails.some((mail) => mail.to === 'equipo@example.cl')).toBe(false);
    expect(mails.some((mail) => mail.to === 'camila@example.cl')).toBe(true);
  });

  it('si el aviso falla, la solicitud igual queda guardada', async () => {
    sendEmail.mockRejectedValue(new Error('Resend caído'));

    const response = await route.POST(post(registro));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ success: true, id: 's1' });
    expect(createSolicitud).toHaveBeenCalledTimes(1);
  });

  it('rechaza un tipo desconocido sin llegar al store', async () => {
    const response = await route.POST(post({ ...valida, kind: 'vendedor' }));

    expect(response.status).toBe(400);
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('rechaza un ROL inválido sin llegar al store', async () => {
    const response = await route.POST(post({ ...valida, rol: 'sin-rol' }));

    expect(response.status).toBe(400);
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('rechaza un ROL que el SII no asocia a la dirección', async () => {
    verifyRolSII.mockResolvedValue({
      status: 'mismatch',
      error: 'El ROL no corresponde a la dirección indicada según el SII.',
    });

    const response = await route.POST(post(valida));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: 'rol_sii_mismatch',
    });
    expect(verifyRolSII).toHaveBeenCalledWith({
      rol: '15234-67',
      address: 'Av. Providencia 1234',
      comuna: 'Providencia',
    });
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('si el SII no responde, la solicitud de propietario igual se guarda', async () => {
    verifyRolSII.mockResolvedValue({ status: 'unverified', error: 'sin red' });

    const response = await route.POST(post(valida));

    expect(response.status).toBe(201);
    expect(createSolicitud).toHaveBeenCalledTimes(1);
  });

  it('rechaza una solicitud de propuestas sin precio o sin ROL', async () => {
    const sinPrecio = await route.POST(post({ ...valida, expected_price: '' }));
    const sinRol = await route.POST(post({ ...valida, rol: '' }));

    expect(sinPrecio.status).toBe(400);
    expect(sinRol.status).toBe(400);
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('rechaza un cuerpo que no es JSON', async () => {
    const response = await route.POST(post('{roto'));

    expect(response.status).toBe(400);
    expect(createSolicitud).not.toHaveBeenCalled();
  });

  it('avisa cuando la solicitud no se pudo guardar', async () => {
    createSolicitud.mockResolvedValue({ ok: false, persisted: true, error: 'boom' });

    const response = await route.POST(post(valida));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ success: false });
  });

  it('informa cuando se guardó sin persistir (desarrollo sin Supabase)', async () => {
    createSolicitud.mockResolvedValue({ ok: true, id: 'memoria-1', persisted: false });

    const response = await route.POST(post(valida));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ persisted: false });
  });

  it('corta la ráfaga de una misma IP con 429', async () => {
    let limitado = 0;
    for (let i = 0; i < 45; i += 1) {
      const response = await route.POST(post(valida, '9.9.9.9'));
      if (response.status === 429) limitado += 1;
    }

    expect(limitado).toBeGreaterThan(0);
    expect(createSolicitud.mock.calls.length).toBeLessThan(45);
  });
});

describe('GET /api/solicitudes', () => {
  it('responde 403 cuando el guard rechaza', async () => {
    requireAdmin.mockResolvedValue({
      ok: false,
      response: Response.json({ success: false }, { status: 403 }),
    });

    const response = await route.GET(get());

    expect(response.status).toBe(403);
    expect(listSolicitudes).not.toHaveBeenCalled();
  });

  it('devuelve el listado con su origen y si persiste', async () => {
    listSolicitudes.mockResolvedValue({
      solicitudes: [{ id: 's1', kind: 'propuestas' }],
      source: 'supabase',
      persistent: true,
    });

    const response = await route.GET(get());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.source).toBe('supabase');
    expect(body.persistent).toBe(true);
  });

  it('pasa el filtro de tipo al store', async () => {
    await route.GET(get('?kind=corredora'));

    expect(listSolicitudes).toHaveBeenCalledWith('corredora');
  });

  it('rechaza un filtro desconocido en vez de devolver todo', async () => {
    const response = await route.GET(get('?kind=otra'));

    expect(response.status).toBe(400);
    expect(listSolicitudes).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/solicitudes', () => {
  it('responde 403 cuando el guard rechaza y no toca la solicitud', async () => {
    requireAdmin.mockResolvedValue({
      ok: false,
      response: Response.json({ success: false }, { status: 403 }),
    });

    const response = await route.PATCH(patch({ id: 's1', status: 'Pendiente_Informacion' }));

    expect(response.status).toBe(403);
    expect(updateSolicitudStatus).not.toHaveBeenCalled();
  });

  it('cambia el estado y devuelve la fila actualizada', async () => {
    const response = await route.PATCH(patch({ id: 's1', status: 'Pendiente_Informacion' }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(updateSolicitudStatus).toHaveBeenCalledWith('s1', 'Pendiente_Informacion');
    expect(body).toMatchObject({ success: true, solicitud: { id: 's1', status: 'Pendiente_Informacion' } });
  });

  it('rechaza un estado que no es del ciclo sin llegar al store', async () => {
    const response = await route.PATCH(patch({ id: 's1', status: 'pagada' }));

    expect(response.status).toBe(400);
    expect(updateSolicitudStatus).not.toHaveBeenCalled();
  });

  it('rechaza un id con forma inválida sin llegar al store', async () => {
    const response = await route.PATCH(patch({ id: 'x'.repeat(200), status: 'Aceptada' }));

    expect(response.status).toBe(400);
    expect(updateSolicitudStatus).not.toHaveBeenCalled();
  });

  it('rechaza un cuerpo que no es JSON', async () => {
    const response = await route.PATCH(patch('{roto'));

    expect(response.status).toBe(400);
    expect(updateSolicitudStatus).not.toHaveBeenCalled();
  });

  it('devuelve 404 cuando la solicitud ya no existe', async () => {
    updateSolicitudStatus.mockResolvedValue({
      ok: false,
      found: false,
      persisted: true,
      error: 'No encontramos esa solicitud.',
    });

    const response = await route.PATCH(patch({ id: 's9', status: 'Aceptada' }));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ success: false });
  });

  it('avisa al solicitante cuando el equipo mueve el estado a rechazado', async () => {
    updateSolicitudStatus.mockResolvedValue({
      ok: true,
      found: true,
      persisted: true,
      solicitud: {
        id: 's1',
        kind: 'corredora',
        status: 'Rechazada',
        name: 'Camila Rojas',
        email: 'camila@example.cl',
      },
    });

    const response = await route.PATCH(patch({ id: 's1', status: 'Rechazada' }));

    expect(response.status).toBe(200);
    expect(notifyManualDecision).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's1', status: 'Rechazada' }),
      'Rechazada'
    );
  });

  it('no repite el correo si el estado no cambió', async () => {
    getSolicitud.mockResolvedValue({
      id: 's1',
      kind: 'corredora',
      status: 'Aceptada',
      name: 'Camila Rojas',
      email: 'camila@example.cl',
    });
    updateSolicitudStatus.mockResolvedValue({
      ok: true,
      found: true,
      persisted: true,
      solicitud: { id: 's1', kind: 'corredora', status: 'Aceptada' },
    });

    await route.PATCH(patch({ id: 's1', status: 'Aceptada' }));

    expect(notifyManualDecision).not.toHaveBeenCalled();
  });

  it('distingue un fallo de la base (500) de una fila inexistente (404)', async () => {
    updateSolicitudStatus.mockResolvedValue({
      ok: false,
      found: true,
      persisted: true,
      error: 'deadlock detected',
    });

    const response = await route.PATCH(patch({ id: 's1', status: 'Aceptada' }));

    expect(response.status).toBe(500);
  });

  it('mueve un pedido de propietario a su propia etapa y le avisa por correo', async () => {
    const propuesta = {
      id: 'p1',
      kind: 'propuestas',
      status: 'Recibida',
      name: 'Ana Pérez',
      email: 'ana@example.cl',
      phone: '+56 9 1234 5678',
      company: null,
      message: null,
      payload: { rol: '15234-67', urgency: '3_meses' },
      createdAt: '2026-10-21T12:00:00Z',
    };
    getSolicitud.mockResolvedValue(propuesta);
    updateSolicitudStatus.mockResolvedValue({
      ok: true,
      found: true,
      persisted: true,
      solicitud: {
        ...propuesta,
        status: 'En_Revision',
        payload: {
          ...propuesta.payload,
          assignedTo: 'Ana',
          propuestaNotes: [
            { text: 'Llamé al propietario.', author: 'equipo@example.cl', at: expect.any(String) },
          ],
          propuestaStatusTokenHash: expect.any(String),
        },
      },
    });

    const response = await route.PATCH(
      patch({ id: 'p1', status: 'En_Revision', note: 'Llamé al propietario.', assignedTo: 'Ana' })
    );

    expect(response.status).toBe(200);
    expect(updateSolicitudStatus).toHaveBeenCalledWith(
      'p1',
      'En_Revision',
      expect.objectContaining({
        assignedTo: 'Ana',
        propuestaNotes: [expect.objectContaining({ text: 'Llamé al propietario.' })],
      })
    );

    const mails = sendEmail.mock.calls.map(([mail]) => mail as { to: string; subject: string; text: string });
    const owner = mails.find((mail) => mail.to === 'ana@example.cl');
    expect(owner?.subject).toBe('Tu solicitud en Rix7: En revisión');
    expect(owner?.text).toMatch(/\/propietario\/estado\//);
  });

  it('no deja pasar estados de socio a un pedido de propietario', async () => {
    getSolicitud.mockResolvedValue({
      id: 'p1',
      kind: 'propuestas',
      status: 'Recibida',
      name: 'Ana',
      email: 'ana@example.cl',
      payload: {},
    });

    const response = await route.PATCH(patch({ id: 'p1', status: 'Operando' }));

    expect(response.status).toBe(400);
    expect(updateSolicitudStatus).not.toHaveBeenCalled();
  });

  it('no guarda notas ni responsable en una solicitud de socio', async () => {
    const response = await route.PATCH(patch({ id: 's1', note: 'nota' }));

    expect(response.status).toBe(400);
    expect(updateSolicitudStatus).not.toHaveBeenCalled();
  });

  it('guarda una nota sin cambiar el estado del propietario', async () => {
    const propuesta = {
      id: 'p1',
      kind: 'propuestas',
      status: 'En_Revision',
      name: 'Ana',
      email: 'ana@example.cl',
      payload: { rol: '15234-67' },
    };
    getSolicitud.mockResolvedValue(propuesta);
    updateSolicitudStatus.mockResolvedValue({
      ok: true,
      found: true,
      persisted: true,
      solicitud: {
        ...propuesta,
        payload: { ...propuesta.payload, propuestaNotes: [{ text: 'Nota', author: 'Equipo Rix7', at: 'x' }] },
      },
    });

    const response = await route.PATCH(patch({ id: 'p1', note: 'Nota' }));

    expect(response.status).toBe(200);
    expect(updateSolicitudStatus).toHaveBeenCalledWith(
      'p1',
      'En_Revision',
      expect.objectContaining({ propuestaNotes: expect.any(Array) })
    );
    // Una nota interna no manda correo al propietario.
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
