"use client";

import { useCallback, useEffect, useState } from "react";
import type { NotaCaja } from "@/lib/backstage-tipos";
import { hora } from "@/lib/formato";

/**
 * Notas que un admin mandó a caja desde /backstage. Se quedan arriba, a la vista, hasta que alguien
 * toca "Enterado". `recarga` cambia con cada aviso del servidor (nota nueva, otra caja la leyó, reconexión).
 */
export function NotasCaja({ recarga }: { recarga: number }) {
  const [notas, setNotas] = useState<NotaCaja[]>([]);
  const [leyendo, setLeyendo] = useState<number | null>(null);

  const cargar = useCallback(() => {
    fetch("/api/notas", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { notas: NotaCaja[] } | null) => j && setNotas(j.notas))
      .catch(() => {});
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar, recarga]);

  const enterado = async (id: number) => {
    setLeyendo(id);
    try {
      const r = await fetch("/api/notas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion: "leida", id }),
        signal: AbortSignal.timeout(10_000),
      });
      const j = await r.json().catch(() => null);
      if (r.ok && j) setNotas(j.notas);
    } catch {
      // sin conexión: sigue a la vista y se puede volver a tocar
    } finally {
      setLeyendo(null);
    }
  };

  if (!notas.length) return null;
  return (
    <section aria-label="Notas para caja" className="mt-3 space-y-2">
      {notas.map((n) => (
        <div key={n.id} role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-amber-300 px-4 py-3 text-[#15110f] shadow-lg ring-2 ring-amber-500">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-wide">
              Nota de {n.de} · {hora(n.creadaEn)}
              {n.para ? ` · para ${n.para.nombre}` : ""}
            </p>
            <p className="whitespace-pre-wrap text-lg font-semibold leading-snug">{n.texto}</p>
          </div>
          <button
            onClick={() => void enterado(n.id)}
            disabled={leyendo === n.id}
            className="min-h-11 rounded-xl bg-[#15110f] px-5 font-semibold text-[#fde68a] active:bg-black disabled:opacity-60"
          >
            Enterado
          </button>
        </div>
      ))}
    </section>
  );
}
