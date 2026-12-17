'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2 } from 'lucide-react';

/**
 * Botón para que el propietario elija una corredora desde su enlace de
 * seguimiento. Pide confirmación porque la adjudicación cierra la ronda.
 */
export default function ElegirCorredora({
  token,
  propuestaId,
  partnerName,
}: {
  token: string;
  propuestaId: string;
  partnerName: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function adjudicar() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/propietario/adjudicar', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, propuestaId }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error ?? 'No se pudo elegir la corredora. Intenta de nuevo.');
        return;
      }
      router.refresh();
    } catch {
      setError('Sin conexión con el servidor.');
    } finally {
      setSaving(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700"
      >
        <CheckCircle2 className="h-3.5 w-3.5" />
        Elegir esta corredora
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5">
      <p className="text-xs font-semibold text-blue-900">
        ¿Confirmas que quieres trabajar con {partnerName}? La ronda se cerrará y las demás
        propuestas quedarán descartadas.
      </p>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void adjudicar()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-3 w-3 animate-spin" />}
          Sí, elegir
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={saving}
          className="text-xs font-semibold text-blue-700 hover:underline disabled:opacity-50"
        >
          Cancelar
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}
