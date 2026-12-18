/**
 * Alta del panel para una empresa aceptada.
 *
 * Para que `/socio` abra hacen falta dos cosas: una ficha en `partners` y una
 * cuenta con `app_metadata.role = member` y `partner_id` apuntando a esa ficha.
 * Esto crea —o reutiliza— la ficha y deja la cuenta lista:
 *
 * - Si la persona ya tiene cuenta con ese correo, se le escribe el rol y el
 *   vínculo (sin degradar a un admin, ver `linkMetadata`).
 * - Si no la tiene, se crea confirmada y se genera un enlace mágico de un solo
 *   uso para que entre sin contraseña, que es como entra todo el portal.
 *
 * Necesita la clave de servicio (`SUPABASE_SERVICE_ROLE_KEY`): `app_metadata`
 * solo lo escribe el servidor y la tabla `partners` solo deja escribir a un
 * admin. Sin esa clave no se puede habilitar el panel y se dice, en vez de
 * devolver un «listo» falso.
 */

import { linkMetadata } from '@/lib/data/socioAccounts';
import { SITE_URL } from '@/lib/site';
import { isServiceRoleConfigured } from '@/lib/supabase/admin';
import { slugify } from '@/lib/utils/text';
import type { KybApplication } from './types';

export interface ProvisionResult {
  ok: boolean;
  partnerId?: string;
  /** Cómo quedó la cuenta: existente vinculada, creada ahora o sin tocar. */
  account?: 'linked' | 'created' | 'none';
  /** Enlace mágico de un solo uso, si se pudo generar. */
  magicLink?: string;
  error?: string;
}

/**
 * Enlace del correo para entrar al panel.
 *
 * No se usa el `action_link` que devuelve Supabase: ese vuelve con los tokens en
 * el fragmento, y el cliente de `@supabase/ssr` —que trabaja con cookies— no los
 * canjea, así que el botón dejaba a la persona en `/socio` sin sesión. Acá se
 * arma la URL de `/auth/confirm`, que recibe el `token_hash` como parámetro, lo
 * verifica en el servidor y deja la sesión en cookies.
 */
export function confirmationUrl(hashedToken: string): string {
  const url = new URL('/auth/confirm', SITE_URL);
  url.searchParams.set('token_hash', hashedToken);
  url.searchParams.set('type', 'magiclink');
  url.searchParams.set('next', '/socio');
  return url.toString();
}

/** Id de la ficha: el slug de la razón social, acotado y sin colisiones obvias. */
export function partnerIdFor(application: Pick<KybApplication, 'legalName' | 'rut'>): string {
  const base = slugify(application.legalName) || 'empresa';
  const trimmed = base.slice(0, 60).replace(/-+$/, '');
  // El RUT desambigua dos empresas con el mismo nombre comercial.
  const suffix = application.rut.replace(/\D/g, '').slice(-4);
  return `${trimmed}-${suffix}`;
}

async function findUserByEmail(
  admin: Awaited<ReturnType<typeof serviceAdmin>>,
  email: string
): Promise<{ id: string; app_metadata?: unknown } | null> {
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(error.message);
    const users = data?.users ?? [];
    const match = users.find(
      (user) => (user.email ?? '').toLowerCase() === email.toLowerCase()
    );
    if (match) return { id: match.id, app_metadata: match.app_metadata };
    if (users.length < 1000) return null;
  }
  return null;
}

async function serviceAdmin() {
  const { createServiceRoleClient } = await import('@/lib/supabase/admin');
  return createServiceRoleClient();
}

/**
 * Deja una **cuenta existente o nueva** vinculada a una corredora, con enlace de
 * un solo uso.
 *
 * Es el paso 2 del alta, extraído para que la invitación de un usuario del socio
 * (`lib/data/partnerUsers.ts`) haga exactamente lo mismo: si se creara la cuenta
 * de otra forma, una persona invitada entraría sin `role` ni `partner_id` y el
 * panel le respondería 403 sin que nadie entienda por qué.
 */
export async function linkPartnerAccount(
  email: string,
  partnerId: string
): Promise<{ ok: boolean; account?: 'linked' | 'created'; magicLink?: string; error?: string }> {
  if (!isServiceRoleConfigured()) {
    return {
      ok: false,
      error: 'Falta SUPABASE_SERVICE_ROLE_KEY: no se puede vincular la cuenta al panel.',
    };
  }

  try {
    const admin = await serviceAdmin();
    const existing = await findUserByEmail(admin, email);
    let account: 'linked' | 'created';

    if (existing) {
      const { error } = await admin.auth.admin.updateUserById(existing.id, {
        app_metadata: linkMetadata(existing.app_metadata, partnerId),
      });
      if (error) return { ok: false, error: `No se pudo vincular la cuenta: ${error.message}` };
      account = 'linked';
    } else {
      const { error } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        app_metadata: linkMetadata(undefined, partnerId),
      });
      if (error) return { ok: false, error: `No se pudo crear la cuenta: ${error.message}` };
      account = 'created';
    }

    // Enlace de un solo uso. Si falla, la cuenta ya está vinculada y el correo
    // lleva igual el enlace al panel.
    let magicLink: string | undefined;
    try {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      if (!error) {
        const hashed = data?.properties?.hashed_token;
        magicLink = hashed ? confirmationUrl(hashed) : data?.properties?.action_link;
      }
    } catch {
      // Best-effort: el acceso por correo sigue disponible.
    }

    return { ok: true, account, magicLink };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Error inesperado al vincular la cuenta.',
    };
  }
}

export async function provisionCompanyPanel(
  application: KybApplication
): Promise<ProvisionResult> {
  if (!isServiceRoleConfigured()) {
    return {
      ok: false,
      error:
        'Falta SUPABASE_SERVICE_ROLE_KEY: no se puede crear la ficha ni vincular la cuenta del panel.',
    };
  }

  let partnerId = partnerIdFor(application);

  try {
    const admin = await serviceAdmin();

    // 1. Ficha de empresa. Si el alta vino de un registro de socio, el camino
    //    (`corredora`, `inmobiliaria` o `agente`) ya es una categoría válida y
    //    se guarda: sin eso la ficha de un profesional independiente quedaría
    //    «Sin clasificar» en /admin/empresas. En el alta directa no se inventa
    //    ninguna: la clasifica el equipo.
    const partnerKind =
      application.registrationKind === 'corredora' ||
      application.registrationKind === 'inmobiliaria' ||
      application.registrationKind === 'agente'
        ? application.registrationKind
        : null;

    // Se crea una sola vez: si la ficha ya existe (reintento o reevaluación),
    // no se sobrescriben los datos que el equipo pudo haber editado. Un upsert
    // con `ignoreDuplicates` resuelve la carrera sin un bucle.
    const { error: partnerError } = await admin.from('partners').upsert(
      {
        id: partnerId,
        slug: partnerId,
        name: application.legalName,
        ...(partnerKind ? { kind: partnerKind } : {}),
        logo: '',
        description:
          (partnerKind === 'agente'
            ? 'Profesional independiente verificado en Rix7'
            : 'Empresa verificada en el alta automática de Rix7') +
          ` (${new Date().toISOString().slice(0, 10)}).`,
        website: application.website,
        color: '#3B82F6',
        contact_phone: application.phone,
        contact_whatsapp: '',
        contact_email: application.email,
      },
      { onConflict: 'id', ignoreDuplicates: true }
    );

    if (partnerError) {
      return { ok: false, partnerId, error: `No se pudo crear la ficha: ${partnerError.message}` };
    }

    // 2 y 3. Cuenta vinculada y enlace de un solo uso. Es el mismo paso que usa
    //        la invitación de un usuario del socio (`linkPartnerAccount`), para
    //        que las dos creen la cuenta igual: rol `member` y `partner_id`.
    const linked = await linkPartnerAccount(application.email, partnerId);
    if (!linked.ok) {
      return { ok: false, partnerId, error: linked.error ?? 'No se pudo vincular la cuenta.' };
    }

    return { ok: true, partnerId, account: linked.account, magicLink: linked.magicLink };
  } catch (error) {
    return {
      ok: false,
      partnerId,
      error: error instanceof Error ? error.message : 'Error inesperado al habilitar el panel.',
    };
  }
}
