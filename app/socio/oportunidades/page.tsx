'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Loader2, Target } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSocioBase } from '../SocioShell';
import SocioAccessNotice from '../SocioAccessNotice';
import { formatPrice } from '@/lib/utils/formatters';
import {
  SOLICITUD_URGENCY_LABELS,
  solicitudPropertyTypeLabel,
  type SolicitudUrgency,
} from '@/lib/data/solicitudes';

/**
 * Oportunidades: propiedades de propietarios que invitaron a esta corredora a
 * presentar una propuesta. Muestra solo datos generales (nunca dirección exacta
 * ni ROL) y el formulario para enviar o editar la propuesta mientras la ronda
 * está abierta.
 */

interface Propuesta {
  id: string;
  commissionPct: number;
  estimatedDays: number;
  suggestedPrice: number | null;
  workPlan: string;
  note: string | null;
  status: 'recibida' | 'adjudicada' | 'no_adjudicada';
  updatedAt: string;
}

interface Oportunidad {
  solicitudId: string;
  invitationStatus: string;
  expiresAt: string;
  open: boolean;
  closedReason: string | null;
  property: {
    operation: string;
    propertyType: string;
    region: string;
    commune: string;
    expectedPrice: number | null;
    urgency: string | null;
    bedrooms: number | null;
    bathrooms: number | null;
    builtArea: number | null;
    parking: number | null;
  };
  myProposal: Propuesta | null;
}

function formatMoment(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-CL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Santiago',
  });
}

function PropuestaForm({
  oportunidad,
  onSaved,
}: {
  oportunidad: Oportunidad;
  onSaved: (propuesta: Propuesta) => void;
}) {
  const existing = oportunidad.myProposal;
  const [commission, setCommission] = useState(existing ? String(existing.commissionPct) : '');
  const [days, setDays] = useState(existing ? String(existing.estimatedDays) : '');
  const [price, setPrice] = useState(
    existing?.suggestedPrice ? String(existing.suggestedPrice) : ''
  );
  const [plan, setPlan] = useState(existing?.workPlan ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/partner/oportunidades', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          solicitudId: oportunidad.solicitudId,
          commission_pct: commission,
          estimated_days: days,
          suggested_price: price,
          work_plan: plan,
          note,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.propuesta) {
        setError(body?.error ?? 'No se pudo enviar la propuesta.');
        return;
      }
      onSaved(body.propuesta as Propuesta);
    } catch {
      setError('Sin conexión con el servidor.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded-xl border border-slate-200 p-4">
      <p className="text-xs font-bold text-slate-900">
        {existing ? 'Editar mi propuesta' : 'Enviar mi propuesta'}
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
            Comisión (%)
          </span>
          <input
            type="number"
            step="0.01"
            min="0"
            max="30"
            required
            value={commission}
            onChange={(e) => setCommission(e.target.value)}
            placeholder="Ej: 3"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
          />
        </label>
        <label className="block">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
            Plazo estimado (días)
          </span>
          <input
            type="number"
            min="1"
            max="730"
            required
            value={days}
            onChange={(e) => setDays(e.target.value)}
            placeholder="Ej: 45"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
          />
        </label>
        <label className="block">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
            Precio sugerido (CLP)
          </span>
          <input
            type="number"
            min="0"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="Opcional"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
          />
        </label>
      </div>
      <label className="mt-3 block">
        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
          Plan de trabajo
        </span>
        <textarea
          rows={3}
          required
          minLength={20}
          maxLength={2000}
          value={plan}
          onChange={(e) => setPlan(e.target.value)}
          placeholder="Cómo trabajarás la propiedad: publicación, visitas, seguimiento…"
          className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
        />
      </label>
      <label className="mt-3 block">
        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
          Nota para el propietario (opcional)
        </span>
        <textarea
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
        />
      </label>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={saving}
        className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {saving ? 'Enviando…' : existing ? 'Guardar cambios' : 'Enviar propuesta'}
      </button>
    </form>
  );
}

export default function SocioOportunidadesPage() {
  const base = useSocioBase() || '/socio';
  const { user, isLoading: authLoading } = useAuth();
  const [items, setItems] = useState<Oportunidad[]>([]);
  const [loading, setLoading] = useState(true);
  const [access, setAccess] = useState<{ status: number; message: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setAccess(null);
    try {
      const res = await fetch('/api/partner/oportunidades', { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAccess({ status: res.status, message: body?.error ?? 'No se pudo cargar.' });
        setItems([]);
        return;
      }
      setItems(Array.isArray(body?.data) ? body.data : []);
    } catch {
      setAccess({ status: 0, message: 'Sin conexión con el servidor.' });
    } finally {
      setLoading(false);
    }
  }, []);

  // Espera a que el proveedor de sesión termine y vuelve a pedir cuando la
  // sesión aparece: al volver del enlace del correo, el primer pedido podía
  // salir antes de que la cookie estuviera lista y quedar en 401.
  useEffect(() => {
    if (authLoading) return;
    void load();
  }, [authLoading, user?.id, load, reloadKey]);

  function updateProposal(solicitudId: string, propuesta: Propuesta) {
    setItems((prev) =>
      prev.map((item) =>
        item.solicitudId === solicitudId ? { ...item, myProposal: propuesta } : item
      )
    );
    setToast('Propuesta guardada. El propietario y el equipo pueden verla.');
    setTimeout(() => setToast(null), 5000);
  }

  return (
    <div className="max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-black text-slate-900">Oportunidades</h1>
        <p className="mt-1 text-sm text-slate-500">
          Propiedades de propietarios que te invitaron a presentar una propuesta.
          Solo se muestran datos generales del inmueble.
        </p>
      </div>

      {toast && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {toast}
        </div>
      )}

      {access ? (
        <SocioAccessNotice
          status={access.status}
          message={access.message}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      ) : loading ? (
        <div className="flex items-center gap-2 py-16 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          Cargando oportunidades…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Target className="mx-auto mb-3 h-10 w-10 text-slate-300" />
          <p className="text-sm font-bold text-slate-700">Todavía no tienes oportunidades</p>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
            Cuando un propietario publique una propiedad en tu región, recibirás una invitación
            por correo y aparecerá acá.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {items.map((item) => {
            const p = item.property;
            const isRent = p.operation === 'rent';
            const title = `${solicitudPropertyTypeLabel(p.propertyType)} en ${
              isRent ? 'arriendo' : 'venta'
            }`;
            const price = p.expectedPrice
              ? formatPrice(p.expectedPrice, 'CLP', 'es-CL', isRent)
              : null;
            const resultLabel =
              item.myProposal?.status === 'adjudicada'
                ? 'Tu propuesta fue elegida'
                : item.myProposal?.status === 'no_adjudicada'
                  ? 'Propuesta no adjudicada'
                  : null;
            return (
              <li
                key={item.solicitudId}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-black text-slate-900">{title}</h2>
                    <p className="text-xs text-slate-500">
                      {[p.commune, p.region].filter(Boolean).join(', ')}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${
                      item.open
                        ? 'bg-blue-50 text-blue-700'
                        : item.myProposal?.status === 'adjudicada'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {item.open ? 'Abierta' : resultLabel ?? item.invitationStatus}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
                  {price && (
                    <span>
                      <strong className="text-slate-900">{price}</strong> precio esperado
                    </span>
                  )}
                  {p.bedrooms !== null && <span>{p.bedrooms} dorm.</span>}
                  {p.bathrooms !== null && <span>{p.bathrooms} baños</span>}
                  {p.builtArea !== null && <span>{p.builtArea} m²</span>}
                  {p.parking !== null && <span>{p.parking} estac.</span>}
                  {p.urgency && (
                    <span>
                      Urgencia:{' '}
                      {SOLICITUD_URGENCY_LABELS[p.urgency as SolicitudUrgency] ?? p.urgency}
                    </span>
                  )}
                </div>

                <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <CalendarClock className="h-3.5 w-3.5" />
                  {item.open
                    ? `Recibe propuestas hasta el ${formatMoment(item.expiresAt)} (hora de Chile)`
                    : (item.closedReason ?? 'Ronda cerrada')}
                </p>

                {item.myProposal && (
                  <div className="mt-4 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                    <p className="font-bold text-slate-800">Mi propuesta</p>
                    <p className="mt-1">
                      Comisión {item.myProposal.commissionPct} % · plazo{' '}
                      {item.myProposal.estimatedDays} días
                      {item.myProposal.suggestedPrice
                        ? ` · precio sugerido ${formatPrice(item.myProposal.suggestedPrice, 'CLP', 'es-CL')}`
                        : ''}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-[11px] text-slate-500">
                      {item.myProposal.workPlan}
                    </p>
                    {item.myProposal.status !== 'recibida' && (
                      <p className="mt-1 font-semibold text-slate-700">{resultLabel}</p>
                    )}
                  </div>
                )}

                {item.open ? (
                  <PropuestaForm
                    oportunidad={item}
                    onSaved={(propuesta) => updateProposal(item.solicitudId, propuesta)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-6 text-[11px] text-slate-400">
        ¿Necesitas publicar una propiedad propia?{' '}
        <a href={`${base}/publicar`} className="font-semibold text-blue-700 hover:underline">
          Publícala desde tu panel
        </a>
        .
      </p>
    </div>
  );
}
