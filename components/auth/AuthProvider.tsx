'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
// `import type`: son solo tipos. Sin el `type`, el bundler puede conservar la
// librería entera por si el import tiene efectos.
import type { SupabaseClient, User, Session } from '@supabase/supabase-js';
import { loadClient } from '@/lib/supabase/client';
import { isSupabaseConfigured } from '@/lib/supabase/config';
import { shouldLoadSession } from '@/lib/utils/authCookie';
import { resolveRole } from '@/lib/utils/roles';
import { REGISTRATION_KEY, parseStoredRegistration, identityFieldsToAdd } from '@/lib/utils/registration';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  /**
   * true si el usuario tiene el rol 'admin' en su app_metadata de Supabase.
   * En desarrollo (o con NEXT_PUBLIC_SHOW_ADMIN_ENV=1) se fuerza a true para
   * poder ver y probar el panel sin una sesión real.
   */
  isAdmin: boolean;
  /** true cuando isAdmin viene del bypass de desarrollo y no del rol real */
  isAdminDevBypass: boolean;
  /**
   * true si la cuenta puede administrar publicaciones (rol member **o** admin,
   * o bypass de desarrollo): es el que ve el enlace a `/socio`. En desarrollo
   * vale true aunque no haya sesión, igual que `isAdmin`, porque sin Supabase
   * el login es imposible y el panel quedaría inaccesible para probarlo.
   */
  isMember: boolean;
  isAuthModalOpen: boolean;
  /**
   * Por qué se pidió entrar ("guardar esta búsqueda", por ejemplo). El modal lo
   * muestra para que la persona sepa qué gana al identificarse, en vez de ver un
   * formulario genérico que no pidió.
   */
  authReason: string | null;
  /**
   * Error con el que se abrió el diálogo (por ejemplo, el que dejó Google al
   * volver). Vive acá y no en el estado del modal porque el modal limpia su
   * formulario al montarse, y ese borrado se llevaría el mensaje por delante.
   */
  authError: string | null;
  /**
   * Abre el diálogo de acceso. Hay **dos** formas de entrar —Google en un clic
   * y enlace mágico al correo—, así que registrar y entrar siguen siendo la
   * misma acción y no hace falta elegir modo.
   */
  openAuthModal: (reason?: string, error?: string) => void;
  closeAuthModal: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authReason, setAuthReason] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // El cliente se carga cuando hace falta y una sola vez por página: al
  // crearlo en cada render cambiaba de identidad y el efecto de sesión se volvía
  // a suscribir continuamente.
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const clientRef = useRef<Promise<SupabaseClient> | null>(null);
  const attachedRef = useRef(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  const ensureClient = useCallback(() => {
    if (!clientRef.current) {
      clientRef.current = loadClient().then((client) => {
        setSupabase(client);
        return client;
      });
    }
    return clientRef.current;
  }, []);

  /** Se engancha al evento de sesión del cliente. Idempotente. */
  const attachSession = useCallback((client: SupabaseClient) => {
    if (attachedRef.current) return;
    attachedRef.current = true;

    client.auth
      .getSession()
      .then(({ data }) => {
        setSession(data.session);
        setUser(data.session?.user ?? null);
        setIsLoading(false);
      })
      .catch(() => setIsLoading(false));

    const { data } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setIsLoading(false);
    });

    unsubscribeRef.current = () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => () => unsubscribeRef.current?.(), []);

  // Si la persona entró en otra pestaña (por ejemplo, abrió el enlace del
  // correo en una pestaña nueva) esta pestaña tiene que enterarse al volver.
  // Sin esto, el panel seguía mostrando el aviso de sesión hasta recargar.
  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (!shouldLoadSession({ configured: true, cookieString: document.cookie })) return;

      ensureClient()
        .then((client) => {
          attachSession(client);
          return client.auth.getSession();
        })
        .then(({ data }) => {
          setSession(data.session);
          setUser(data.session?.user ?? null);
          setIsLoading(false);
        })
        .catch(() => {});
    };

    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [ensureClient, attachSession]);

  useEffect(() => {
    // Sin proyecto real, o sin una sesión a la vista, no hay nada que consultar:
    // el SDK (~66 kB) se descarga recién cuando alguien abre el acceso o cuando
    // la cookie dice que hay una cuenta detrás.
    if (
      !shouldLoadSession({ configured: isSupabaseConfigured(), cookieString: document.cookie })
    ) {
      setIsLoading(false);
      return;
    }

    ensureClient()
      .then(attachSession)
      .catch(() => setIsLoading(false));
  }, [ensureClient, attachSession]);

  // El rol vive en app_metadata (controlado por el servidor, no editable por el
  // usuario). La resolución es la misma que usa el guard de las rutas de admin
  // y el de /socio.
  const role = resolveRole(user);
  const isAdminByRole = role === 'admin';
  // member o admin: los dos administran publicaciones desde /socio.
  const isMemberByRole = role === 'member' || role === 'admin';

  // Bypass de desarrollo: en local no hay proyecto Supabase real (el login es
  // imposible), así que se habilita el acceso al panel para poder ver y probar
  // la UI. En producción (next build / Vercel) NODE_ENV es 'production', por lo
  // que siempre se exige el rol admin real.
  const isAdminDevBypass =
    process.env.NEXT_PUBLIC_SHOW_ADMIN_ENV === '1' || process.env.NODE_ENV !== 'production';

  const isAdmin = isAdminByRole || isAdminDevBypass;
  const isMember = isMemberByRole || isAdminDevBypass;

  /**
   * Pasa a la cuenta los datos que la persona ya había dejado para contactar a
   * una corredora (nombre y móvil de WhatsApp).
   *
   * Es la razón por la que el alta no pide nada más que el correo: lo que ya
   * sabemos no se vuelve a preguntar. Los guardas evitan reescribir metadatos en
   * cada refresco de token.
   */
  useEffect(() => {
    if (!user || !supabase || typeof window === 'undefined') return;

    const run = async () => {
      const stored = parseStoredRegistration(localStorage.getItem(REGISTRATION_KEY));
      if (!stored) return;

      const metadata = (user.user_metadata || {}) as Record<string, unknown>;
      const fields = identityFieldsToAdd(stored, metadata);
      if (Object.keys(fields).length === 0) return;

      // Se espera el resultado: si falla, el próximo inicio de sesión vuelve a
      // intentarlo (los guards de arriba lo hacen idempotente). No se borra el
      // registro del dispositivo, porque sigue sirviendo como respaldo si la
      // persona cierra la sesión.
      try {
        const { error } = await supabase.auth.updateUser({ data: fields });
        if (error) {
          console.warn('[auth] no se pudo migrar la identidad del dispositivo a la cuenta:', error.message);
        }
      } catch {
        // Sin red: se reintenta en el próximo inicio de sesión.
      }
    };

    void run();
  }, [user, supabase]);


  const openAuthModal = useCallback(
    (reason?: string, error?: string) => {
      // Se pisan en cada apertura: un mensaje viejo no debe reaparecer cuando el
      // diálogo se abre por otro motivo.
      setAuthReason(reason ?? null);
      setAuthError(error ?? null);
      setIsAuthModalOpen(true);

      // Entrar necesita el SDK: se empieza a cargar con el clic, no cuando la
      // persona ya escribió su correo. Si la cookie no delataba la sesión, esto
      // también la recupera.
      if (isSupabaseConfigured()) {
        ensureClient()
          .then(attachSession)
          .catch(() => {
            // Sin SDK no se puede entrar; el modal explica el problema al
            // intentarlo.
          });
      }
    },
    [ensureClient, attachSession]
  );

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
  }, []);

  const signOut = useCallback(async () => {
    const client = await ensureClient();
    await client.auth.signOut();
  }, [ensureClient]);

  const contextValue = useMemo(
    () => ({
      user,
      session,
      isLoading,
      isAdmin,
      isAdminDevBypass: isAdminDevBypass && !isAdminByRole,
      isMember,
      isAuthModalOpen,
      authReason,
      authError,
      openAuthModal,
      closeAuthModal,
      signOut,
    }),
    [
      user,
      session,
      isLoading,
      isAdmin,
      isAdminDevBypass,
      isAdminByRole,
      isMember,
      isMemberByRole,
      isAuthModalOpen,
      authReason,
      authError,
      openAuthModal,
      closeAuthModal,
      signOut,
    ]
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth debe usarse dentro de un AuthProvider');
  }
  return context;
}
