'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useAuth } from './AuthProvider';
import { parseAuthErrorFromUrl, stripAuthError } from '@/lib/utils/authMessages';

/**
 * Carga `AuthModal` solo cuando alguien abre el acceso.
 *
 * El modal pesa ~475 líneas que antes viajaban en el bundle compartido de
 * todas las páginas. Acá queda lo mínimo que debe correr siempre: detectar el
 * error que Supabase deja en la URL al volver de Google (o de un enlace
 * vencido) y abrir el diálogo con ese mensaje. Después de la primera apertura
 * el modal queda montado (cerrado devuelve `null`), como antes.
 */
const AuthModal = dynamic(
  () => import('./AuthModal').then((mod) => mod.AuthModal),
  { ssr: false, loading: () => null }
);

export function AuthModalLoader() {
  const { isAuthModalOpen, openAuthModal } = useAuth();
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (isAuthModalOpen) setLoaded(true);
  }, [isAuthModalOpen]);

  /**
   * Al volver de Google (o de un enlace vencido) Supabase deja el error en la
   * URL. Sin leerlo, el acceso fallido se ve como si no hubiera pasado nada: la
   * persona vuelve sin sesión y sin explicación.
   */
  useEffect(() => {
    const search = window.location.search;
    const hash = window.location.hash;
    // Supabase puede dejar el error en la consulta (`?error=…`) o en el
    // fragmento (`#error=…`), según el flujo. Se leen los dos.
    const parsed =
      parseAuthErrorFromUrl(search) ||
      (hash.length > 1 ? parseAuthErrorFromUrl(`?${hash.slice(1)}`) : null);
    if (!parsed) return;

    // El mensaje va al contexto (no al estado local) porque al montarse el modal
    // limpia su formulario, y eso borraría un mensaje guardado acá. Con el error
    // en el contexto sobrevive a esa limpieza.
    openAuthModal(undefined, parsed.message);

    // Se limpia el error de la URL para que recargar no lo repita. El `code` y
    // el `state` no se tocan: son los que canjean la sesión cuando vuelve bien.
    const clean = stripAuthError(search);
    const cleanHash = hash.length > 1 ? stripAuthError(`?${hash.slice(1)}`) : '';
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${clean}${cleanHash ? `#${cleanHash.slice(1)}` : ''}`
    );
  }, [openAuthModal]);

  if (!loaded) return null;
  return <AuthModal />;
}
