"use client";

import { useCallback, useEffect, useState } from "react";
import type { AvisoPantalla } from "@/lib/backstage-tipos";
import { hora } from "@/lib/formato";

/**
 * Avisos que un admin mandó desde /backstage a quien tiene la sesión (mesero, caja, cocina o admin).
 * Flotan arriba, sobre todo lo demás, hasta que toca "Enterado". `recarga` cambia con cada aviso del
 * servidor (aviso nuevo, reconexión): cada app lo sube en su useEventos.
 */
export function AvisosPantalla({ recarga, grande = false }: { recarga: number; grande?: boolean }) {
  const [avisos, setAvisos] = useState<AvisoPantalla[]>([]);
  const [leyendo, setLeyendo] = useState<number | null>(null);

  const cargar = useCallback(() => {
    fetch("/api/avisos", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { avisos: AvisoPantalla[] } | null) => j && setAvisos(j.avisos))
      .catch(() => {});
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar, recarga]);

  const enterado = async (id: number) => {
    setLeyendo(id);
    try {
      const r = await fetch("/api/avisos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "leido", id }),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => null);
      if (r.ok && j) setAvisos(j.avisos);
    } catch {
      // sin conexión: sigue a la vista y se puede volver a tocar
    } finally {
      setLeyendo(null);
    }
  };

  if (!avisos.length) return null;
  return (
    <section aria-label="Avisos" className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 p-2 pt-[calc(0.5rem+env(safe-area-inset-top,0px))]">
      {avisos.map((a) => (
        <div
          key={a.id}
          role="alert"
          className="pointer-events-auto flex w-full max-w-2xl flex-wrap items-center gap-3 rounded-2xl bg-amber-300 px-4 py-3 text-[#15110f] shadow-2xl ring-2 ring-amber-500"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-wide">
              Aviso de {a.de} · {hora(a.creadoEn)}
            </p>
            <p className={`whitespace-pre-wrap font-semibold leading-snug ${grande ? "text-2xl" : "text-lg"}`}>{a.texto}</p>
          </div>
          <button
            onClick={() => void enterado(a.id)}
            disabled={leyendo === a.id}
            className="min-h-11 rounded-xl bg-[#15110f] px-5 font-semibold text-[#fde68a] active:bg-black disabled:opacity-60"
          >
            Enterado
          </button>
        </div>
      ))}
    </section>
  );
}
