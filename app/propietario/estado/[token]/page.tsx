import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Clock3, Home } from 'lucide-react';
import { hashKybToken, isKybTokenShape } from '@/lib/kyb/tokens';
import { findPropuestaByStatusToken } from '@/lib/data/solicitudesStore';
import { listPropuestas } from '@/lib/data/licitacionStore';
import { readLicitacionRound } from '@/lib/data/licitacion';
import ElegirCorredora from '@/components/propietario/ElegirCorredora';
import {
  PROPUESTA_STATUS_LABELS,
  isPropuestaStatus,
  solicitudOperationLabel,
  solicitudPropertyTypeLabel,
  type PropuestaStatus,
} from '@/lib/data/solicitudes';
import { formatKybDateTime } from '@/lib/kyb/admin';

/**
 * Seguimiento público de un pedido de propietario.
 *
 * El propietario no tiene cuenta: se identifica con el token del correo. En la
 * base solo queda su hash, así que la URL no se puede adivinar. La página
 * muestra la etapa y los datos básicos del inmueble, nunca el contacto ni la
 * dirección exacta.
 */

export const metadata: Metadata = {
  title: 'Estado de tu solicitud | Rix7',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const STATUS_COPY: Record<PropuestaStatus, string> = {
  Recibida: 'Tu solicitud quedó registrada y espera revisión de nuestro equipo.',
  En_Revision: 'Nuestro equipo está revisando los datos de tu propiedad.',
  Publicada: 'Tu propiedad quedó publicada para corredoras registradas y verificadas.',
  Con_Propuestas:
    'Ya tienes propuestas de corredoras. Revísalas abajo y elige con quién quieres trabajar.',
  Adjudicada:
    'La propiedad fue adjudicada a una corredora. El equipo te contactará para coordinar los siguientes pasos.',
  Cerrada: 'La solicitud fue cerrada. Si quieres reactivarla, responde el correo que te enviamos.',
  Rechazada:
    'La solicitud no continuó en esta oportunidad. Si crees que hay un error, responde el correo que te enviamos.',
};

const STEPS: Array<{ status: PropuestaStatus; label: string }> = [
  { status: 'Recibida', label: 'Recibimos tu propiedad' },
  { status: 'En_Revision', label: 'Revisamos los datos' },
  { status: 'Publicada', label: 'Compartimos con corredoras' },
  { status: 'Con_Propuestas', label: 'Recibes propuestas' },
  { status: 'Adjudicada', label: 'Eliges corredora' },
];

function stepIndex(status: PropuestaStatus): number {
  if (status === 'Cerrada' || status === 'Rechazada') return -1;
  return Math.max(0, STEPS.findIndex((step) => step.status === status));
}

export default async function EstadoPropietarioPage({
  params,
}: {
  params: { token: string };
}) {
  let token = '';
  try {
    token = decodeURIComponent(params.token ?? '');
  } catch {
    token = '';
  }
  const solicitud = token && isKybTokenShape(token)
    ? await findPropuestaByStatusToken(hashKybToken(token))
    : null;

  if (!solicitud) {
    return (
      <div className="min-h-[calc(100vh-64px)] bg-slate-50">
        <div className="mx-auto max-w-2xl px-4 py-14 sm:px-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
            <Clock3 className="mx-auto h-8 w-8 text-slate-300" />
            <h1 className="mt-4 text-xl font-black text-slate-900">Enlace no válido</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Este enlace de seguimiento no existe o fue reemplazado por uno más nuevo. Revisa el
              último correo que te enviamos o respóndelo para que te ayudemos.
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Volver al inicio
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const payload = solicitud.payload ?? {};
  const status: PropuestaStatus = isPropuestaStatus(solicitud.status)
    ? solicitud.status
    : 'Recibida';
  const current = stepIndex(status);
  const property = `${solicitudPropertyTypeLabel(payload.property_type)} en ${
    solicitudOperationLabel(payload.operation) === 'Arriendo' ? 'arriendo' : 'venta'
  }`;
  const location = [payload.commune, payload.region].filter(Boolean).join(', ');
  const round = readLicitacionRound(payload);
  const propuestas = await listPropuestas(solicitud.id);
  const puedeElegir = status === 'Publicada' || status === 'Con_Propuestas';
  const cierra = round ? formatKybDateTime(round.cierraAt) : null;
  const clp = (value: number | null) =>
    value === null
      ? '—'
      : new Intl.NumberFormat('es-CL', {
          style: 'currency',
          currency: 'CLP',
          maximumFractionDigits: 0,
        }).format(value);

  return (
    <div className="min-h-[calc(100vh-64px)] bg-slate-50">
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6 lg:py-14">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition-colors hover:text-slate-700"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Volver al inicio
        </Link>

        <div className="mt-5">
          <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-800">
            Propietario
          </span>
          <h1 className="mt-3 text-3xl font-black tracking-tight text-slate-900">
            Estado de tu solicitud
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Referencia: <span className="font-mono font-semibold text-slate-700">{solicitud.id}</span>
            {' · '}Ingresada el {formatKybDateTime(solicitud.createdAt)} (hora de Chile)
          </p>
        </div>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
              <Home className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-bold text-slate-900">{property}</p>
              {location && <p className="text-xs text-slate-500">{location}</p>}
            </div>
          </div>

          <div className="mt-5 rounded-xl bg-slate-50 px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
              Etapa actual
            </p>
            <p className="mt-0.5 text-base font-black text-slate-900">
              {PROPUESTA_STATUS_LABELS[status]}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{STATUS_COPY[status]}</p>
          </div>

          <ol className="mt-6 space-y-3">
            {STEPS.map((step, index) => {
              const done = current >= 0 && index < current;
              const active = current === index;
              return (
                <li key={step.status} className="flex items-start gap-3">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      done || active
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : index + 1}
                  </span>
                  <span
                    className={`text-sm ${
                      active
                        ? 'font-bold text-slate-900'
                        : done
                          ? 'font-medium text-slate-600'
                          : 'text-slate-400'
                    }`}
                  >
                    {step.label}
                  </span>
                </li>
              );
            })}
          </ol>

          {(status === 'Cerrada' || status === 'Rechazada') && (
            <p className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              {STATUS_COPY[status]}
            </p>
          )}
        </section>

        {(propuestas.length > 0 || puedeElegir) && (
          <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-black text-slate-900">Propuestas recibidas</h2>
            {cierra && puedeElegir && (
              <p className="mt-1 text-xs text-slate-500">
                La ronda recibe propuestas hasta el {cierra} (hora de Chile).
              </p>
            )}
            {propuestas.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                Todavía no hay propuestas. Te avisaremos cuando una corredora presente la suya.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {propuestas.map((prop) => (
                  <li
                    key={prop.id}
                    className={`rounded-xl border px-4 py-3 ${
                      prop.status === 'adjudicada'
                        ? 'border-emerald-200 bg-emerald-50'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-sm font-bold text-slate-900">{prop.partnerName}</p>
                      {prop.status === 'adjudicada' && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                          Elegida
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Comisión {prop.commissionPct} % · plazo estimado {prop.estimatedDays} días
                      {prop.suggestedPrice !== null
                        ? ` · precio sugerido ${clp(prop.suggestedPrice)}`
                        : ''}
                    </p>
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-600">
                      {prop.workPlan}
                    </p>
                    {prop.note && (
                      <p className="mt-1 whitespace-pre-wrap text-xs italic text-slate-500">
                        {prop.note}
                      </p>
                    )}
                    {puedeElegir && prop.status === 'recibida' && (
                      <ElegirCorredora
                        token={token}
                        propuestaId={prop.id}
                        partnerName={prop.partnerName}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <p className="mt-6 text-center text-[11px] leading-relaxed text-slate-400">
          Si necesitas corregir algún dato, responde el correo que te enviamos. Este enlace es
          personal: no lo compartas.
        </p>
      </div>
    </div>
  );
}
