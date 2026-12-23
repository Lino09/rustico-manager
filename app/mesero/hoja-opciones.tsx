"use client";

import { useState } from "react";
import { pesos, type Producto } from "./almacen";
import { extraDe, faltaPara, nombreCon, ordenarOpciones, precioUnitario, type IndiceMenu } from "./menu";
import { useEscape } from "@/lib/use-escape";

/** Hoja que sube desde abajo para elegir tamaño, salsa, término… antes de agregar. */
export function HojaOpciones({
  producto,
  indice,
  inicial = [],
  textoBoton = "Agregar",
  onListo,
  onCerrar,
}: {
  producto: Producto;
  indice: IndiceMenu;
  inicial?: number[];
  textoBoton?: string;
  onListo: (opciones: number[]) => void;
  onCerrar: () => void;
}) {
  useEscape(onCerrar);
  // Sólo se conservan las opciones iniciales que siguen existiendo.
  const [elegidas, setElegidas] = useState<number[]>(() => inicial.filter((id) => indice.opcion.has(id)));
  const falta = faltaPara(producto, elegidas, indice);

  const tocar = (grupoId: number, opcionId: number) =>
    setElegidas((sel) => {
      const g = indice.grupo.get(grupoId)!;
      const delGrupo = sel.filter((id) => indice.opcion.get(id)?.grupoId === grupoId);
      if (sel.includes(opcionId)) return sel.filter((id) => id !== opcionId);
      // Una sola: tocar otra la reemplaza. Varias: se agrega hasta el máximo.
      if (g.maximo === 1) return [...sel.filter((id) => !delGrupo.includes(id)), opcionId];
      return delGrupo.length < g.maximo ? [...sel, opcionId] : sel;
    });

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end bg-black/40" onClick={onCerrar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={producto.nombre}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-superficie pb-[env(safe-area-inset-bottom,0px)]"
      >
        <div className="sticky top-0 flex items-start gap-3 border-b border-stone-100 bg-superficie px-5 pb-3 pt-5">
          <div className="flex-1">
            <h2 className="text-xl font-bold">{nombreCon(producto, elegidas, indice)}</h2>
            {producto.descripcion && <p className="mt-0.5 text-sm text-stone-500">{producto.descripcion}</p>}
          </div>
          <button onClick={onCerrar} className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-2xl leading-none text-stone-500 active:bg-stone-100" aria-label="Cerrar">
            ×
          </button>
        </div>

        <div className="space-y-5 px-5 py-4">
          {producto.grupos.map((gid) => {
            const g = indice.grupo.get(gid);
            if (!g) return null;
            const regla =
              g.maximo === 1 ? (g.minimo ? "Elige 1" : "Opcional") : g.minimo ? `Elige de ${g.minimo} a ${g.maximo}` : `Hasta ${g.maximo}`;
            return (
              <fieldset key={gid}>
                <legend className="flex w-full items-baseline justify-between">
                  <span className="text-lg font-semibold">{g.nombre}</span>
                  <span className="text-sm text-stone-500">{regla}</span>
                </legend>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {g.opciones.map((o) => {
                    const activa = elegidas.includes(o.id);
                    const agotada = producto.opcionesAgotadas?.includes(o.id) ?? false;
                    return (
                      <button
                        key={o.id}
                        role={g.maximo === 1 ? "radio" : "checkbox"}
                        aria-checked={activa}
                        disabled={agotada && !activa}
                        onClick={() => tocar(gid, o.id)}
                        className={`min-h-14 rounded-xl px-3 py-2 text-left font-medium ring-1 ${
                          activa ? "bg-orange-700 text-white ring-orange-700" : "bg-stone-50 ring-stone-200 active:bg-stone-100 disabled:text-stone-400"
                        }`}
                      >
                        {o.nombre}
                        {agotada && <span className={`block text-xs font-semibold uppercase ${activa ? "" : "text-red-700"}`}>Agotado</span>}
                        {extraDe(producto, o.id, indice) > 0 && (
                          <span className={`block text-sm ${activa ? "text-white/85" : "text-stone-500"}`}>
                            +{pesos(extraDe(producto, o.id, indice))}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </div>

        <div className="sticky bottom-0 border-t border-stone-100 bg-superficie p-3">
          <button
            onClick={() => onListo(ordenarOpciones(producto, elegidas, indice))}
            disabled={falta !== null}
            className="flex w-full items-center justify-between rounded-2xl bg-orange-700 px-5 py-4 text-lg font-semibold text-white active:bg-orange-800 disabled:bg-stone-300"
          >
            <span>{falta ?? textoBoton}</span>
            <span className="text-base font-normal opacity-90">{pesos(precioUnitario(producto, elegidas, indice))}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
