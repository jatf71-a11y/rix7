'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRegistration } from './RegistrationProvider';

/**
 * Carga `RegistrationModal` solo cuando alguien abre el registro.
 *
 * Son ~632 líneas (con Turnstile y los bloques de consentimiento) que antes
 * viajaban en el bundle compartido de todas las páginas. Después de la primera
 * apertura el modal queda montado para conservar el nombre y el correo que la
 * persona ya escribió al cerrarlo, como antes.
 */
const RegistrationModal = dynamic(
  () => import('./RegistrationModal').then((mod) => mod.RegistrationModal),
  { ssr: false, loading: () => null }
);

export function RegistrationModalLoader() {
  const { isSignupOpen } = useRegistration();
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (isSignupOpen) setLoaded(true);
  }, [isSignupOpen]);

  if (!loaded) return null;
  return <RegistrationModal />;
}
