"use client";

import { useCallback, useEffect, useState } from "react";
import type { AccionInventario, EstadoInventario } from "@/lib/inventario";
import { ConteoFisico } from "../admin/inventario";

/** El conteo de inventario para cocina: lo mismo que en Admin, sin costos ni recetas. */
export function VistaConteo({
  avisar,
  onSinSesion,
}: {
  avisar: (texto: string, opciones?: { error?: boolean }) => void;
  onSinSesion: () => void;
}) {
  const [estado, setEstado] = useState<EstadoInventario | null>(null);
  const [error, setError] = useState(false);

  const cargar = useCallback(() => {
    fetch("/api/inventario", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return onSinSesion();
        if (!r.ok) throw new Error();
        setEstado((await r.json()).estado);
        setError(false);
      })
      .catch(() => setError(true));
  }, [onSinSesion]);
  useEffect(() => {
    cargar();
  }, [cargar]);

  const hacer = async (accion: AccionInventario): Promise<boolean> => {
    try {
      const r = await fetch("/api/inventario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accion),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        setEstado(j.estado);
        avisar("Guardado");
        return true;
      }
      if (r.status === 401) onSinSesion();
      avisar(j.error ?? `Error ${r.status}`, { error: true });
      return false;
    } catch {
      avisar("Sin conexión con el servidor; no se guardó", { error: true });
      return false;
    }
  };

  if (!estado) {
    return error ? (
      <div className="text-center text-stone-200">
        <p>No se pudo cargar el conteo.</p>
        <button onClick={cargar} className="mt-3 rounded-xl bg-white px-6 py-3 font-semibold text-stone-900">
          Reintentar
        </button>
      </div>
    ) : (
      <p className="text-stone-400">Cargando…</p>
    );
  }

  return (
    <div className="rounded-3xl bg-stone-50 p-4 text-stone-900">
      <ConteoFisico estado={estado} hacer={hacer} />
    </div>
  );
}
