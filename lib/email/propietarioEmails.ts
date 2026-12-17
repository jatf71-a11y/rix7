/**
 * Correos al propietario que pide propuestas para su propiedad.
 *
 * Antes el propietario dejaba sus datos, veía una pantalla de éxito y no
 * volvía a saber nada: ni acuse de recibo, ni enlace para seguir la solicitud.
 * El equipo tampoco se enteraba salvo que abriera el panel.
 *
 * Estos correos cierran ese silencio: acuse de recibo con la referencia y el
 * enlace de seguimiento, y un aviso cada vez que el equipo mueve la etapa. El
 * enlace lleva el token en claro solo en el correo; en la base queda su hash.
 *
 * Módulo puro (sin red ni base): se prueban el asunto, el enlace y el escape
 * de lo que escribió la persona.
 */

import { escapeHtml } from './alertEmail';
import { PROPUESTA_STATUS_LABELS, type PropuestaStatus } from '@/lib/data/solicitudes';

export interface BuiltPropietarioEmail {
  subject: string;
  text: string;
  html: string;
}

/** Página pública donde el propietario sigue el estado de su solicitud. */
export function propietarioStatusUrl(siteUrl: string, token: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/propietario/estado/${encodeURIComponent(token)}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || '';
}

function greeting(name: string): string {
  const first = firstName(name);
  return first ? `Hola ${first},` : 'Hola,';
}

function shell({
  title,
  intro,
  body,
  siteUrl,
}: {
  title: string;
  intro: string;
  body: string;
  siteUrl: string;
}): string {
  return `<!doctype html>
<html lang="es">
  <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e2e8f0">
      <div style="background:#0f172a;padding:26px 24px">
        <div style="font-size:22px;font-weight:900;color:#ffffff;letter-spacing:-.02em">
          Rix<span style="color:#3b82f6">7</span>
        </div>
        <div style="color:#94a3b8;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;margin-top:6px">
          Propietario
        </div>
      </div>
      <div style="padding:26px 24px 8px">
        <h1 style="margin:0 0 8px;font-size:21px;color:#0f172a">${escapeHtml(title)}</h1>
        <p style="margin:0;color:#475569;font-size:14px;line-height:1.65">${intro}</p>
      </div>
      <div style="padding:18px 24px 28px">${body}</div>
      <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 24px">
        <p style="margin:0;color:#94a3b8;font-size:11px;line-height:1.7">
          Recibes este correo porque ingresaste tu propiedad en Rix7 para recibir propuestas.
          <br />
          <a href="${siteUrl}/legal/privacidad" style="color:#64748b">Privacidad</a>
          ·
          <a href="${siteUrl}/" style="color:#64748b">rix7.cl</a>
        </p>
      </div>
    </div>
  </body>
</html>`;
}

/**
 * Acuse de recibo del pedido de propuestas.
 *
 * Dice que la solicitud entró, da la referencia y el enlace para ver el estado.
 * No promete plazos que todavía no dependen del sistema.
 */
export function buildPropietarioReceivedEmail({
  name,
  propertySummary,
  reference,
  statusUrl,
  siteUrl,
}: {
  name: string;
  /** Descripción breve, p. ej. «Departamento en venta en Providencia». */
  propertySummary: string;
  reference: string | null;
  statusUrl: string;
  siteUrl: string;
}): BuiltPropietarioEmail {
  const hello = greeting(name);

  const text = [
    hello,
    '',
    'Recibimos tu solicitud para recibir propuestas por tu propiedad en Rix7.',
    `Propiedad: ${propertySummary}.`,
    ...(reference ? [`Referencia: ${reference}`] : []),
    '',
    'Qué sigue:',
    '1. Revisamos los datos de tu propiedad.',
    '2. Invitamos a corredoras registradas y verificadas a participar.',
    '3. Te contactamos y presentamos las propuestas para que elijas con quién trabajar.',
    '',
    'Puedes seguir el estado de tu solicitud en este enlace:',
    statusUrl,
    '',
    'Te escribiremos cuando la solicitud avance de etapa.',
    '',
    'Rix7 — Propietario',
    siteUrl,
  ].join('\n');

  return {
    subject: 'Recibimos tu propiedad en Rix7',
    text,
    html: shell({
      siteUrl,
      title: 'Recibimos tu propiedad',
      intro: `${escapeHtml(hello)} recibimos tu solicitud para recibir propuestas por tu propiedad en Rix7.`,
      body: `
        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:14px 16px;color:#92400e;font-size:13px;line-height:1.65">
          <strong style="display:block;margin-bottom:4px">${escapeHtml(propertySummary)}</strong>
          ${reference ? `Referencia: <span style="font-family:monospace">${escapeHtml(reference)}</span>` : ''}
        </div>
        <ol style="margin:18px 0 0;padding-left:20px;color:#334155;font-size:13px;line-height:1.7">
          <li>Revisamos los datos de tu propiedad.</li>
          <li>Invitamos a corredoras registradas y verificadas a participar.</li>
          <li>Te contactamos y presentamos las propuestas para que elijas con quién trabajar.</li>
        </ol>
        <div style="margin:22px 0 0">
          <a href="${statusUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;font-size:14px;font-weight:700;padding:12px 22px;border-radius:12px;text-decoration:none">
            Ver el estado de mi solicitud
          </a>
        </div>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          Te escribiremos cuando la solicitud avance de etapa. Si necesitas corregir algún dato,
          responde este correo.
        </p>`,
    }),
  };
}

const STATUS_MESSAGES: Record<PropuestaStatus, string> = {
  Recibida: 'Tu solicitud quedó registrada y espera revisión de nuestro equipo.',
  En_Revision: 'Nuestro equipo está revisando los datos de tu propiedad.',
  Publicada: 'Tu propiedad quedó publicada para corredoras registradas y verificadas.',
  Con_Propuestas:
    'Hay corredoras interesadas en tu propiedad. El equipo te contactará para presentarte las propuestas.',
  Adjudicada:
    'La propiedad fue adjudicada a una corredora. El equipo te contactará para coordinar los siguientes pasos.',
  Cerrada: 'La solicitud fue cerrada. Si quieres reactivarla, responde este correo.',
  Rechazada:
    'La solicitud no continuó en esta oportunidad. Si crees que hay un error, responde este correo.',
};

/**
 * Aviso de cambio de etapa. Lleva un enlace nuevo: el anterior deja de servir
 * porque el hash vigente se reemplaza al generar el aviso.
 */
export function buildPropietarioStatusEmail({
  name,
  status,
  reference,
  statusUrl,
  siteUrl,
}: {
  name: string;
  status: PropuestaStatus;
  reference: string | null;
  statusUrl: string;
  siteUrl: string;
}): BuiltPropietarioEmail {
  const hello = greeting(name);
  const label = PROPUESTA_STATUS_LABELS[status];
  const message = STATUS_MESSAGES[status];

  const text = [
    hello,
    '',
    `Tu solicitud en Rix7 pasó a la etapa «${label}».`,
    message,
    ...(reference ? ['', `Referencia: ${reference}`] : []),
    '',
    'Puedes ver el estado actualizado en este enlace:',
    statusUrl,
    '',
    'Si necesitas corregir algún dato, responde este correo.',
    '',
    'Rix7 — Propietario',
    siteUrl,
  ].join('\n');

  return {
    subject: `Tu solicitud en Rix7: ${label}`,
    text,
    html: shell({
      siteUrl,
      title: `Tu solicitud está en «${label}»`,
      intro: `${escapeHtml(hello)} tu solicitud en Rix7 pasó a la etapa <strong>${escapeHtml(label)}</strong>.`,
      body: `
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:14px 16px;color:#1e3a8a;font-size:13px;line-height:1.65">
          ${escapeHtml(message)}
          ${reference ? `<div style="margin-top:8px;color:#475569;font-size:12px">Referencia: <span style="font-family:monospace">${escapeHtml(reference)}</span></div>` : ''}
        </div>
        <div style="margin:22px 0 0">
          <a href="${statusUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;font-size:14px;font-weight:700;padding:12px 22px;border-radius:12px;text-decoration:none">
            Ver el estado de mi solicitud
          </a>
        </div>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          Si necesitas corregir algún dato, responde este correo.
        </p>`,
    }),
  };
}
