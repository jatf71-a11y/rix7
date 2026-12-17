/**
 * Correos de la licitación: invitación a una corredora, aviso de propuesta
 * recibida al equipo y aviso de adjudicación a la corredora ganadora y al
 * propietario.
 *
 * Módulo puro: sin red ni base. El escape de lo que escribieron las personas
 * se hace acá.
 */

import { escapeHtml } from './alertEmail';

export interface BuiltLicitacionEmail {
  subject: string;
  text: string;
  html: string;
}

function shell({
  title,
  intro,
  body,
  siteUrl,
  badge,
}: {
  title: string;
  intro: string;
  body: string;
  siteUrl: string;
  badge: string;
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
          ${escapeHtml(badge)}
        </div>
      </div>
      <div style="padding:26px 24px 8px">
        <h1 style="margin:0 0 8px;font-size:21px;color:#0f172a">${escapeHtml(title)}</h1>
        <p style="margin:0;color:#475569;font-size:14px;line-height:1.65">${intro}</p>
      </div>
      <div style="padding:18px 24px 28px">${body}</div>
      <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 24px">
        <p style="margin:0;color:#94a3b8;font-size:11px;line-height:1.7">
          <a href="${siteUrl}/" style="color:#64748b">rix7.cl</a>
        </p>
      </div>
    </div>
  </body>
</html>`;
}

/** Invitación a una corredora para proponer por una propiedad. */
export function buildInvitacionEmail({
  partnerName,
  propertySummary,
  location,
  priceLabel,
  urgency,
  plazoDias,
  cierraLabel,
  panelUrl,
  siteUrl,
}: {
  partnerName: string;
  propertySummary: string;
  location: string;
  priceLabel: string | null;
  urgency: string | null;
  plazoDias: number;
  cierraLabel: string;
  panelUrl: string;
  siteUrl: string;
}): BuiltLicitacionEmail {
  const firstName = partnerName.trim().split(/\s+/)[0] || partnerName;
  const details = [
    propertySummary,
    location,
    priceLabel ? `Precio esperado: ${priceLabel}` : null,
    urgency ? `Urgencia: ${urgency}` : null,
    `Plazo para proponer: ${plazoDias} días (hasta ${cierraLabel}, hora de Chile)`,
  ].filter(Boolean) as string[];

  const text = [
    `Hola ${firstName},`,
    '',
    'Rix7 te invita a presentar una propuesta por una propiedad de un propietario.',
    '',
    ...details.map((line) => `- ${line}`),
    '',
    'La dirección exacta y el ROL se comparten solo si el propietario elige tu propuesta.',
    'Ingresa a Oportunidades en tu panel para revisar el detalle y enviar tu propuesta:',
    panelUrl,
    '',
    'Rix7 — Oportunidades',
    siteUrl,
  ].join('\n');

  return {
    subject: `Nueva oportunidad en Rix7: ${propertySummary}`,
    text,
    html: shell({
      siteUrl,
      badge: 'Oportunidad para socios',
      title: 'Nueva oportunidad para tu corredora',
      intro: `${escapeHtml(`Hola ${firstName},`)} tienes una propiedad de un propietario que busca corredora. Puedes enviar tu propuesta antes del cierre.`,
      body: `
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:14px 16px;color:#1e3a8a;font-size:13px;line-height:1.7">
          <strong style="display:block;margin-bottom:6px">${escapeHtml(propertySummary)}</strong>
          ${location ? `${escapeHtml(location)}<br />` : ''}
          ${priceLabel ? `Precio esperado: ${escapeHtml(priceLabel)}<br />` : ''}
          ${urgency ? `Urgencia: ${escapeHtml(urgency)}<br />` : ''}
          Plazo para proponer: ${plazoDias} días (hasta ${escapeHtml(cierraLabel)}, hora de Chile)
        </div>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px;line-height:1.6">
          La dirección exacta y el ROL se comparten solo si el propietario elige tu propuesta.
        </p>
        <div style="margin:22px 0 0">
          <a href="${panelUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;font-size:14px;font-weight:700;padding:12px 22px;border-radius:12px;text-decoration:none">
            Ver la oportunidad y proponer
          </a>
        </div>`,
    }),
  };
}

/** Aviso al equipo cuando una corredora envía o edita su propuesta. */
export function buildPropuestaEquipoEmail({
  partnerName,
  ownerName,
  reference,
  commissionPct,
  estimatedDays,
  suggestedPriceLabel,
  workPlan,
  note,
  adminUrl,
  siteUrl,
}: {
  partnerName: string;
  ownerName: string;
  reference: string;
  commissionPct: number;
  estimatedDays: number;
  suggestedPriceLabel: string | null;
  workPlan: string;
  note: string | null;
  adminUrl: string;
  siteUrl: string;
}): BuiltLicitacionEmail {
  const lines = [
    `${partnerName} envió una propuesta para la propiedad de ${ownerName}.`,
    '',
    `Comisión: ${commissionPct} %`,
    `Plazo estimado: ${estimatedDays} días`,
    ...(suggestedPriceLabel ? [`Precio sugerido: ${suggestedPriceLabel}`] : []),
    `Plan de trabajo: ${workPlan}`,
    ...(note ? [`Nota: ${note}`] : []),
    '',
    `Referencia: ${reference}`,
    adminUrl,
  ];

  return {
    subject: `Nueva propuesta de ${partnerName} en Rix7`,
    text: lines.join('\n'),
    html: shell({
      siteUrl,
      badge: 'Propietarios',
      title: 'Nueva propuesta recibida',
      intro: `${escapeHtml(partnerName)} envió una propuesta para la propiedad de ${escapeHtml(ownerName)}.`,
      body: `
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;color:#334155;font-size:13px;line-height:1.7">
          Comisión: <strong>${commissionPct} %</strong><br />
          Plazo estimado: <strong>${estimatedDays} días</strong><br />
          ${suggestedPriceLabel ? `Precio sugerido: <strong>${escapeHtml(suggestedPriceLabel)}</strong><br />` : ''}
          <div style="margin-top:8px"><strong>Plan de trabajo</strong><br />${escapeHtml(workPlan)}</div>
          ${note ? `<div style="margin-top:8px"><strong>Nota</strong><br />${escapeHtml(note)}</div>` : ''}
        </div>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px">Referencia: <span style="font-family:monospace">${escapeHtml(reference)}</span></p>
        <div style="margin:22px 0 0">
          <a href="${adminUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;font-size:14px;font-weight:700;padding:12px 22px;border-radius:12px;text-decoration:none">
            Ver en el panel
          </a>
        </div>`,
    }),
  };
}

/** Aviso a la corredora ganadora con los datos de contacto del propietario. */
export function buildAdjudicacionGanadoraEmail({
  partnerName,
  ownerName,
  ownerEmail,
  ownerPhone,
  propertySummary,
  reference,
  siteUrl,
}: {
  partnerName: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  propertySummary: string;
  reference: string;
  siteUrl: string;
}): BuiltLicitacionEmail {
  const firstName = partnerName.trim().split(/\s+/)[0] || partnerName;
  const text = [
    `Hola ${firstName},`,
    '',
    `El propietario eligió tu propuesta para ${propertySummary}.`,
    '',
    'Datos de contacto del propietario:',
    `Nombre: ${ownerName}`,
    `Correo: ${ownerEmail}`,
    `Teléfono: ${ownerPhone}`,
    '',
    `Referencia: ${reference}`,
    'Coordina con el propietario los siguientes pasos.',
    '',
    'Rix7 — Oportunidades',
    siteUrl,
  ].join('\n');

  return {
    subject: `Tu propuesta fue elegida en Rix7: ${propertySummary}`,
    text,
    html: shell({
      siteUrl,
      badge: 'Oportunidad para socios',
      title: '¡Tu propuesta fue elegida!',
      intro: `${escapeHtml(`Hola ${firstName},`)} el propietario eligió tu propuesta para <strong>${escapeHtml(propertySummary)}</strong>.`,
      body: `
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px 16px;color:#065f46;font-size:13px;line-height:1.7">
          <strong style="display:block;margin-bottom:6px">Contacto del propietario</strong>
          ${escapeHtml(ownerName)}<br />
          <a href="mailto:${escapeHtml(ownerEmail)}">${escapeHtml(ownerEmail)}</a><br />
          <a href="tel:${escapeHtml(ownerPhone)}">${escapeHtml(ownerPhone)}</a>
        </div>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px">
          Referencia: <span style="font-family:monospace">${escapeHtml(reference)}</span>. Coordina con el propietario los siguientes pasos.
        </p>`,
    }),
  };
}

/** Confirmación al propietario cuando eligió una corredora desde su enlace. */
export function buildPropietarioAdjudicadaEmail({
  ownerName,
  partnerName,
  propertySummary,
  reference,
  statusUrl,
  siteUrl,
}: {
  ownerName: string;
  partnerName: string;
  propertySummary: string;
  reference: string;
  statusUrl: string;
  siteUrl: string;
}): BuiltLicitacionEmail {
  const firstName = ownerName.trim().split(/\s+/)[0] || ownerName;
  const text = [
    `Hola ${firstName},`,
    '',
    `Elegiste a ${partnerName} para tu ${propertySummary}.`,
    'La corredora recibió tu contacto y se coordinará contigo para los siguientes pasos.',
    '',
    `Referencia: ${reference}`,
    statusUrl,
    '',
    'Rix7 — Propietario',
    siteUrl,
  ].join('\n');

  return {
    subject: `Elegiste a ${partnerName} para tu propiedad`,
    text,
    html: shell({
      siteUrl,
      badge: 'Propietario',
      title: 'Propiedad adjudicada',
      intro: `${escapeHtml(`Hola ${firstName},`)} elegiste a <strong>${escapeHtml(partnerName)}</strong> para tu ${escapeHtml(propertySummary)}.`,
      body: `
        <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:14px 16px;color:#1e3a8a;font-size:13px;line-height:1.65">
          La corredora recibió tu contacto y se coordinará contigo para los siguientes pasos.
        </div>
        <p style="margin:14px 0 0;color:#64748b;font-size:12px">Referencia: <span style="font-family:monospace">${escapeHtml(reference)}</span></p>
        <div style="margin:22px 0 0">
          <a href="${statusUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;font-size:14px;font-weight:700;padding:12px 22px;border-radius:12px;text-decoration:none">
            Ver el estado de mi solicitud
          </a>
        </div>`,
    }),
  };
}
