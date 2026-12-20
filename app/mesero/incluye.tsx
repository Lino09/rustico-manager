"use client";

import { useState } from "react";
import { useEscape } from "@/lib/use-escape";

export type Incluido = { productoId: number; nombre: string; cantidad: number };

/**
 * Justo antes de enviar: lo que incluyen los platillos pedidos (fruta y café con el almuerzo),
 * ya puesto uno por platillo. El mesero ajusta con − y + o quita todo; van en $0.
 */
export function DialogoIncluye({
  sugeridos,
  onEnviar,
  onCerrar,
}: {
  sugeridos: Incluido[];
  onEnviar: (incluidos: Incluido[]) => void;
  onCerrar: () => void;
}) {
  const [cantidades, setCantidades] = useState<Record<number, number>>(() => Object.fromEntries(sugeridos.map((s) => [s.productoId, s.cantidad])));
  useEscape(onCerrar);
  const cambiar = (id: number, d: number) => setCantidades((c) => ({ ...c, [id]: Math.max(0, Math.min(50, (c[id] ?? 0) + d)) }));
  const elegidos = sugeridos.map((s) => ({ ...s, cantidad: cantidades[s.productoId] ?? 0 })).filter((s) => s.cantidad > 0);
  const ninguno = elegidos.length === 0;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 sm:items-center sm:justify-center" onClick={onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="¿Cuántos van?"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full space-y-4 overflow-y-auto rounded-t-3xl bg-superficie p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:max-w-lg sm:rounded-3xl"
      >
        <div className="flex items-start gap-3">
          <div className="flex-1">
            <h2 className="text-xl font-bold">¿Cuántos van?</h2>
            <p className="text-sm text-stone-600">Lo que incluyen los platillos, sin costo. Sale abajo en la comanda.</p>
          </div>
          <button onClick={onCerrar} className="grid h-11 w-11 place-items-center rounded-lg text-2xl text-stone-500 active:bg-stone-200" aria-label="Regresar al pedido">
            ×
          </button>
        </div>
        <ul className="space-y-2">
          {sugeridos.map((s) => {
            const n = cantidades[s.productoId] ?? 0;
            return (
              <li key={s.productoId} className="flex items-center gap-2 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
                <span className={`flex-1 text-lg font-semibold ${n ? "" : "text-stone-400 line-through"}`}>{s.nombre}</span>
                <button
                  onClick={() => cambiar(s.productoId, -1)}
                  disabled={n === 0}
                  className="h-12 w-12 rounded-lg bg-stone-100 text-2xl active:bg-stone-200 disabled:opacity-40"
                  aria-label={`Uno menos: ${s.nombre}`}
                >
                  −
                </button>
                <span className="w-8 text-center text-xl font-bold tabular-nums" aria-label={`${s.nombre}: cuántos`}>
                  {n}
                </span>
                <button onClick={() => cambiar(s.productoId, 1)} className="h-12 w-12 rounded-lg bg-stone-100 text-2xl active:bg-stone-200" aria-label={`Uno más: ${s.nombre}`}>
                  +
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex gap-2">
          <button
            onClick={() => setCantidades(Object.fromEntries(sugeridos.map((s) => [s.productoId, 0])))}
            disabled={ninguno}
            className="min-h-14 rounded-2xl px-4 font-semibold ring-1 ring-stone-300 active:bg-stone-100 disabled:opacity-40"
          >
            Ninguno
          </button>
          <button onClick={() => onEnviar(elegidos)} className="min-h-14 flex-1 rounded-2xl bg-orange-700 px-4 text-lg font-semibold text-white active:bg-orange-800">
            {ninguno ? "Enviar sin incluidos" : "Enviar a cocina"}
          </button>
        </div>
      </div>
    </div>
  );
}
