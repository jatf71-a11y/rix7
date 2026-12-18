/**
 * @vitest-environment node
 *
 * Tests de `/api/registro`: alta pública validada, constancia antes del correo
 * y listado solo para el equipo.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const {
  createSignup,
  listSignups,
  sendEmail,
  isEmailConfigured,
  requireAdmin,
  verifyTurnstile,
} = vi.hoisted(() => ({
  createSignup: vi.fn(),
  listSignups: vi.fn(),
  sendEmail: vi.fn(),
  isEmailConfigured: vi.fn(),
  requireAdmin: vi.fn(),
  verifyTurnstile: vi.fn(),
}));

vi.mock('@/lib/data/signupsStore', () => ({ createSignup, listSignups }));
vi.mock('@/lib/email/sendEmail', () => ({ sendEmail, isEmailConfigured }));
vi.mock('@/lib/supabase/auth-guard', () => ({ requireAdmin }));
vi.mock('@/lib/utils/turnstile', () => ({ verifyTurnstile }));

let route: typeof import('./route');

const body = {
  name: 'María José Rojas',
  email: 'Maria.Rojas@Example.CL',
  phone: '9 8765 4321',
  consents: { personal_data: true, terms: true, marketing: false, third_party: false },
  turnstileToken: 'token-ok',
};

const post = (payload: unknown, ip = '1.2.3.4') =>
  new Request('http://localhost/api/registro', {
    method: 'POST',
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
  }) as any;

beforeEach(async () => {
  vi.resetModules();
  route = await import('./route');
  createSignup.mockReset();
  listSignups.mockReset();
  sendEmail.mockReset();
  isEmailConfigured.mockReset();
  requireAdmin.mockReset();
  verifyTurnstile.mockReset();

  createSignup.mockResolvedValue({ ok: true, persisted: true });
  listSignups.mockResolvedValue({ signups: [], source: 'supabase', persistent: true });
  sendEmail.mockResolvedValue({ sent: true, skipped: false });
  isEmailConfigured.mockReturnValue(true);
  verifyTurnstile.mockResolvedValue({ ok: true, skipped: false });
  requireAdmin.mockResolvedValue({ ok: true, role: 'admin', devBypass: false });
});

describe('POST /api/registro', () => {
  it('guarda el alta con el teléfono canónico y manda la bienvenida', async () => {
    const res = await route.POST(post(body));
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(json.success).toBe(true);
    expect(json.stored).toEqual({ saved: true, persistent: true });
    expect(createSignup).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'María José Rojas',
        email: 'maria.rojas@example.cl',
        phone: '+56 9 8765 4321',
        consents: body.consents,
      })
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'maria.rojas@example.cl' })
    );
  });

  it('rechaza un alta sin autorizaciones obligatorias antes de Turnstile', async () => {
    const res = await route.POST(
      post({ ...body, consents: { personal_data: true, terms: false } })
    );
    expect(res.status).toBe(400);
    expect(createSignup).not.toHaveBeenCalled();
    expect(verifyTurnstile).not.toHaveBeenCalled();
  });

  it('rechaza un nombre de un solo carácter y un teléfono inválido', async () => {
    const name = await route.POST(post({ ...body, name: 'A' }));
    expect(name.status).toBe(400);

    const phone = await route.POST(post({ ...body, phone: '1234' }));
    expect(phone.status).toBe(400);
    expect(createSignup).not.toHaveBeenCalled();
  });

  it('rechaza si Turnstile no valida', async () => {
    verifyTurnstile.mockResolvedValue({ ok: false, error: 'No pudimos verificar que eres una persona.' });
    const res = await route.POST(post(body));
    expect(res.status).toBe(400);
    expect(createSignup).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('responde 500 y no manda correo si no se pudo guardar la constancia', async () => {
    createSignup.mockResolvedValue({ ok: false, persisted: true, error: 'db caída' });
    const res = await route.POST(post(body));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.success).toBe(false);
    expect(json.stored).toEqual({ saved: false, persistent: true });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('corta la ráfaga de una misma IP', async () => {
    let limited = 0;
    for (let i = 0; i < 14; i += 1) {
      const res = await route.POST(post(body, '9.9.9.9'));
      if (res.status === 429) limited += 1;
    }
    expect(limited).toBeGreaterThan(0);
  });

  it('rechaza cuerpos que no son JSON', async () => {
    const res = await route.POST(post('{roto'));
    expect(res.status).toBe(400);
  });
});

describe('GET /api/registro', () => {
  it('responde la negativa del guard', async () => {
    requireAdmin.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ success: false }), { status: 403 }),
    });
    const res = await route.GET();
    expect(res.status).toBe(403);
    expect(listSignups).not.toHaveBeenCalled();
  });

  it('propaga el error de lectura en vez de devolver una lista vacía', async () => {
    listSignups.mockResolvedValue({
      signups: [],
      source: 'supabase',
      persistent: true,
      error: 'No se pudieron leer los registros: boom',
    });
    const res = await route.GET();
    const json = await res.json();
    expect(res.status).toBe(500);
    expect(json.success).toBe(false);
  });

  it('lista los registros para el equipo', async () => {
    listSignups.mockResolvedValue({
      signups: [{ id: 'sign-1', name: 'Javier', email: 'javier@example.cl' }],
      source: 'supabase',
      persistent: true,
    });
    const res = await route.GET();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.data).toHaveLength(1);
  });
});
