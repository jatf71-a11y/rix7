/**
 * Verificación del dominio del correo: ¿el dominio puede recibir mensajes?
 *
 * Un correo con dominio propio demuestra que la empresa usa su marca, pero no
 * que el buzón exista: si el dominio no tiene registros MX (ni un registro A
 * como respaldo del SMTP) los correos no llegan. Esta verificación consulta el
 * DNS de verdad en producción y usa una simulación determinista en desarrollo y
 * pruebas, igual que los otros adaptadores.
 *
 * - `dns`: consulta `resolveMx` y, si no hay MX, `resolve4` (un dominio puede
 *   recibir correo por su registro A). Los dominios que no existen
 *   (`ENOTFOUND`/`ENODATA`) responden `hasMx: false, hasA: false`; un fallo de
 *   red o de tiempo lanza para que el motor lo trate como no concluyente.
 * - `simulated`: asume que cualquier dominio con forma válida recibe correo,
 *   salvo el TLD reservado `.invalid`, que nunca resuelve. Así los tests son
 *   deterministas y no dependen de la red.
 */

import { resolve4, resolveMx } from 'node:dns/promises';

export interface MailDomainVerification {
  source: 'dns' | 'simulated';
  domain: string;
  hasMx: boolean;
  hasA: boolean;
  /** Registros encontrados (intercambiadores MX o direcciones A), para la ficha. */
  records: string[];
}

export interface MailDomainAdapter {
  check(domain: string): Promise<MailDomainVerification>;
  readonly source: MailDomainVerification['source'];
}

export const simulatedMailDomainAdapter: MailDomainAdapter = {
  source: 'simulated',
  async check(domain) {
    const clean = domain.trim().toLowerCase();
    const hasMx = clean.length > 0 && !clean.endsWith('.invalid');
    return {
      source: 'simulated',
      domain: clean,
      hasMx,
      hasA: false,
      records: hasMx ? ['mx simulado'] : [],
    };
  },
};

/** Códigos de DNS que significan «ese nombre no tiene ese registro». */
const NO_RECORD_CODES = new Set(['ENOTFOUND', 'ENODATA', 'ENONAME', 'NOTFOUND']);

function noRecord(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && NO_RECORD_CODES.has(code);
}

function withTimeout<T>(promise: Promise<T>, ms: number, domain: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`La consulta DNS de ${domain} no respondió a tiempo.`)),
      ms
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export function createDnsMailDomainAdapter({
  timeoutMs = 4000,
  resolveMxImpl = resolveMx,
  resolve4Impl = resolve4,
}: {
  timeoutMs?: number;
  resolveMxImpl?: (hostname: string) => Promise<{ exchange: string; priority: number }[]>;
  resolve4Impl?: (hostname: string) => Promise<string[]>;
} = {}): MailDomainAdapter {
  return {
    source: 'dns',
    async check(domain) {
      const clean = domain.trim().toLowerCase();
      if (!clean) {
        return { source: 'dns', domain: clean, hasMx: false, hasA: false, records: [] };
      }

      let records: string[] = [];
      try {
        const mx = await withTimeout(resolveMxImpl(clean), timeoutMs, clean);
        records = mx.map((entry) => entry.exchange).filter(Boolean).slice(0, 5);
      } catch (error) {
        if (!noRecord(error)) throw error;
      }

      if (records.length > 0) {
        return { source: 'dns', domain: clean, hasMx: true, hasA: false, records };
      }

      let addresses: string[] = [];
      try {
        addresses = (await withTimeout(resolve4Impl(clean), timeoutMs, clean)).slice(0, 5);
      } catch (error) {
        if (!noRecord(error)) throw error;
      }

      return {
        source: 'dns',
        domain: clean,
        hasMx: false,
        hasA: addresses.length > 0,
        records: addresses,
      };
    },
  };
}

export const dnsMailDomainAdapter: MailDomainAdapter = createDnsMailDomainAdapter();

/**
 * Adaptador que usa el motor.
 *
 * En producción consulta el DNS real. Sin esa condición (desarrollo y tests) usa
 * la simulación, para que la suite no dependa de la red. `KYB_MAIL_DNS=on|off`
 * permite forzar uno u otro.
 */
export function defaultMailDomainAdapter(): MailDomainAdapter {
  const flag = process.env.KYB_MAIL_DNS;
  if (flag === 'off') return simulatedMailDomainAdapter;
  if (flag === 'on') return dnsMailDomainAdapter;
  return process.env.NODE_ENV === 'production'
    ? dnsMailDomainAdapter
    : simulatedMailDomainAdapter;
}
