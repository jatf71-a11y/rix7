/**
 * Puente entre el formulario de `/registro` y el alta evaluada.
 *
 * Los tres registros de socio —corredora, inmobiliaria y profesional
 * independiente (`agente`)— van a `/api/kyb` y disparan el mismo motor. El
 * profesional es una persona natural, así que su correo personal es válido y
 * no se le exige sitio ni dominio propio; la verificación de seriedad (RUT,
 * registro, reputación, correo/MX y deuda) es la misma que para los demás.
 *
 * El mapeo vive en un módulo puro para probarlo sin montar el formulario: es la
 * pieza donde un campo mal nombrado se traduce en una verificación que nunca
 * corre o en un dato operativo que se pierde en silencio.
 */

export type CompanyRegistrationKind = 'corredora' | 'inmobiliaria' | 'agente';

export interface CompanyRegistrationInput {
  company: string;
  rut: string;
  website: string;
  name: string;
  role: string;
  email: string;
  phone: string;
  coverage: '' | 'nacional' | 'regional';
  regions: string[];
  /** `false` = la empresa respondió que no tiene sitio web. */
  hasWebsite?: boolean | null;
  /** `false` = el contacto respondió que usa un correo personal. */
  hasCompanyEmail?: boolean | null;
  /** Correo corporativo, cuando el de contacto es personal. */
  companyEmail?: string;
  message: string;
  consent: boolean;
}

export interface KybRegistrationPayload {
  legalName: string;
  rut: string;
  email: string;
  contactName: string;
  phone: string;
  consent: boolean;
  website?: string;
  coverage?: 'nacional' | 'regional';
  regions: string[];
  message?: string;
  registrationKind?: CompanyRegistrationKind;
  contactRole?: string;
  hasWebsite?: boolean;
  hasCompanyEmail?: boolean;
  companyEmail?: string;
}

/**
 * Todos los registros de socio pasan por el mismo motor de alta.
 *
 * Es un predicado de tipo para que el llamador pueda pasar `kind` a
 * `toKybPayload` sin una aserción.
 */
export function usesKybFlow(kind: string): kind is CompanyRegistrationKind {
  return kind === 'corredora' || kind === 'inmobiliaria' || kind === 'agente';
}

export function toKybPayload(
  input: CompanyRegistrationInput,
  kind: CompanyRegistrationKind
): KybRegistrationPayload {
  const website = input.website.trim();
  const message = input.message.trim();
  const role = input.role.trim();
  const companyEmail = (input.companyEmail ?? '').trim();
  // El profesional independiente no tiene razón social: su nombre es el que
  // identifica el alta y se verifica contra el RUT.
  const legalName = (kind === 'agente' ? input.name : input.company).trim();

  return {
    legalName,
    rut: input.rut.trim(),
    email: input.email.trim(),
    contactName: input.name.trim(),
    phone: input.phone.trim(),
    consent: input.consent,
    registrationKind: kind,
    // Los opcionales se omiten cuando están vacíos: mandar `website: ''` haría
    // que el servidor lo rechace por no empezar con http.
    ...(website ? { website } : {}),
    ...(input.coverage ? { coverage: input.coverage } : {}),
    regions: input.coverage === 'regional' ? input.regions : [],
    ...(message ? { message } : {}),
    ...(role ? { contactRole: role } : {}),
    // Se envían solo cuando se respondieron: `null` es «no se preguntó», y el
    // servidor lo trata distinto de un «no tengo» explícito.
    ...(input.hasWebsite == null ? {} : { hasWebsite: input.hasWebsite }),
    ...(input.hasCompanyEmail == null ? {} : { hasCompanyEmail: input.hasCompanyEmail }),
    ...(companyEmail ? { companyEmail } : {}),
  };
}
