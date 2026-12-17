'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Send, Trash2, Trophy } from 'lucide-react';
import { formatKybDateTime } from '@/lib/kyb/admin';

/**
 * Panel de licitación dentro de la tarjeta de un propietario en el admin:
 * ronda, invitaciones, propuestas recibidas y adjudicación.
 */

interface Invitacion {
  id: string;
  partnerId: string;
  partnerName: string;
  partnerEmail: string | null;
  status: string;
  expiresAt: string;
}

interface Propuesta {
  id: string;
  partnerId: string;
  partnerName: string;
  commissionPct: number;
  estimatedDays: number;
  suggestedPrice: number | null;
  workPlan: string;
  note: string | null;
  status: 'recibida' | 'adjudicada' | 'no_adjudicada';
}

interface Disponible {
  partnerId: string;
  name: string;
}

interface LicitacionData {
  round: { publicadaAt: string; cierraAt: string; cupo: number } | null;
  invitaciones: Invitacion[];
  propuestas: Propuesta[];
  disponibles: Disponible[];
}

function clp(value: number | null): string {
  if (value === null) return '—';
  return new Intl.NumberFormat('es-CL', {
    style: 'currency',
    currency: 'CLP',
    maximumFractionDigits: 0,
  }).format(value);
}

export default function PropietarioLicitacionPanel({
  solicitudId,
  status,
  onChanged,
}: {
  solicitudId: string;
  status: string;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<LicitacionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedPartner, setSelectedPartner] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/solicitudes/licitacion?solicitudId=${encodeURIComponent(solicitudId)}`,
        { cache: 'no-store' }
      );
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error ?? 'No se pudo cargar la licitación.');
        return;
      }
      setData({
        round: body.round ?? null,
        invitaciones: body.invitaciones ?? [],
        propuestas: body.propuestas ?? [],
        disponibles: body.disponibles ?? [],
      });
    } catch {
      setError('Sin conexión con el servidor.');
    } finally {
      setLoading(false);
    }
  }, [solicitudId]);

  useEffect(() => {
    void load();
  }, [load, status]);

  async function act(payload: Record<string, unknown>, key: string) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch('/api/solicitudes/licitacion', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ solicitudId, ...payload }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error ?? 'No se pudo completar la acción.');
        return;
      }
      setData({
        round: body.round ?? null,
        invitaciones: body.invitaciones ?? [],
        propuestas: body.propuestas ?? [],
        disponibles: body.disponibles ?? [],
      });
      setSelectedPartner('');
      onChanged?.();
    } catch {
      setError('Sin conexión con el servidor.');
    } finally {
      setBusy(null);
    }
  }

  const abierta =
    !!data?.round &&
    (status === 'Publicada' || status === 'Con_Propuestas') &&
    Date.now() <= Date.parse(data.round.cierraAt);
  const invitedIds = new Set((data?.invitaciones ?? []).map((i) => i.partnerId));
  const opciones = (data?.disponibles ?? []).filter((p) => !invitedIds.has(p.partnerId));

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50/40 px-3 py-3 sm:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] font-bold uppercase tracking-wide text-blue-700">
          Licitación
        </p>
        {data?.round && (
          <p className="text-[11px] text-slate-500">
            {abierta ? 'Ronda abierta hasta' : 'Ronda cerró el'}{' '}
            {formatKybDateTime(data.round.cierraAt)} · cupo {data.round.cupo}
          </p>
        )}
      </div>

      {loading ? (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-400">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando licitación…
        </p>
      ) : !data?.round ? (
        <p className="mt-2 text-xs text-slate-500">
          Al pasar la solicitud a <strong>Publicada</strong> se abre la ronda de 3 días y se
          invita automáticamente a las corredoras activas de la región (hasta 5).
        </p>
      ) : (
        <>
          <div className="mt-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
              Invitadas ({data.invitaciones.length})
            </p>
            {data.invitaciones.length === 0 ? (
              <p className="mt-1 text-xs text-slate-400">Sin invitaciones.</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {data.invitaciones.map((inv) => (
                  <li
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-semibold text-slate-800">
                      {inv.partnerName}
                      <span className="ml-2 font-normal text-slate-400">{inv.status}</span>
                    </span>
                    {abierta && inv.status === 'invitada' && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          void act({ action: 'quitar', partnerId: inv.partnerId }, `quitar-${inv.partnerId}`)
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-red-600 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" /> Quitar
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {abierta && opciones.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select
                  value={selectedPartner}
                  onChange={(e) => setSelectedPartner(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700"
                >
                  <option value="">Agregar corredora…</option>
                  {opciones.map((p) => (
                    <option key={p.partnerId} value={p.partnerId}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedPartner || busy !== null}
                  onClick={() =>
                    void act({ action: 'invitar', partnerId: selectedPartner }, 'invitar')
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Send className="h-3 w-3" /> Invitar
                </button>
              </div>
            )}
          </div>

          <div className="mt-4">
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
              Propuestas recibidas ({data.propuestas.length})
            </p>
            {data.propuestas.length === 0 ? (
              <p className="mt-1 text-xs text-slate-400">Todavía no hay propuestas.</p>
            ) : (
              <ul className="mt-1.5 space-y-2">
                {data.propuestas.map((prop) => (
                  <li key={prop.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-slate-900">{prop.partnerName}</p>
                        <p className="text-[11px] text-slate-600">
                          Comisión {prop.commissionPct} % · plazo {prop.estimatedDays} días ·
                          precio sugerido {clp(prop.suggestedPrice)}
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          prop.status === 'adjudicada'
                            ? 'bg-emerald-50 text-emerald-700'
                            : prop.status === 'no_adjudicada'
                              ? 'bg-slate-100 text-slate-400'
                              : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {prop.status}
                      </span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-600">
                      {prop.workPlan}
                    </p>
                    {prop.note && (
                      <p className="mt-1 whitespace-pre-wrap text-[11px] italic text-slate-500">
                        {prop.note}
                      </p>
                    )}
                    {abierta && prop.status === 'recibida' && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                          if (
                            window.confirm(
                              `¿Adjudicar a ${prop.partnerName}? Se descartan las demás propuestas y se avisa al propietario.`
                            )
                          ) {
                            void act({ action: 'adjudicar', propuestaId: prop.id }, `adj-${prop.id}`);
                          }
                        }}
                        className="mt-2 inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Trophy className="h-3 w-3" /> Adjudicar esta propuesta
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}
